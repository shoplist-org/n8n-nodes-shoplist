import { createHash } from 'crypto';
import type { IDataObject, IExecuteFunctions, INodeProperties } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';

import { ShoplistApi } from '../credentials/ShoplistApi.credentials';
import { Shoplist } from '../nodes/Shoplist/Shoplist.node';

interface Call {
	method: string;
	url: string;
	qs?: IDataObject;
	body?: IDataObject;
	headers: IDataObject;
}

interface Reply {
	status?: number;
	body?: unknown;
	headers?: Record<string, string>;
}

/** An execute context whose HTTP helper answers from `replies` in order and records each request. */
function harness(parameters: IDataObject[], replies: Reply[], continueOnFail = false) {
	const calls: Call[] = [];
	const queue = [...replies];
	const httpRequestWithAuthentication = vi.fn(async (credential: string, options: IDataObject) => {
		expect(credential).toBe('shoplistApi');
		expect(options).toMatchObject({
			json: true,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			disableFollowRedirect: true,
		});
		calls.push({
			method: String(options.method),
			url: String(options.url),
			...(options.qs ? { qs: options.qs as IDataObject } : {}),
			body: options.body as IDataObject | undefined,
			headers: options.headers as IDataObject,
		});
		const reply = queue.shift();
		if (!reply) throw new Error(`Unexpected request ${String(options.url)}`);
		return { statusCode: reply.status ?? 200, headers: reply.headers ?? {}, body: reply.body };
	});
	const context = {
		helpers: {
			httpRequestWithAuthentication,
			returnJsonArray: (records: IDataObject[]) => records.map((json) => ({ json })),
			constructExecutionMetaData: (
				items: Array<{ json: IDataObject }>,
				{ itemData }: IDataObject,
			) => items.map((item) => ({ ...item, pairedItem: itemData })),
		},
		getInputData: () => parameters.map(() => ({ json: {} })),
		getNodeParameter: (name: string, index: number, fallback?: unknown) =>
			parameters[index][name] ?? fallback,
		getNode: () => ({ name: 'Shoplist', type: 'n8n-nodes-shoplist.shoplist', typeVersion: 1 }),
		getTimezone: () => 'America/New_York',
		continueOnFail: () => continueOnFail,
	} as unknown as IExecuteFunctions;
	return { context, calls, remaining: queue };
}

async function run(parameters: IDataObject[], replies: Reply[], continueOnFail = false) {
	const h = harness(parameters, replies, continueOnFail);
	const output = await new Shoplist().execute.call(h.context);
	return { output: output[0], calls: h.calls, remaining: h.remaining };
}

function stores(from: number, count: number): IDataObject[] {
	return Array.from({ length: count }, (_, index) => ({
		object: 'store',
		id: `s${from + index}`,
		domain: `store${from + index}.example`,
	}));
}

const page = (data: IDataObject[], next: string | null) => ({
	body: { data, has_more: next !== null, next_cursor: next },
});

const storeSearch: IDataObject = { resource: 'store', operation: 'search', simplify: false };

