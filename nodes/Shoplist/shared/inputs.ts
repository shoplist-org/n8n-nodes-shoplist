import { createHash } from 'crypto';
import type { IDataObject, IExecuteFunctions, INodeParameterResourceLocator } from 'n8n-workflow';
import { NodeOperationError, tryToParseDateTime } from 'n8n-workflow';

import type { ShoplistContext } from './transport';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_ANYWHERE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const APP_STORE_URL = /^(?:https?:\/\/)?apps\.shopify\.com\/([a-z0-9][a-z0-9-]*)/i;

function invalid(
	context: ShoplistContext,
	itemIndex: number | undefined,
	message: string,
	description: string,
): NodeOperationError {
	return new NodeOperationError(context.getNode(), message, { itemIndex, description });
}

/** Splits list entries on commas and new lines, trims them and drops empty ones. */
export function splitList(value: unknown): string[] {
	const entries = Array.isArray(value) ? value : [value];
	return entries
		.flatMap((entry) => (typeof entry === 'string' ? entry.split(/[,\n]/) : []))
		.map((entry) => entry.trim())
		.filter(Boolean);
}

/** The Limit for a list operation, or undefined when Return All is on. */
export function readLimit(context: IExecuteFunctions, itemIndex: number): number | undefined {
	if (context.getNodeParameter('returnAll', itemIndex, false) as boolean) return undefined;
	const limit = Number(context.getNodeParameter('limit', itemIndex, 50));
	if (!Number.isSafeInteger(limit) || limit < 1) {
		throw invalid(
			context,
			itemIndex,
			"'Limit' must be a whole number of 1 or more",
			"Enter a whole number in 'Limit', or turn on 'Return All'.",
		);
	}
	return limit;
}

