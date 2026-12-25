import { randomUUID } from 'crypto';
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import {
	PAGE_SIZE,
	countStores,
	enrichStores,
	getApp,
	getStore,
	listAppStores,
	listLists,
	revealContacts,
	searchContacts,
	searchStores,
} from './client';
import {
	handleFromAppStoreUrl,
	isShoplistId,
	readApp,
	readContactFilters,
	readDomains,
	readJoinedAfter,
	readLimit,
	readListId,
	readRevealInput,
	readStore,
	readStoreFilters,
} from './inputs';
import { DEFAULT_STORE_GROUPS, readListStores } from './lists';
import { shoplistRequestAllItems } from './pagination';
import { listStoreRecord, simplifyApp, simplifyEnrichment, simplifyStore } from './simplify';

/** App handles resolved to Shoplist app IDs during one execution. */
export type AppIdCache = Map<string, string>;

function simplifyOn(context: IExecuteFunctions, itemIndex: number): boolean {
	return context.getNodeParameter('simplify', itemIndex, true) as boolean;
}

function resolveApps(context: IExecuteFunctions, itemIndex: number, cache: AppIdCache) {
	return async (apps: string[]): Promise<string[]> => {
		const ids: string[] = [];
		for (const entry of apps) {
			if (isShoplistId(entry)) {
				ids.push(entry);
				continue;
			}
			const handle = (handleFromAppStoreUrl(entry) ?? entry).toLowerCase();
			let id = cache.get(handle);
			if (id === undefined) {
				id = String((await getApp.call(context, handle, itemIndex)).data.id);
				cache.set(handle, id);
			}
			ids.push(id);
		}
		return ids;
	};
}

function storeSort(context: IExecuteFunctions, itemIndex: number): string {
	const options = context.getNodeParameter('options', itemIndex, {}) as IDataObject;
	return typeof options.sort === 'string' ? options.sort : 'top';
}

async function storeList(
	context: IExecuteFunctions,
	itemIndex: number,
	cache: AppIdCache,
	app?: string,
): Promise<IDataObject[]> {
	const filters = await readStoreFilters(
		context,
		itemIndex,
		resolveApps(context, itemIndex, cache),
	);
	const sort = storeSort(context, itemIndex);
	const limit = readLimit(context, itemIndex);
	const stores = await shoplistRequestAllItems.call(
		context,
		itemIndex,
		async (cursor, pageSize) => {
			const body = { filters, sort, limit: pageSize, ...(cursor ? { cursor } : {}) };
			// A fresh key per page; the transport reuses it when it retries that page.
			return app === undefined
				? searchStores.call(context, body, randomUUID(), itemIndex)
				: listAppStores.call(context, app, body, randomUUID(), itemIndex);
		},
		PAGE_SIZE.stores,
		limit,
	);
	return simplifyOn(context, itemIndex) ? stores.map(simplifyStore) : stores;
}

/** Runs one operation for one input item and returns one record per output item. */
export async function runOperation(
	context: IExecuteFunctions,
	resource: string,
	operation: string,
	itemIndex: number,
	cache: AppIdCache,
): Promise<IDataObject[]> {
	if (resource === 'store') {
		switch (operation) {
			case 'search':
				return storeList(context, itemIndex, cache);
			case 'searchByApp':
				return storeList(context, itemIndex, cache, readApp(context, itemIndex));
			case 'count': {
				const filters = await readStoreFilters(
					context,
					itemIndex,
					resolveApps(context, itemIndex, cache),
				);
				return [(await countStores.call(context, filters, itemIndex)).data];
			}
			case 'get': {
				const { data } = await getStore.call(context, readStore(context, itemIndex), itemIndex);
				return [simplifyOn(context, itemIndex) ? simplifyStore(data) : data];
			}
			case 'enrich': {
				const domains = readDomains(context, itemIndex);
				const { data } = await enrichStores.call(context, domains, randomUUID(), itemIndex);
				return simplifyOn(context, itemIndex) ? data.map(simplifyEnrichment) : data;
			}
		}
	}

	if (resource === 'app' && operation === 'get') {
		const { data } = await getApp.call(context, readApp(context, itemIndex), itemIndex);
		return [simplifyOn(context, itemIndex) ? simplifyApp(data) : data];
	}

	if (resource === 'list') {
		switch (operation) {
			case 'getAll':
				return shoplistRequestAllItems.call(
					context,
					itemIndex,
					async (cursor, pageSize) =>
						listLists.call(context, { limit: pageSize, ...(cursor ? { cursor } : {}) }, itemIndex),
					PAGE_SIZE.lists,
					readLimit(context, itemIndex),
				);
			case 'getStores': {
				const list = readListId(context, context.getNodeParameter('list', itemIndex), itemIndex);
				const simplify = simplifyOn(context, itemIndex);
				const entries = await readListStores.call(
					context,
					list,
					{
						groups: DEFAULT_STORE_GROUPS,
						joinedAfter: readJoinedAfter(context, itemIndex),
						limit: readLimit(context, itemIndex),
					},
					itemIndex,
				);
				return entries.map((entry) => listStoreRecord(entry, simplify));
			}
		}
	}

	if (resource === 'contact') {
		switch (operation) {
			case 'search': {
				const filters = readContactFilters(context, itemIndex);
				return shoplistRequestAllItems.call(
					context,
					itemIndex,
					async (cursor, pageSize) =>
						searchContacts.call(
							context,
							{ filters, limit: pageSize, ...(cursor ? { cursor } : {}) },
							itemIndex,
						),
					PAGE_SIZE.contacts,
					readLimit(context, itemIndex),
				);
			}
			case 'reveal': {
				const { contactIds, maxCredits, idempotencyKey } = readRevealInput(context, itemIndex);
				const { data } = await revealContacts.call(
					context,
					contactIds,
					maxCredits,
					idempotencyKey,
					itemIndex,
				);
				return data;
			}
		}
	}

	throw new NodeOperationError(
		context.getNode(),
		`The operation '${operation}' is not available for the resource '${resource}'`,
		{ itemIndex, description: "Select a 'Resource' and 'Operation' from the lists." },
	);
}