describe('paging', () => {
	it('Return All follows every cursor and returns one item per store', async () => {
		const { output, calls } = await run(
			[{ ...storeSearch, returnAll: true }],
			[page(stores(0, 100), 'c1'), page(stores(100, 100), 'c2'), page(stores(200, 7), null)],
		);
		expect(calls.map((call) => [call.body?.limit, call.body?.cursor])).toEqual([
			[100, undefined],
			[100, 'c1'],
			[100, 'c2'],
		]);
		expect(output).toHaveLength(207);
		expect(output[206]).toEqual({ json: stores(206, 1)[0], pairedItem: { item: 0 } });
		const keys = new Set(output.flatMap((item) => Object.keys(item.json)));
		expect([...keys]).not.toEqual(expect.arrayContaining(['next_cursor']));
		expect([...keys]).not.toContain('has_more');
		expect([...keys]).not.toContain('data');
	});

	it('Limit inside one page asks for only that many stores', async () => {
		const { output, calls } = await run(
			[{ ...storeSearch, returnAll: false, limit: 3 }],
			[page(stores(0, 3), 'c1')],
		);
		expect(calls).toHaveLength(1);
		expect(calls[0].body).toMatchObject({ limit: 3, sort: 'top', filters: {} });
		expect(output).toHaveLength(3);
	});

	it('Limit across pages stops at the limit and shrinks the last page', async () => {
		const { output, calls } = await run(
			[{ ...storeSearch, limit: 150 }],
			[page(stores(0, 100), 'c1'), page(stores(100, 50), 'c2')],
		);
		expect(calls.map((call) => [call.body?.limit, call.body?.cursor])).toEqual([
			[100, undefined],
			[50, 'c1'],
		]);
		expect(output).toHaveLength(150);
	});

	it('keeps paging when a page is shorter than asked', async () => {
		const { output, calls } = await run(
			[{ ...storeSearch, limit: 10 }],
			[page(stores(0, 4), 'c1'), page(stores(4, 6), 'c2')],
		);
		expect(calls.map((call) => call.body?.limit)).toEqual([10, 6]);
		expect(output).toHaveLength(10);
	});

	it('stops when Shoplist has no more stores before the limit', async () => {
		const { output, calls } = await run(
			[{ ...storeSearch, limit: 50 }],
			[page(stores(0, 2), null)],
		);
		expect(calls).toHaveLength(1);
		expect(output).toHaveLength(2);
	});

	it('uses a new idempotency key for each page', async () => {
		const { calls } = await run(
			[{ ...storeSearch, returnAll: true }],
			[page(stores(0, 1), 'c1'), page(stores(1, 1), null)],
		);
		const keys = calls.map((call) => call.headers['Idempotency-Key']);
		expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
		expect(keys[0]).not.toBe(keys[1]);
	});

	it('refuses a repeated cursor', async () => {
		const promise = run(
			[{ ...storeSearch, returnAll: true }],
			[page(stores(0, 1), 'same'), page(stores(1, 1), 'same')],
		);
		await expect(promise).rejects.toBeInstanceOf(NodeOperationError);
		await expect(promise).rejects.toThrow('Shoplist returned the same page twice');
	});

	it('pages contacts 50 at a time and maps the filters', async () => {
		const contact = (id: string) => ({ object: 'contact', id, masked_name: 'T. O.' });
		const { output, calls } = await run(
			[
				{
					resource: 'contact',
					operation: 'search',
					limit: 60,
					filters: { storeDomain: 'https://www.Shop.example/about', jobTitle: ' Marketing ' },
				},
			],
			[
				page(
					Array.from({ length: 50 }, (_, i) => contact(`c${i}`)),
					'n1',
				),
				page(
					Array.from({ length: 10 }, (_, i) => contact(`d${i}`)),
					'n2',
				),
			],
		);
		expect(calls[0]).toMatchObject({
			url: 'https://api.shoplist.co/v1/contacts/search',
			body: { filters: { store_domain: 'www.shop.example', title: 'Marketing' }, limit: 50 },
		});
		expect(calls[1].body).toMatchObject({ limit: 10, cursor: 'n1' });
		expect(output).toHaveLength(60);
	});

	it('rejects a Limit below 1 from an expression', async () => {
		await expect(run([{ ...storeSearch, limit: 0 }], [])).rejects.toThrow(
			"'Limit' must be a whole number of 1 or more",
		);
	});
});

