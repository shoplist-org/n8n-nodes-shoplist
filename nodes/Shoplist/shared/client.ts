/**
 * The Shoplist API endpoints this node calls, with the parts of their request and
 * response shapes it reads. Field names follow the Shoplist API (snake_case).
 * Reference: https://shoplist.co/docs
 */
import type { IDataObject } from 'n8n-workflow';

import { shoplistRequest, type ShoplistContext } from './transport';

export interface Page<T extends IDataObject = IDataObject> {
	data: T[];
	has_more: boolean;
	next_cursor: string | null;
}

export interface ListRequest extends IDataObject {
	limit?: number;
	cursor?: string;
}

export interface StoreSearchRequest extends ListRequest {
	filters: IDataObject;
	sort?: string;
}

export interface ContactSearchRequest extends ListRequest {
	filters: IDataObject;
}

export interface AppSearchRequest extends ListRequest {
	query?: string;
}

export interface ListStoresRequest extends ListRequest {
	joined_after?: string;
	/** Store groups, separated by commas. */
	include?: string;
}

/** One store on a list: why and when it joined, the team's status and note, and the store record. */
export interface ListStore extends IDataObject {
	reason: string | null;
	reason_at: string | null;
	/** UTC time with microseconds, or null for a store the list does not count as new. */
	joined_at: string | null;
	status: string;
	note: string | null;
	store: IDataObject;
}

/** Largest page each list endpoint accepts. */
export const PAGE_SIZE = { stores: 100, contacts: 50, apps: 100, lists: 100 } as const;

/** Encodes one URL path segment. Callers reject empty, '.' and '..' values first. */
function pathSegment(value: string): string {
	return encodeURIComponent(value);
}

export async function searchStores(
	this: ShoplistContext,
	body: StoreSearchRequest,
	idempotencyKey: string,
	itemIndex: number,
): Promise<Page> {
	return (shoplistRequest<Page>).call(this, 'POST', '/v1/stores/search', {
		body,
		idempotencyKey,
		itemIndex,
	});
}

export async function listAppStores(
	this: ShoplistContext,
	app: string,
	body: StoreSearchRequest,
	idempotencyKey: string,
	itemIndex: number,
): Promise<Page> {
	return (shoplistRequest<Page>).call(this, 'POST', `/v1/apps/${pathSegment(app)}/stores`, {
		body,
		idempotencyKey,
		itemIndex,
	});
}

export async function countStores(
	this: ShoplistContext,
	filters: IDataObject,
	itemIndex: number,
): Promise<{ data: IDataObject }> {
	return (shoplistRequest<{ data: IDataObject }>).call(this, 'POST', '/v1/stores/count', {
		body: { filters },
		itemIndex,
	});
}

export async function getStore(
	this: ShoplistContext,
	store: string,
	itemIndex: number,
): Promise<{ data: IDataObject }> {
	return (shoplistRequest<{ data: IDataObject }>).call(
		this,
		'GET',
		`/v1/stores/${pathSegment(store)}`,
		{ itemIndex },
	);
}

export async function enrichStores(
	this: ShoplistContext,
	domains: string[],
	idempotencyKey: string,
	itemIndex: number,
): Promise<{ data: IDataObject[] }> {
	return (shoplistRequest<{ data: IDataObject[] }>).call(this, 'POST', '/v1/stores/enrich', {
		body: { domains },
		idempotencyKey,
		itemIndex,
	});
}

export async function getApp(
	this: ShoplistContext,
	app: string,
	itemIndex?: number,
): Promise<{ data: IDataObject }> {
	return (shoplistRequest<{ data: IDataObject }>).call(
		this,
		'GET',
		`/v1/apps/${pathSegment(app)}`,
		{ itemIndex },
	);
}

export async function searchApps(this: ShoplistContext, body: AppSearchRequest): Promise<Page> {
	return (shoplistRequest<Page>).call(this, 'POST', '/v1/apps/search', { body });
}

export async function searchContacts(
	this: ShoplistContext,
	body: ContactSearchRequest,
	itemIndex: number,
): Promise<Page> {
	return (shoplistRequest<Page>).call(this, 'POST', '/v1/contacts/search', { body, itemIndex });
}

export async function revealContacts(
	this: ShoplistContext,
	contactIds: string[],
	maxCredits: number,
	idempotencyKey: string,
	itemIndex: number,
): Promise<{ data: IDataObject[] }> {
	return (shoplistRequest<{ data: IDataObject[] }>).call(this, 'POST', '/v1/contacts/reveal', {
		body: { contact_ids: contactIds, max_credits: maxCredits },
		idempotencyKey,
		itemIndex,
	});
}

export async function listLists(
	this: ShoplistContext,
	qs: ListRequest,
	itemIndex?: number,
): Promise<Page> {
	return (shoplistRequest<Page>).call(this, 'GET', '/v1/lists', { qs, itemIndex });
}

export async function listListStores(
	this: ShoplistContext,
	list: string,
	qs: ListStoresRequest,
	itemIndex?: number,
): Promise<Page<ListStore>> {
	return (shoplistRequest<Page<ListStore>>).call(
		this,
		'GET',
		`/v1/lists/${pathSegment(list)}/stores`,
		{ qs, itemIndex },
	);
}

export async function getTaxonomy(
	this: ShoplistContext,
): Promise<{ data: { categories: Array<{ value: string; label: string }> } }> {
	return (shoplistRequest<{ data: { categories: Array<{ value: string; label: string }> } }>).call(
		this,
		'GET',
		'/v1/taxonomy',
	);
}
