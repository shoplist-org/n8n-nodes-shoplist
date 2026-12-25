import type {
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { readListId } from './shared/inputs';
import {
	DEFAULT_STORE_GROUPS,
	STORE_GROUPS,
	listLocator,
	readListStores,
	searchLists,
} from './shared/lists';
import { pollNewStores } from './shared/poll';
import { listStoreRecord } from './shared/simplify';

/** How many stores a manual test run shows. */
const SAMPLE_SIZE = 3;

export class ShoplistTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Shoplist Trigger',
		name: 'shoplistTrigger',
		icon: { light: 'file:../../icons/shoplist.svg', dark: 'file:../../icons/shoplist.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: 'New Store on a List',
		description: 'Starts the workflow when a Shopify store joins a Shoplist list',
		defaults: { name: 'Shoplist Trigger' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'shoplistApi', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'New Store on a List',
						value: 'newStoreOnList',
						description: 'A Shopify store joined one of your lists in Shoplist',
					},
				],
				default: 'newStoreOnList',
			},
			listLocator,
			{
				displayName: 'Simplify',
				name: 'simplify',
				type: 'boolean',
				default: true,
				description:
					'Whether to return a simplified version of the response instead of the raw data',
			},
			{
				displayName: 'Include',
				name: 'include',
				type: 'multiOptions',
				options: STORE_GROUPS,
				default: ['location', 'company', 'traffic', 'apps', 'contact_channels'],
				description: 'The groups of store data to return with each store',
				displayOptions: { show: { simplify: [false] } },
			},
		],
	};

	methods = { listSearch: { searchLists } };

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		try {
			const list = readListId(this, this.getNodeParameter('list'));
			const simplify = this.getNodeParameter('simplify', true) as boolean;
			const groups = simplify
				? DEFAULT_STORE_GROUPS
				: (this.getNodeParameter('include', DEFAULT_STORE_GROUPS) as string[]);

			const entries =
				this.getMode() === 'manual'
					? await readListStores.call(this, list, { groups, limit: SAMPLE_SIZE })
					: await pollNewStores.call(this, list, groups);
			if (entries.length === 0) return null;
			return [
				this.helpers.returnJsonArray(entries.map((entry) => listStoreRecord(entry, simplify))),
			];
		} catch (error) {
			// Both constructors return an error of their own class unchanged.
			if (error instanceof NodeOperationError) {
				throw new NodeOperationError(this.getNode(), error);
			}
			throw new NodeApiError(this.getNode(), error as JsonObject);
		}
	}
}