describe('store operations', () => {
	it('builds filters, resolves app handles and reads Sort from Options', async () => {
		const appId = 'c7d45447-7446-4eb8-9af6-b62c0bfdc3ed';
		const { calls } = await run(
			[
				{
					...storeSearch,
					limit: 5,
					filters: {
						advancedFilters: '{"countries":["GB"],"currencies":["USD"]}',
						countries: ['us', 'ca, gb'],
						apps: ['https://apps.shopify.com/klaviyo-email-marketing?tab=reviews'],
						shopifyPlusOnly: true,
						requireEmail: false,
					},
					options: { sort: 'newest' },
				},
			],
			[{ body: { data: { id: appId, handle: 'klaviyo-email-marketing' } } }, page([], null)],
		);
		expect(calls[0]).toMatchObject({
			method: 'GET',
			url: 'https://api.shoplist.co/v1/apps/klaviyo-email-marketing',
		});
		expect(calls[1].body).toEqual({
			filters: {
				countries: ['US', 'CA', 'GB'],
				currencies: ['USD'],
				apps_any: [appId],
				shopify_plus_only: true,
			},
			sort: 'newest',
			limit: 5,
		});
	});

	it('names the parameter when Advanced Filters is not a JSON object', async () => {
		await expect(
			run([{ ...storeSearch, filters: { advancedFilters: '[1]' } }], []),
		).rejects.toThrow("'Advanced Filters (JSON)' is not a JSON object");
	});

	it('Search by App sends the app from the locator and simplifies stores', async () => {
		const store = {
			object: 'store',
			id: 's1',
			domain: 'shop.example',
			name: 'Shop',
			status: 'open',
			url: 'https://shop.example',
			category: 'Apparel',
			description: 'long text',
			location: { country: 'US', city: 'Austin' },
			traffic: { rank_tier: 'Top 10k', score: 7 },
			company: { estimated_annual_revenue: { label: '$1M-$5M', min_usd: 1 } },
			apps: { total: 12, items: [] },
		};
		const { output, calls } = await run(
			[
				{
					resource: 'store',
					operation: 'searchByApp',
					app: { mode: 'url', value: 'https://apps.shopify.com/klaviyo-email-marketing' },
					limit: 1,
				},
			],
			[page([store], 'more')],
		);
		expect(calls[0].url).toBe('https://api.shoplist.co/v1/apps/klaviyo-email-marketing/stores');
		expect(output).toEqual([
			{
				json: {
					id: 's1',
					domain: 'shop.example',
					name: 'Shop',
					url: 'https://shop.example',
					status: 'open',
					category: 'Apparel',
					country: 'US',
					traffic_rank_tier: 'Top 10k',
					estimated_annual_revenue: '$1M-$5M',
					app_count: 12,
				},
				pairedItem: { item: 0 },
			},
		]);
		expect(Object.keys(output[0].json).length).toBeLessThanOrEqual(10);
	});

	it('Get takes a pasted URL in By Domain mode and an ID unchanged', async () => {
		const { calls } = await run(
			[
				{
					resource: 'store',
					operation: 'get',
					store: { mode: 'domain', value: 'https://Gymshark.com/x' },
				},
				{ resource: 'store', operation: 'get', store: { mode: 'id', value: 'abc/def' } },
			],
			[{ body: { data: { id: 's1' } } }, { body: { data: { id: 's2' } } }],
		);
		expect(calls.map((call) => call.url)).toEqual([
			'https://api.shoplist.co/v1/stores/gymshark.com',
			'https://api.shoplist.co/v1/stores/abc%2Fdef',
		]);
	});

	it('Count returns one item with the count object', async () => {
		const { output, calls } = await run(
			[{ resource: 'store', operation: 'count', filters: { countries: ['US'] } }],
			[{ body: { data: { count: 42 } } }],
		);
		expect(calls[0].body).toEqual({ filters: { countries: ['US'] } });
		expect(output).toEqual([{ json: { count: 42 }, pairedItem: { item: 0 } }]);
	});

	it('Enrich Domains returns one item per domain', async () => {
		const results = [
			{
				input: 'a.example',
				normalized: 'a.example',
				outcome: 'found',
				store: { id: 's1', domain: 'a.example' },
			},
			{ input: 'b.example', normalized: 'b.example', outcome: 'not_found' },
		];
		const { output, calls } = await run(
			[
				{
					resource: 'store',
					operation: 'enrich',
					domains: 'a.example,\n b.example',
					simplify: true,
				},
			],
			[{ body: { data: results } }],
		);
		expect(calls[0].body).toEqual({ domains: ['a.example', 'b.example'] });
		expect(output.map((item) => item.json)).toEqual([
			{
				input: 'a.example',
				outcome: 'found',
				id: 's1',
				domain: 'a.example',
				name: undefined,
				status: undefined,
				category: undefined,
				country: null,
				traffic_rank_tier: null,
				app_count: null,
			},
			{ input: 'b.example', outcome: 'not_found' },
		]);
	});

	it('Enrich Domains refuses more than 100 domains before calling Shoplist', async () => {
		const domains = Array.from({ length: 101 }, (_, i) => `d${i}.example`).join(',');
		await expect(run([{ resource: 'store', operation: 'enrich', domains }], [])).rejects.toThrow(
			"'Domains' has 101 entries",
		);
	});
});

