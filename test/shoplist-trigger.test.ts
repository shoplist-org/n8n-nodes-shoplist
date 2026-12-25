import type { IDataObject, ILoadOptionsFunctions, IPollFunctions } from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ShoplistTrigger } from '../nodes/Shoplist/ShoplistTrigger.node';

const LIST = '0f8f7a52-6a0e-4a53-9f0b-0d7c1f6f2b11';
const OTHER_LIST = '1f8f7a52-6a0e-4a53-9f0b-0d7c1f6f2b11';
const NONE_YET = '1970-01-01T00:00:00.000000Z';

interface Reply {
	status?: number;
	body: unknown;
}

const onList = (id: string, joinedAt: string | null, store: IDataObject = {}) => ({
	object: 'list_store',
	reason: 'Dropped Example Reviews',
	reason_at: '2026-12-23T18:00:00Z',
	joined_at: joinedAt,
	status: 'not_contacted',
	note: null,
	store: { object: 'store', id, domain: `${id}.example`, status: 'open', ...store },
});

const page = (data: IDataObject[], next: string | null = null): Reply => ({
	body: { data, has_more: next !== null, next_cursor: next },
});

/** One workflow: its static data lasts across polls, as n8n keeps it. */
function workflow(parameters: IDataObject = {}) {
	const staticData: IDataObject = {};
	const calls: Array<{ url: string; qs: IDataObject }> = [];
	const current: IDataObject = { list: { mode: 'list', value: LIST }, ...parameters };
	const queue: Array<Reply | Promise<Reply>> = [];
	let mode = 'trigger';
	const context = {
		helpers: {
			httpRequestWithAuthentication: async (_credential: string, options: IDataObject) => {
				calls.push({ url: String(options.url), qs: options.qs as IDataObject });
				const reply = await queue.shift();
				if (!reply) throw new Error(`Unexpected request ${String(options.url)}`);
				return { statusCode: reply.status ?? 200, headers: {}, body: reply.body };
			},
			returnJsonArray: (records: IDataObject[]) => records.map((json) => ({ json })),
		},
		getNodeParameter: (name: string, fallback?: unknown) => current[name] ?? fallback,
		getWorkflowStaticData: () => staticData,
		getMode: () => mode,
		getNode: () => ({ name: 'Shoplist Trigger', type: 'shoplistTrigger', typeVersion: 1 }),
	} as unknown as IPollFunctions;
	/** Polls with these answers and returns the items sent on, or null. */
	const records = async (...replies: Array<Reply | Promise<Reply>>) => {
		queue.push(...replies);
		const output = await new ShoplistTrigger().poll.call(context);
		return output && output[0].map((item) => item.json);
	};
	return {
		staticData,
		calls,
		parameters: current,
		records,
		/** Polls with these answers and returns the IDs of the stores sent on, or null. */
		async poll(...replies: Array<Reply | Promise<Reply>>) {
			const sent = await records(...replies);
			return sent && sent.map((record) => record.id);
		},
		manual() {
			mode = 'manual';
		},
	};
}

/** Moves the clock to a time on 24 December 2026. */
const at = (time: string) => vi.setSystemTime(new Date(`2026-12-24T${time}Z`));
const joined = (time: string) => `2026-12-24T${time}Z`;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	at('14:00:00');
});
afterEach(() => {
	vi.useRealTimers();
});

