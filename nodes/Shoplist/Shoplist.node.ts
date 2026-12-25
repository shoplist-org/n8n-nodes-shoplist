import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeListSearchResult,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { PAGE_SIZE, getTaxonomy, searchApps } from './shared/client';
import { listLocator, searchLists } from './shared/lists';
import { runOperation, type AppIdCache } from './shared/operations';

/**
 * Programmatic style: list operations follow Shoplist's body cursor across pages,
 * paid calls carry idempotency keys, reveals hash their input into a stable key,
 * and app handles in filters resolve to app IDs before the search.
 */
export class Shoplist implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Shoplist',
		name: 'shoplist',
		icon: { light: 'file:../../icons/shoplist.svg', dark: 'file:../../icons/shoplist.dark.svg' },
		group: ['input'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Find Shopify stores, apps, contacts and lists with Shoplist',
		defaults: { name: 'Shoplist' },
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'shoplistApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'App', value: 'app' },
					{ name: 'Contact', value: 'contact' },
					{ name: 'List', value: 'list' },
					{ name: 'Store', value: 'store' },
				],
				default: 'store',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['store'] } },
				options: [
					{
						name: 'Count',
						value: 'count',
						action: 'Count stores',
						description: 'Count the Shopify stores that match your filters',
					},
					{
						name: 'Enrich Domains',
						value: 'enrich',
						action: 'Enrich store domains',
						description: 'Get Shoplist data for up to 100 store domains at once',
					},
					{
						name: 'Get',
						value: 'get',
						action: 'Get store',
						description: 'Get a Shopify store by domain, Shoplist ID or URL',
					},
					{
						name: 'Search',
						value: 'search',
						action: 'Search stores',
						description: 'Search Shopify stores by country, category, apps, traffic and more',
					},
					{
						name: 'Search by App',
						value: 'searchByApp',
						action: 'Search stores by app',
						description: 'Search the Shopify stores that run an app',
					},
				],
				default: 'search',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['app'] } },
				options: [
					{
						name: 'Get',
						value: 'get',
						action: 'Get app',
						description: 'Get a Shopify app by App Store handle, Shoplist ID or URL',
					},
				],
				default: 'get',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['contact'] } },
				options: [
					{
						name: 'Reveal',
						value: 'reveal',
						action: 'Reveal contacts',
						description: 'Reveal the email addresses and phone numbers of up to 10 contacts',
					},
					{
						name: 'Search',
						value: 'search',
						action: 'Search contacts',
						description: 'Search people at stores your team has unlocked in Shoplist',
					},
				],
				default: 'search',
			},

			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['list'] } },
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						action: 'Get many lists',
						description: 'Get the store lists you can open in Shoplist',
					},
					{
						name: 'Get Stores',
						value: 'getStores',
						action: 'Get stores on a list',
						description: 'Get the stores on a list, with why and when each one joined',
					},
				],
				default: 'getAll',
			},

			// List → Get Stores
			{
				...listLocator,
				displayOptions: { show: { resource: ['list'], operation: ['getStores'] } },
			},

			// Store → Get
			{
				displayName: 'Store',
				name: 'store',
				type: 'resourceLocator',
				default: { mode: 'domain', value: '' },
				required: true,
				description: 'The store to get',
				displayOptions: { show: { resource: ['store'], operation: ['get'] } },
				modes: [
					{
						displayName: 'By Domain',
						name: 'domain',
						type: 'string',
						placeholder: 'e.g. gymshark.com',
						validation: [
							{
								type: 'regex',
								properties: {
									regex: '^\\s*(?:https?:\\/\\/)?[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}.*$',
									errorMessage: 'Enter a domain such as gymshark.com',
								},
							},
						],
					},
					{
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'e.g. 32e4d994-807a-4d54-912b-4762d452bd12',
					},
					{
						displayName: 'By URL',
						name: 'url',
						type: 'string',
						placeholder: 'e.g. https://www.gymshark.com/collections/new',
						extractValue: { type: 'regex', regex: '^\\s*https?:\\/\\/([^/?#:]+)' },
						validation: [
							{
								type: 'regex',
								properties: {
									regex: '^\\s*https?:\\/\\/[^/?#:\\s]+.*$',
									errorMessage: 'Enter a URL that starts with https://',
								},
							},
						],
					},
				],
			},

			// App → Get
			{
				displayName: 'App',
				name: 'app',
				type: 'resourceLocator',
				default: { mode: 'list', value: '' },
				required: true,
				description: 'The Shopify app to get',
				displayOptions: { show: { resource: ['app'], operation: ['get'] } },
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						placeholder: 'Select an app...',
						typeOptions: { searchListMethod: 'searchApps', searchable: true },
					},
					{
						displayName: 'By Handle',
						name: 'handle',
						type: 'string',
						placeholder: 'e.g. klaviyo-email-marketing',
						validation: [
							{
								type: 'regex',
								properties: {
									regex: '^\\s*[a-zA-Z0-9][a-zA-Z0-9-]*\\s*$',
									errorMessage:
										'Enter the handle from the App Store URL, such as klaviyo-email-marketing',
								},
							},
						],
						url: '=https://apps.shopify.com/{{$value}}',
					},
					{
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'e.g. c7d45447-7446-4eb8-9af6-b62c0bfdc3ed',
					},
					{
						displayName: 'By URL',
						name: 'url',
						type: 'string',
						placeholder: 'e.g. https://apps.shopify.com/klaviyo-email-marketing',
						extractValue: {
							type: 'regex',
							regex: 'apps\\.shopify\\.com\\/([a-zA-Z0-9][a-zA-Z0-9-]*)',
						},
						validation: [
							{
								type: 'regex',
								properties: {
									regex:
										'^\\s*(?:https?:\\/\\/)?apps\\.shopify\\.com\\/[a-zA-Z0-9][a-zA-Z0-9-]*.*$',
									errorMessage:
										'Enter a Shopify App Store URL such as https://apps.shopify.com/klaviyo-email-marketing',
								},
							},
						],
					},
				],
			},

			// Store → Search by App (the same field, shown for one operation at a time)
			{
				displayName: 'App',
				name: 'app',
				type: 'resourceLocator',
				default: { mode: 'list', value: '' },
				required: true,
				description: 'The Shopify app the stores run',
				displayOptions: { show: { resource: ['store'], operation: ['searchByApp'] } },
				modes: [
					{
						displayName: 'From List',
						name: 'list',
						type: 'list',
						placeholder: 'Select an app...',
						typeOptions: { searchListMethod: 'searchApps', searchable: true },
					},
					{
						displayName: 'By Handle',
						name: 'handle',
						type: 'string',
						placeholder: 'e.g. klaviyo-email-marketing',
						validation: [
							{
								type: 'regex',
								properties: {
									regex: '^\\s*[a-zA-Z0-9][a-zA-Z0-9-]*\\s*$',
									errorMessage:
										'Enter the handle from the App Store URL, such as klaviyo-email-marketing',
								},
							},
						],
						url: '=https://apps.shopify.com/{{$value}}',
					},
					{
						displayName: 'By ID',
						name: 'id',
						type: 'string',
						placeholder: 'e.g. c7d45447-7446-4eb8-9af6-b62c0bfdc3ed',
					},
					{
						displayName: 'By URL',
						name: 'url',
						type: 'string',
						placeholder: 'e.g. https://apps.shopify.com/klaviyo-email-marketing',
						extractValue: {
							type: 'regex',
							regex: 'apps\\.shopify\\.com\\/([a-zA-Z0-9][a-zA-Z0-9-]*)',
						},
						validation: [
							{
								type: 'regex',
								properties: {
									regex:
										'^\\s*(?:https?:\\/\\/)?apps\\.shopify\\.com\\/[a-zA-Z0-9][a-zA-Z0-9-]*.*$',
									errorMessage:
										'Enter a Shopify App Store URL such as https://apps.shopify.com/klaviyo-email-marketing',
								},
							},
						],
					},
				],
			},

			// Store → Enrich Domains
			{
				displayName: 'Domains',
				name: 'domains',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				required: true,
				placeholder: 'e.g. gymshark.com, https://www.allbirds.com/',
				description:
					'Up to 100 store domains or URLs, separated by commas or new lines. Each one becomes an output item.',
				displayOptions: { show: { resource: ['store'], operation: ['enrich'] } },
			},

			// Contact → Reveal
			{
				displayName: 'Contact IDs',
				name: 'contactIds',
				type: 'string',
				typeOptions: { multipleValues: true, multipleValueButtonText: 'Add Contact ID' },
				default: [],
				required: true,
				placeholder: 'e.g. 07a00000-0000-4000-8000-000000000006',
				description: "1 to 10 contact IDs from the Contact 'Search' operation",
				displayOptions: { show: { resource: ['contact'], operation: ['reveal'] } },
			},
			{
				displayName: 'Credit Limit',
				name: 'maxCredits',
				type: 'number',
				typeOptions: { minValue: 0, numberPrecision: 0 },
				default: 0,
				required: true,
				description:
					'The most Shoplist credits this reveal may use. Contacts at stores your team has unlocked cost 0 credits.',
				displayOptions: { show: { resource: ['contact'], operation: ['reveal'] } },
			},

			// Paging for Store → Search, Store → Search by App, Contact → Search and both List operations
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: {
					show: {
						resource: ['store', 'contact', 'list'],
						operation: ['search', 'searchByApp', 'getAll', 'getStores'],
					},
				},
			},
			{
				displayName:
					"Each store returned counts toward your Shoplist store credits. 'Return All' can use many of them on a broad search, so narrow it with 'Filters' first.",
				name: 'returnAllNotice',
				type: 'notice',
				default: '',
				displayOptions: {
					show: { resource: ['store'], operation: ['search', 'searchByApp'], returnAll: [true] },
				},
			},
			{
				displayName:
					"Each store counts once per billing period toward your Shoplist store allowance. To read only the stores that joined lately, add 'Joined After' under 'Options'.",
				name: 'returnAllListNotice',
				type: 'notice',
				default: '',
				displayOptions: {
					show: { resource: ['list'], operation: ['getStores'], returnAll: [true] },
				},
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: {
					show: {
						resource: ['store', 'contact', 'list'],
						operation: ['search', 'searchByApp', 'getAll', 'getStores'],
						returnAll: [false],
					},
				},
			},

			// Simplify for operations that return store or app records
			{
				displayName: 'Simplify',
				name: 'simplify',
				type: 'boolean',
				default: true,
				description:
					'Whether to return a simplified version of the response instead of the raw data',
				displayOptions: {
					show: {
						resource: ['store', 'app', 'list'],
						operation: ['search', 'searchByApp', 'get', 'enrich', 'getStores'],
					},
				},
			},

			// Store filters for Store → Search, Count and Search by App
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: {
					show: { resource: ['store'], operation: ['search', 'count', 'searchByApp'] },
				},
				options: [
					{
						displayName: 'Advanced Filters (JSON)',
						name: 'advancedFilters',
						type: 'json',
						default: '{}',
						description:
							'A Shoplist filter object for filters that have no field here, such as {"currencies": ["USD"]}. The other filters in this list take priority. See the <a href="https://shoplist.co/docs" target="_blank">Shoplist API documentation</a>.',
					},
					{
						displayName: 'Apps',
						name: 'apps',
						type: 'string',
						typeOptions: { multipleValues: true, multipleValueButtonText: 'Add App' },
						default: [],
						placeholder: 'e.g. klaviyo-email-marketing',
						displayOptions: { hide: { '/operation': ['searchByApp'] } },
						description:
							'Stores must run at least one of these apps. Enter Shopify App Store handles, App Store URLs or Shoplist app IDs.',
					},
					{
						displayName: 'Category Names or IDs',
						name: 'categories',
						type: 'multiOptions',
						typeOptions: { loadOptionsMethod: 'listCategories' },
						default: [],
						description:
							'Choose from the list, or specify IDs using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
					},
					{
						displayName: 'Countries',
						name: 'countries',
						type: 'string',
						typeOptions: { multipleValues: true, multipleValueButtonText: 'Add Country' },
						default: [],
						placeholder: 'e.g. US',
						description: 'Two-letter country codes of the countries where the stores are based',
					},
					{
						displayName: 'Has a Public Email',
						name: 'requireEmail',
						type: 'boolean',
						default: false,
						description: 'Whether to return only stores that list a public business email address',
					},
					{
						displayName: 'Has a Public Phone',
						name: 'requirePhone',
						type: 'boolean',
						default: false,
						description: 'Whether to return only stores that list a public business phone number',
					},
					{
						displayName: 'Shopify Plus Only',
						name: 'shopifyPlusOnly',
						type: 'boolean',
						default: false,
						description: 'Whether to return only stores on Shopify Plus',
					},
					{
						displayName: 'Traffic Tiers',
						name: 'trafficTiers',
						type: 'string',
						typeOptions: { multipleValues: true, multipleValueButtonText: 'Add Traffic Tier' },
						default: [],
						placeholder: 'e.g. Top 10k',
						description: 'Traffic rank tiers of the stores, as Shoplist labels them',
					},
				],
			},

			// Contact filters for Contact → Search
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { resource: ['contact'], operation: ['search'] } },
				options: [
					{
						displayName: 'Job Title',
						name: 'jobTitle',
						type: 'string',
						default: '',
						placeholder: 'e.g. Marketing',
						description: 'Part of the job title, in any letter case',
					},
					{
						displayName: 'Search Text',
						name: 'searchText',
						type: 'string',
						default: '',
						placeholder: 'e.g. gymshark',
						description: 'Text that matches a contact name, or the name or domain of their store',
					},
					{
						displayName: 'Seniority',
						name: 'seniority',
						type: 'string',
						default: '',
						placeholder: 'e.g. Director',
						description: 'The seniority level of the contact, in any letter case',
					},
					{
						displayName: 'Store Domain',
						name: 'storeDomain',
						type: 'string',
						default: '',
						placeholder: 'e.g. gymshark.com',
						description: 'The domain of the store the contacts work at',
					},
				],
			},

			// Options for Store → Search and Search by App
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				displayOptions: { show: { resource: ['store'], operation: ['search', 'searchByApp'] } },
				options: [
					{
						displayName: 'Sort',
						name: 'sort',
						type: 'options',
						options: [
							{
								name: 'Newest',
								value: 'newest',
								description: 'Stores Shoplist recorded most recently first',
							},
							{
								name: 'Stable Store ID',
								value: 'id',
								description: 'A fixed order that does not change between runs',
							},
							{ name: 'Top', value: 'top', description: 'Stores with the most traffic first' },
						],
						default: 'top',
						description: 'The order of the returned stores',
					},
				],
			},

			// Options for List → Get Stores
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add option',
				default: {},
				displayOptions: { show: { resource: ['list'], operation: ['getStores'] } },
				options: [
					{
						displayName: 'Joined After',
						name: 'joinedAfter',
						type: 'dateTime',
						default: '',
						description: 'Return only the stores that joined the list after this time',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			async listCategories(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const { data } = await getTaxonomy.call(this);
				return data.categories.map(({ label, value }) => ({ name: label, value }));
			},
		},
		listSearch: {
			searchLists,
			async searchApps(
				this: ILoadOptionsFunctions,
				filter?: string,
				paginationToken?: string,
			): Promise<INodeListSearchResult> {
				const page = await searchApps.call(this, {
					limit: PAGE_SIZE.apps,
					...(filter?.trim() ? { query: filter.trim() } : {}),
					...(paginationToken ? { cursor: paginationToken } : {}),
				});
				return {
					results: page.data.map((app: IDataObject) => ({
						name: String(app.name),
						value: String(app.id),
						url: typeof app.app_store_url === 'string' ? app.app_store_url : undefined,
					})),
					paginationToken: page.has_more && page.next_cursor ? page.next_cursor : undefined,
				};
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const appIds: AppIdCache = new Map();

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const records = await runOperation(this, resource, operation, i, appIds);
				returnData.push(
					...this.helpers.constructExecutionMetaData(this.helpers.returnJsonArray(records), {
						itemData: { item: i },
					}),
				);
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				// Both constructors return an error of their own class unchanged, with its item index.
				if (error instanceof NodeOperationError) {
					throw new NodeOperationError(this.getNode(), error, { itemIndex: i });
				}
				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