describe('app and contact operations', () => {
	it('App Get simplifies to 10 fields', async () => {
		const app = {
			object: 'app',
			id: 'a1',
			handle: 'h',
			name: 'App',
			app_store_url: 'https://apps.shopify.com/h',
			icon_url: 'x',
			developer: { name: 'Dev' },
			category: 'Email',
			rating: 4.5,
			review_count: 10,
			built_for_shopify: true,
			has_free_plan: false,
		};
		const { output } = await run(
			[{ resource: 'app', operation: 'get', app: { mode: 'handle', value: 'h' } }],
			[{ body: { data: app } }],
		);
		expect(Object.keys(output[0].json)).toHaveLength(10);
		expect(output[0].json.developer).toBe('Dev');
	});

	it('Reveal sends a stable idempotency key and returns one item per contact', async () => {
		const ids = ['c2', 'c1'];
		const { output, calls } = await run(
			[{ resource: 'contact', operation: 'reveal', contactIds: ids, maxCredits: 3 }],
			[
				{
					body: {
						data: [
							{ contact_id: 'c2', outcome: 'revealed' },
							{ contact_id: 'c1', outcome: 'not_found' },
						],
					},
				},
			],
		);
		expect(calls[0].body).toEqual({ contact_ids: ids, max_credits: 3 });
		expect(calls[0].headers['Idempotency-Key']).toBe(
			createHash('sha256').update('["c1","c2"]:3').digest('hex'),
		);
		expect(output).toHaveLength(2);
	});

	it('Reveal refuses repeated contact IDs', async () => {
		await expect(
			run(
				[{ resource: 'contact', operation: 'reveal', contactIds: ['a', 'a'], maxCredits: 0 }],
				[],
			),
		).rejects.toThrow("'Contact IDs' needs 1 to 10 different contact IDs");
	});
});

describe('list operations', () => {
	const list = '0f8f7a52-6a0e-4a53-9f0b-0d7c1f6f2b11';
	const entry = {
		object: 'list_store',
		reason: 'Dropped Example Reviews',
		reason_at: '2026-12-23T18:00:00Z',
		joined_at: '2026-12-24T12:00:00.123456Z',
		status: 'contacted',
		note: 'Call Monday',
		store: {
			object: 'store',
			id: 's1',
			domain: 'shop.example',
			status: 'open',
			contact_channels: { primary_email: 'hello@shop.example', primary_phone: null },
		},
	};

	it('Get Many pages through the lists', async () => {
		const { output, calls } = await run(
			[{ resource: 'list', operation: 'getAll', returnAll: true }],
			[page([{ id: 'l1' }], 'c1'), page([{ id: 'l2' }], null)],
		);
		expect(calls).toMatchObject([
			{ method: 'GET', url: 'https://api.shoplist.co/v1/lists', qs: { limit: 100 } },
			{ qs: { limit: 100, cursor: 'c1' } },
		]);
		expect(output.map((item) => item.json.id)).toEqual(['l1', 'l2']);
	});

	it('Get Stores reads a pasted list URL and puts the list fields beside the store', async () => {
		const parameters = {
			resource: 'list',
			operation: 'getStores',
			list: { mode: 'url', value: `https://app.shoplist.co/store-lists/${list}?view=all` },
			limit: 5,
		};
		const { output, calls } = await run(
			[parameters, { ...parameters, simplify: false }],
			[page([entry], null), page([entry], null)],
		);
		expect(calls[0]).toMatchObject({
			method: 'GET',
			url: `https://api.shoplist.co/v1/lists/${list}/stores`,
		});
		expect(calls[0].qs).toEqual({
			limit: 5,
			include: 'location,company,traffic,apps,contact_channels',
		});
		const onList = {
			reason: 'Dropped Example Reviews',
			reason_at: '2026-12-23T18:00:00Z',
			joined_at: '2026-12-24T12:00:00.123456Z',
			list_status: 'contacted',
			note: 'Call Monday',
		};
		expect(output[0].json).toMatchObject({
			id: 's1',
			status: 'open',
			email: 'hello@shop.example',
			phone: null,
			...onList,
		});
		expect(output[1].json).toEqual({ ...entry.store, ...onList });
	});

	it.each([
		['2026-12-24T12:00:00.123456Z', '2026-12-24T12:00:00.123456Z'],
		['2026-12-24T12:00:00', '2026-12-24T17:00:00.000Z'],
		['2026-12-24T12:00:00+02:00', '2026-12-24T10:00:00.000Z'],
	])('Get Stores sends Joined After %s as %s', async (joinedAfter, sent) => {
		const { calls } = await run(
			[
				{
					resource: 'list',
					operation: 'getStores',
					list: { mode: 'id', value: list },
					options: { joinedAfter },
				},
			],
			[page([], null)],
		);
		expect(calls[0].qs?.joined_after).toBe(sent);
	});

	it('names the parameter that needs a value', async () => {
		const getStores = { resource: 'list', operation: 'getStores' };
		await expect(run([{ ...getStores, list: { mode: 'list', value: '' } }], [])).rejects.toThrow(
			"'List' does not contain a Shoplist list",
		);
		await expect(
			run(
				[{ ...getStores, list: { mode: 'id', value: list }, options: { joinedAfter: 'soon' } }],
				[],
			),
		).rejects.toThrow("'Joined After' is not a date and time");
	});
});

