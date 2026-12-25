import type { IDataObject } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';

import type { Page } from './client';
import type { ShoplistContext } from './transport';

/**
 * Follows Shoplist's next_cursor until the API has no more pages or `limit`
 * records are collected. `limit` is undefined when Return All is on. The cursor
 * never leaves this function: the node returns only the records.
 */
export async function shoplistRequestAllItems<T extends IDataObject>(
	this: ShoplistContext,
	itemIndex: number | undefined,
	fetchPage: (cursor: string | undefined, pageSize: number) => Promise<Page<T>>,
	maxPageSize: number,
	limit?: number,
): Promise<T[]> {
	const records: T[] = [];
	const seenCursors = new Set<string>();
	let cursor: string | undefined;

	for (;;) {
		const pageSize =
			limit === undefined ? maxPageSize : Math.min(maxPageSize, limit - records.length);
		const page = await fetchPage(cursor, pageSize);
		records.push(...page.data);

		if (limit !== undefined && records.length >= limit) break;
		if (!page.has_more || !page.next_cursor) break;
		if (seenCursors.has(page.next_cursor)) {
			throw new NodeOperationError(this.getNode(), 'Shoplist returned the same page twice', {
				itemIndex,
				description: 'Run the node again. If this keeps happening, contact Shoplist support.',
			});
		}
		seenCursors.add(page.next_cursor);
		cursor = page.next_cursor;
	}

	return limit === undefined ? records : records.slice(0, limit);
}