describe('polling a list', () => {
	it('records the newest store on the first poll and sends nothing', async () => {
		const flow = workflow();
		expect(await flow.poll(page([onList('old', joined('12:00:00.000001'))], 'more'))).toBeNull();
		expect(flow.calls).toEqual([
			{
				url: `https://api.shoplist.co/v1/lists/${LIST}/stores`,
				qs: {
					limit: 1,
					include: 'location,company,traffic,apps,contact_channels',
					joined_after: NONE_YET,
				},
			},
		]);
		expect(flow.staticData).toEqual({
			list: LIST,
			joinedAfter: joined('12:00:00.000001'),
			delivered: {},
		});
	});

	it('sends each new store once across two pages', async () => {
		const flow = workflow();
		await flow.poll(page([onList('old', joined('12:00:00.000001'))]));

		at('15:00:00');
		const [first, second, third] = [
			onList('s3', joined('14:30:00.000003')),
			onList('s2', joined('14:30:00.000002')),
			onList('s1', joined('14:30:00.000001')),
		];
		expect(await flow.poll(page([first, second], 'c1'), page([third]))).toEqual(['s3', 's2', 's1']);
		expect(flow.calls.slice(1).map(({ qs }) => [qs.limit, qs.joined_after, qs.cursor])).toEqual([
			[100, joined('12:00:00.000001'), undefined],
			[100, joined('12:00:00.000001'), 'c1'],
		]);

		at('16:00:00');
		expect(await flow.poll(page([]))).toBeNull();
		expect(flow.calls[3].qs.joined_after).toBe(joined('14:30:00.000003'));
	});

	it('sends the first stores to join a list that had none', async () => {
		const flow = workflow();
		expect(await flow.poll(page([]))).toBeNull();
		at('15:00:00');
		const answer = page([onList('s1', joined('14:30:00.000001')), onList('start', null)]);
		expect(await flow.poll(answer)).toEqual(['s1']);
		expect(flow.calls[1].qs.joined_after).toBe(NONE_YET);
	});

	it('sends two stores with the same join time, even when one appears later', async () => {
		const flow = workflow();
		await flow.poll(page([]));
		const [one, two] = ['s1', 's2'].map((id) => onList(id, joined('14:00:30.123456')));
		at('14:01:00');
		expect(await flow.poll(page([one]))).toEqual(['s1']);
		at('14:02:00');
		expect(await flow.poll(page([two, one]))).toEqual(['s2']);
		at('14:03:00');
		expect(await flow.poll(page([two, one]))).toBeNull();
	});

	it('sends a store that appears after one with a later join time', async () => {
		const flow = workflow();
		await flow.poll(page([onList('old', joined('12:00:00.000001'))]));
		const byHand = onList('hand', joined('14:01:00.000000'));
		const refreshed = onList('refresh', joined('14:00:50.000000'));
		at('14:01:10');
		expect(await flow.poll(page([byHand]))).toEqual(['hand']);
		// The next poll comes hours later, and still asks from the earlier position.
		at('20:00:00');
		expect(await flow.poll(page([byHand, refreshed]))).toEqual(['refresh']);
		expect(flow.calls[2].qs.joined_after).toBe(joined('12:00:00.000001'));
		expect(flow.staticData).toMatchObject({
			joinedAfter: joined('14:01:00.000000'),
			delivered: {},
		});
	});

	it('sends a store once when it leaves the list and comes straight back', async () => {
		const flow = workflow();
		await flow.poll(page([]));
		at('14:05:00');
		expect(await flow.poll(page([onList('s1', joined('14:04:00.000000'))]))).toEqual(['s1']);
		const back = onList('s1', joined('14:10:00.000000'));
		for (const time of ['14:11:00', '14:20:00', '14:40:00']) {
			at(time);
			expect(await flow.poll(page([back]))).toBeNull();
		}
	});

	it('keeps the position when the second page fails, then sends every store', async () => {
		const flow = workflow();
		await flow.poll(page([onList('old', joined('12:00:00.000001'))]));
		const before = structuredClone(flow.staticData);
		at('15:00:00');
		const [first, second] = [
			onList('s2', joined('14:30:00.000002')),
			onList('s1', joined('14:30:00.000001')),
		];
		await expect(
			flow.poll(page([first], 'c1'), { status: 500, body: { code: 'internal_error' } }),
		).rejects.toBeInstanceOf(NodeApiError);
		expect(flow.staticData).toEqual(before);
		expect(await flow.poll(page([first], 'c1'), page([second]))).toEqual(['s2', 's1']);
	});

	it('starts again when the list changes', async () => {
		const flow = workflow();
		await flow.poll(page([onList('old', joined('12:00:00.000001'))]));
		flow.parameters.list = { mode: 'id', value: OTHER_LIST };
		expect(await flow.poll(page([onList('other', joined('09:00:00.000001'))]))).toBeNull();
		expect(flow.calls[1]).toMatchObject({
			url: `https://api.shoplist.co/v1/lists/${OTHER_LIST}/stores`,
			qs: { limit: 1, joined_after: NONE_YET },
		});
		expect(flow.staticData).toEqual({
			list: OTHER_LIST,
			joinedAfter: joined('09:00:00.000001'),
			delivered: {},
		});
	});

	it('sends a store once when two polls overlap', async () => {
		const flow = workflow();
		await flow.poll(page([]));
		at('15:00:00');
		const answer = page([onList('s1', joined('14:30:00.000001'))]);
		let release: (reply: Reply) => void = () => {};
		const slow = flow.poll(new Promise<Reply>((resolve) => (release = resolve)));
		expect(await flow.poll(answer)).toEqual(['s1']);
		release(answer);
		expect(await slow).toBeNull();
	});
});

