import type {
	ILoadOptionsFunctions,
	INodeListSearchResult,
	INodeProperties,
	INodePropertyOptions,
} from 'n8n-workflow';

import { PAGE_SIZE, listListStores, listLists, type ListStore } from './client';
import { shoplistRequestAllItems } from './pagination';
import type { ShoplistContext } from './transport';

/** The groups of a store record Shoplist can return with each store on a list. */
export const STORE_GROUPS: INodePropertyOptions[] = [
	{ name: 'Apps', value: 'apps', description: 'The apps the store runs' },
	{
		name: 'Company',
		value: 'company',
		description: 'Company facts, such as estimated revenue',
	},
	{
		name: 'Contact Channels',
		value: 'contact_channels',
		description: 'Public business emails and phone numbers',
	},
	{ name: 'Location', value: 'location', description: 'Country, city, currency and shipping' },
	{ name: 'Social', value: 'social', description: 'Social profiles' },
	{
		name: 'Storefront',
		value: 'storefront',
		description: 'Theme, checkout, catalog and performance facts',
	},
	{ name: 'Traffic', value: 'traffic', description: 'Traffic rank and device mix' },
];

/** The groups Shoplist returns by default, plus the public emails and phone numbers. */
export const DEFAULT_STORE_GROUPS = ['location', 'company', 'traffic', 'apps', 'contact_channels'];

/** The 'List' field of the Shoplist and Shoplist Trigger nodes. */
export const listLocator: INodeProperties = {
	displayName: 'List',
	name: 'list',
	type: 'resourceLocator',
	default: { mode: 'list', value: '' },
	required: true,
	description: 'The store list in Shoplist',
	modes: [
		{
			displayName: 'From List',
			name: 'list',
			type: 'list',
			placeholder: 'Select a list...',
			typeOptions: { searchListMethod: 'searchLists', searchable: true },
		},
		{
			displayName: 'By ID',
			name: 'id',
			type: 'string',
			placeholder: 'e.g. 0f8f7a52-6a0e-4a53-9f0b-0d7c1f6f2b11',
		},
		{
			displayName: 'By URL',
			name: 'url',
			type: 'string',
			placeholder: 'e.g. https://app.shoplist.co/store-lists/0f8f7a52-6a0e-4a53-9f0b-0d7c1f6f2b11',
			extractValue: { type: 'regex', regex: 'store-lists\\/([0-9a-fA-F-]{36})' },
			validation: [
				{
					type: 'regex',
					properties: {
						regex: '.*store-lists\\/[0-9a-fA-F-]{36}.*',
						errorMessage: 'Enter the URL of a list in Shoplist',
					},
				},
			],
		},
	],
};

/** Options for 'List'. Two lists can share a name, so each shows how many stores it holds. */
export async function searchLists(
	this: ILoadOptionsFunctions,
	filter?: string,
	paginationToken?: string,
): Promise<INodeListSearchResult> {
	const page = await listLists.call(this, {
		limit: PAGE_SIZE.lists,
		...(paginationToken ? { cursor: paginationToken } : {}),
	});
	const text = filter?.trim().toLowerCase() ?? '';
	return {
		results: page.data
			.filter((list) => String(list.name).toLowerCase().includes(text))
			.map((list) => {
				const count = Number(list.store_count);
				return {
					name: `${String(list.name)} (${count.toLocaleString('en-US')} ${count === 1 ? 'store' : 'stores'})`,
					value: String(list.id),
					url: typeof list.url === 'string' ? list.url : undefined,
				};
			}),
		paginationToken: page.has_more && page.next_cursor ? page.next_cursor : undefined,
	};
}

/** The stores on a list, the newest to join first, across every page or up to `limit`. */
export async function readListStores(
	this: ShoplistContext,
	list: string,
	{ groups, joinedAfter, limit }: { groups: string[]; joinedAfter?: string; limit?: number },
	itemIndex?: number,
): Promise<ListStore[]> {
	return (shoplistRequestAllItems<ListStore>).call(
		this,
		itemIndex,
		async (cursor, pageSize) =>
			listListStores.call(
				this,
				list,
				{
					limit: pageSize,
					...(groups.length > 0 ? { include: groups.join(',') } : {}),
					...(joinedAfter ? { joined_after: joinedAfter } : {}),
					...(cursor ? { cursor } : {}),
				},
				itemIndex,
			),
		PAGE_SIZE.stores,
		limit,
	);
}