describe('API failures', () => {
	const problem = (status: number, code: string, detail: string) => ({
		status,
		body: { type: 'x', title: 'x', status, code, detail, request_id: 'req_1' },
		headers: { 'content-type': 'application/problem+json' },
	});

	it('throws NodeApiError with guidance and the item index', async () => {
		const promise = run(
			[{ ...storeSearch }, { ...storeSearch }],
			[page([], null), problem(401, 'unauthenticated', 'Invalid API key.')],
		);
		const error = await promise.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(NodeApiError);
		expect(error).toMatchObject({
			message: 'Shoplist did not accept the API key',
			httpCode: '401',
			context: { itemIndex: 1 },
		});
		expect((error as NodeApiError).description).toContain("'Shoplist API' credential");
		expect((error as NodeApiError).description).toContain('req_1');
	});

	it('uses the Shoplist detail as the message for scope problems', async () => {
		const error = await run(
			[storeSearch],
			[problem(403, 'insufficient_scope', 'Missing stores:read.')],
		).then(
			() => undefined,
			(caught: unknown) => caught as NodeApiError,
		);
		expect(error).toBeInstanceOf(NodeApiError);
		expect(error?.message).toBe('Missing stores:read');
		expect(error?.description).toContain("'stores:read'");
	});

	it('retries 429 after Retry-After with the same request', async () => {
		const { output, calls } = await run(
			[{ ...storeSearch, limit: 1 }],
			[{ status: 429, headers: { 'retry-after': '0' }, body: {} }, page(stores(0, 1), null)],
		);
		expect(calls).toHaveLength(2);
		expect(calls[1]).toEqual(calls[0]);
		expect(output).toHaveLength(1);
	});

	it('does not wait longer than 30 seconds', async () => {
		await expect(
			run([storeSearch], [{ status: 429, headers: { 'retry-after': '120' }, body: {} }]),
		).rejects.toThrow('Shoplist received too many requests from this API key');
	});

	it('continues on fail with one item per failed input', async () => {
		const { output } = await run(
			[storeSearch],
			[problem(404, 'not_found', 'No such store.')],
			true,
		);
		expect(output).toEqual([{ json: { error: 'No such store' }, pairedItem: { item: 0 } }]);
	});
});

describe('description', () => {
	const description = new Shoplist().description;
	const topLevelOptional = new Set(['resource', 'operation', 'returnAll', 'limit', 'simplify']);

	it('keeps only standard controls, required fields and collections at the top level', () => {
		for (const property of description.properties) {
			const allowed =
				property.required === true ||
				topLevelOptional.has(property.name) ||
				['collection', 'notice'].includes(property.type);
			expect(allowed, property.name).toBe(true);
		}
	});

	it('offers no cursor parameter anywhere', () => {
		const names = (properties: INodeProperties[]): string[] =>
			properties.flatMap((property) => [
				property.name,
				...names(
					(property.options ?? []).filter((option): option is INodeProperties => 'type' in option),
				),
			]);
		expect(
			names(description.properties).filter((name) => /cursor|returnFirst|resultLimit/i.test(name)),
		).toEqual([]);
	});

	it('uses the standard Return All and Limit fields', () => {
		const returnAll = description.properties.find((property) => property.name === 'returnAll');
		const limit = description.properties.find((property) => property.name === 'limit');
		expect(returnAll).toMatchObject({ type: 'boolean', default: false });
		expect(limit).toMatchObject({ type: 'number', default: 50, typeOptions: { minValue: 1 } });
		expect(limit?.typeOptions?.maxValue).toBeUndefined();
		expect(limit?.displayOptions?.show?.returnAll).toEqual([false]);
	});

	it('declares a masked API key credential with a test request', () => {
		const credential = new ShoplistApi();
		expect(credential.properties[0].typeOptions?.password).toBe(true);
		expect(credential.test.request).toMatchObject({ url: '/v1/me', method: 'GET' });
		expect(description.credentials).toEqual([{ name: credential.name, required: true }]);
	});
});