/** Returns the host of a domain or URL, such as example.com for https://Example.com/products. */
export function hostFromInput(value: string): string {
	return value
		.trim()
		.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
		.split(/[/?#]/)[0]
		.replace(/:\d+$/, '')
		.replace(/\.$/, '')
		.toLowerCase();
}

function checkSegment(
	context: IExecuteFunctions,
	itemIndex: number,
	value: string,
	parameter: string,
	example: string,
): string {
	if (value === '' || value === '.' || value === '..') {
		throw invalid(
			context,
			itemIndex,
			`'${parameter}' is empty`,
			`Enter a value in '${parameter}', for example ${example}.`,
		);
	}
	return value;
}

function locatorValue(context: IExecuteFunctions, name: string, itemIndex: number) {
	const locator = context.getNodeParameter(name, itemIndex) as
		| INodeParameterResourceLocator
		| string;
	if (typeof locator === 'string') return { mode: 'id', value: locator.trim() };
	return { mode: String(locator.mode), value: String(locator.value ?? '').trim() };
}

/** The store domain or Shoplist store ID from the 'Store' resource locator. */
export function readStore(context: IExecuteFunctions, itemIndex: number): string {
	const { mode, value } = locatorValue(context, 'store', itemIndex);
	const store = mode === 'id' ? value : hostFromInput(value);
	return checkSegment(context, itemIndex, store, 'Store', 'example.com');
}

/** Returns the App Store handle in an apps.shopify.com URL, or undefined. */
export function handleFromAppStoreUrl(value: string): string | undefined {
	return APP_STORE_URL.exec(value.trim())?.[1]?.toLowerCase();
}

/** The Shoplist app ID or App Store handle from the 'App' resource locator. */
export function readApp(context: IExecuteFunctions, itemIndex: number): string {
	const { mode, value } = locatorValue(context, 'app', itemIndex);
	let app = value;
	if (mode === 'url') {
		const handle = handleFromAppStoreUrl(value);
		if (!handle) {
			throw invalid(
				context,
				itemIndex,
				"'App' does not contain a Shopify App Store URL",
				'Enter a URL such as https://apps.shopify.com/klaviyo-email-marketing.',
			);
		}
		app = handle;
	}
	return checkSegment(context, itemIndex, app, 'App', 'klaviyo-email-marketing');
}

export function isShoplistId(value: string): boolean {
	return UUID.test(value);
}

/** The list ID in the value of the 'List' resource locator, which holds an ID or a list URL. */
export function readListId(context: ShoplistContext, locator: unknown, itemIndex?: number): string {
	const value =
		locator && typeof locator === 'object'
			? (locator as INodeParameterResourceLocator).value
			: locator;
	const id = UUID_ANYWHERE.exec(String(value ?? ''))?.[0];
	if (!id) {
		throw invalid(
			context,
			itemIndex,
			"'List' does not contain a Shoplist list",
			"Select a list in 'List', or enter the ID or URL of a list in Shoplist.",
		);
	}
	return id.toLowerCase();
}

/** 'Joined After' as the UTC time Shoplist takes, or undefined when it is not set. */
export function readJoinedAfter(context: IExecuteFunctions, itemIndex: number): string | undefined {
	const { joinedAfter } = context.getNodeParameter('options', itemIndex, {}) as IDataObject;
	if (joinedAfter === undefined || joinedAfter === null || joinedAfter === '') return undefined;
	// A 'joined_at' from an earlier item keeps its microseconds.
	if (typeof joinedAfter === 'string' && UTC_TIME.test(joinedAfter)) return joinedAfter;
	try {
		return new Date(
			tryToParseDateTime(joinedAfter, context.getTimezone()).toMillis(),
		).toISOString();
	} catch {
		throw invalid(
			context,
			itemIndex,
			"'Joined After' is not a date and time",
			'Enter a date and time such as 2026-12-24T12:00:00Z.',
		);
	}
}

function parseAdvancedFilters(
	context: IExecuteFunctions,
	itemIndex: number,
	value: unknown,
): IDataObject {
	let parsed: unknown = value ?? {};
	if (typeof parsed === 'string') {
		try {
			parsed = JSON.parse(parsed.trim() || '{}') as unknown;
		} catch {
			parsed = undefined;
		}
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw invalid(
			context,
			itemIndex,
			"'Advanced Filters (JSON)' is not a JSON object",
			'Enter a JSON object such as {"currencies": ["USD"]}, or remove the filter.',
		);
	}
	return { ...(parsed as IDataObject) };
}

/**
 * Builds the Shoplist store filter object from the 'Filters' collection. Typed
 * filters take priority over the same keys in 'Advanced Filters (JSON)'.
 * `resolveApps` turns the entries of 'Apps' into Shoplist app IDs.
 */
export async function readStoreFilters(
	context: IExecuteFunctions,
	itemIndex: number,
	resolveApps: (apps: string[]) => Promise<string[]>,
): Promise<IDataObject> {
	const fields = context.getNodeParameter('filters', itemIndex, {}) as IDataObject;
	const filters = parseAdvancedFilters(context, itemIndex, fields.advancedFilters);

	const apps = splitList(fields.apps);
	if (apps.length > 0) filters.apps_any = await resolveApps(apps);
	const categories = splitList(fields.categories);
	if (categories.length > 0) filters.categories = categories;
	const countries = splitList(fields.countries).map((country) => country.toUpperCase());
	if (countries.length > 0) filters.countries = countries;
	const trafficTiers = splitList(fields.trafficTiers);
	if (trafficTiers.length > 0) filters.traffic_tiers = trafficTiers;
	if (fields.shopifyPlusOnly === true) filters.shopify_plus_only = true;
	if (fields.requireEmail === true) filters.require_email = true;
	if (fields.requirePhone === true) filters.require_phone = true;

	return filters;
}

/** Builds the Shoplist contact filter object from the 'Filters' collection. */
export function readContactFilters(context: IExecuteFunctions, itemIndex: number): IDataObject {
	const fields = context.getNodeParameter('filters', itemIndex, {}) as IDataObject;
	const names: Record<string, string> = {
		searchText: 'query',
		jobTitle: 'title',
		seniority: 'seniority',
		storeDomain: 'store_domain',
	};
	const filters: IDataObject = {};
	for (const [field, apiName] of Object.entries(names)) {
		const value = typeof fields[field] === 'string' ? (fields[field] as string).trim() : '';
		if (value) filters[apiName] = field === 'storeDomain' ? hostFromInput(value) : value;
	}
	return filters;
}

export const MAX_ENRICH_DOMAINS = 100;

/** The entries of 'Domains', 1 to 100 of them. */
export function readDomains(context: IExecuteFunctions, itemIndex: number): string[] {
	const domains = splitList(context.getNodeParameter('domains', itemIndex, ''));
	if (domains.length < 1 || domains.length > MAX_ENRICH_DOMAINS) {
		throw invalid(
			context,
			itemIndex,
			domains.length < 1 ? "'Domains' is empty" : `'Domains' has ${domains.length} entries`,
			`Enter 1 to ${MAX_ENRICH_DOMAINS} domains or URLs in 'Domains', separated by commas or new lines. To look up more, split them across input items.`,
		);
	}
	return domains;
}

export interface RevealInput {
	contactIds: string[];
	maxCredits: number;
	/** The same contacts and credit limit always give the same key, so a repeated run never charges twice. */
	idempotencyKey: string;
}

export function readRevealInput(context: IExecuteFunctions, itemIndex: number): RevealInput {
	const contactIds = splitList(context.getNodeParameter('contactIds', itemIndex, []));
	if (
		contactIds.length < 1 ||
		contactIds.length > 10 ||
		new Set(contactIds).size !== contactIds.length ||
		contactIds.some((id) => id.length > 64)
	) {
		throw invalid(
			context,
			itemIndex,
			"'Contact IDs' needs 1 to 10 different contact IDs",
			"Enter 1 to 10 different contact IDs from the Contact 'Search' operation in 'Contact IDs'.",
		);
	}
	const maxCredits = Number(context.getNodeParameter('maxCredits', itemIndex, 0));
	if (!Number.isSafeInteger(maxCredits) || maxCredits < 0) {
		throw invalid(
			context,
			itemIndex,
			"'Credit Limit' must be a whole number of 0 or more",
			"Enter a whole number in 'Credit Limit'. Use 0 to reveal only contacts that cost no credits.",
		);
	}
	const idempotencyKey = createHash('sha256')
		.update(`${JSON.stringify([...contactIds].sort())}:${maxCredits}`)
		.digest('hex');
	return { contactIds, maxCredits, idempotencyKey };
}