describe('output', () => {
	it('shows up to 3 stores in a manual run and leaves the position alone', async () => {
		const flow = workflow();
		flow.manual();
		const answer = page([onList('a', joined('12:00:00.000001')), onList('b', null)], null);
		expect(await flow.poll(answer)).toEqual(['a', 'b']);
		expect(flow.calls[0].qs).toEqual({
			limit: 3,
			include: 'location,company,traffic,apps,contact_channels',
		});
		expect(flow.staticData).toEqual({});
	});

	it('puts the list fields and the public email beside the simplified store', async () => {
		const flow = workflow();
		flow.manual();
		const channels = { primary_email: 'hello@shop.example', primary_phone: null };
		const [record] =
			(await flow.records(page([onList('a', null, { contact_channels: channels })]))) ?? [];
		expect(record).toMatchObject({
			id: 'a',
			status: 'open',
			email: 'hello@shop.example',
			phone: null,
			reason: 'Dropped Example Reviews',
			reason_at: '2026-12-23T18:00:00Z',
			joined_at: null,
			list_status: 'not_contacted',
			note: null,
		});
	});

	it('returns the chosen groups and the list fields with Simplify off', async () => {
		const flow = workflow({ simplify: false, include: ['contact_channels'] });
		flow.manual();
		const channels = { primary_email: 'hello@shop.example', emails: ['hello@shop.example'] };
		const entry = onList('a', null, { contact_channels: channels });
		expect(await flow.records(page([entry]))).toEqual([
			{
				...entry.store,
				reason: 'Dropped Example Reviews',
				reason_at: '2026-12-23T18:00:00Z',
				joined_at: null,
				list_status: 'not_contacted',
				note: null,
			},
		]);
		expect(flow.calls[0].qs.include).toBe('contact_channels');
	});

	it('surfaces the Shoplist message on a 402', async () => {
		const flow = workflow();
		const promise = flow.poll({
			status: 402,
			body: {
				status: 402,
				code: 'allowance_exceeded',
				detail: 'Your team has used its 1,000 stores for this period.',
			},
		});
		await expect(promise).rejects.toBeInstanceOf(NodeApiError);
		await expect(promise).rejects.toMatchObject({
			message: 'Your team has used its 1,000 stores for this period',
			httpCode: '402',
			description: expect.stringContaining('Upgrade the Shoplist plan') as string,
		});
		expect(flow.staticData).toEqual({});
	});
});

describe('List dropdown', () => {
	const load = (filter?: string) => {
		const context = {
			helpers: {
				httpRequestWithAuthentication: async () => ({
					statusCode: 200,
					headers: {},
					...page([
						{ id: 'l1', name: 'Dropped Example Reviews', store_count: 1214, url: 'https://x/l1' },
						{ id: 'l2', name: 'Dropped Example Reviews', store_count: 1, url: 'https://x/l2' },
						{ id: 'l3', name: 'New on Plus', store_count: 0, url: 'https://x/l3' },
					]),
				}),
			},
		} as unknown as ILoadOptionsFunctions;
		return new ShoplistTrigger().methods.listSearch.searchLists.call(context, filter);
	};

	it('tells lists with one name apart by their store count', async () => {
		expect((await load()).results).toEqual([
			{ name: 'Dropped Example Reviews (1,214 stores)', value: 'l1', url: 'https://x/l1' },
			{ name: 'Dropped Example Reviews (1 store)', value: 'l2', url: 'https://x/l2' },
			{ name: 'New on Plus (0 stores)', value: 'l3', url: 'https://x/l3' },
		]);
	});

	it('filters by name', async () => {
		expect((await load('plus')).results.map(({ value }) => value)).toEqual(['l3']);
	});
});
