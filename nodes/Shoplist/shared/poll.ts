import type { IDataObject, IPollFunctions } from 'n8n-workflow';

import type { ListStore } from './client';
import { readListStores } from './lists';

/**
 * A list refresh stamps the stores it adds with the time it started and shows them when it
 * ends, so they can appear after a store with a later 'joined_at'. The position moves past a
 * store only once the store joined this long ago, when any refresh that began before it is over.
 */
const SETTLE_MS = 15 * 60_000;

/**
 * The position of a list no store has joined yet. Stores the list does not count as new have
 * no 'joined_at', and Shoplist leaves them out of every request that sends 'joined_after'.
 */
const BEFORE_ALL = '1970-01-01T00:00:00.000000Z';

/** What the trigger remembers between polls, in workflow static data. */
interface Position extends IDataObject {
	list: string;
	/** A 'joined_at' the list returned, never a clock time. Later stores are read on each poll. */
	joinedAfter: string;
	/** The stores already delivered that joined after it: store ID to 'joined_at'. */
	delivered: Record<string, string>;
}

/**
 * The stores that joined the list since the last poll, each one once. The first poll of a
 * list records its newest store and returns nothing. The position moves only after every
 * page was read, so the next poll reads everything again after a failure.
 *
 * 'joined_at' always has six decimals, so text order is time order. Going through Date would
 * drop the microseconds and with them the difference between two stores.
 */
export async function pollNewStores(
	this: IPollFunctions,
	list: string,
	groups: string[],
): Promise<ListStore[]> {
	const position = this.getWorkflowStaticData('node') as Partial<Position>;
	const settled = new Date(Date.now() - SETTLE_MS).toISOString().replace('Z', '000Z');

	if (position.list !== list || position.joinedAfter === undefined) {
		const [newest] = await readListStores.call(this, list, {
			groups,
			joinedAfter: BEFORE_ALL,
			limit: 1,
		});
		position.list = list;
		position.joinedAfter = newest?.joined_at ?? BEFORE_ALL;
		position.delivered = {};
		return [];
	}

	const entries = await readListStores.call(this, list, {
		groups,
		joinedAfter: position.joinedAfter,
	});

	// n8n can start a poll while a slow one still runs, so read the position again here.
	// Nothing below waits, so only one of the two can deliver a store.
	let joinedAfter = position.joinedAfter;
	const delivered = new Map(Object.entries(position.delivered ?? {}));
	const fresh: ListStore[] = [];
	for (const entry of entries) {
		if (entry.joined_at === null || entry.joined_at <= joinedAfter) continue;
		const id = String(entry.store.id);
		const before = delivered.get(id);
		if (before === undefined) fresh.push(entry);
		if (before === undefined || entry.joined_at > before) delivered.set(id, entry.joined_at);
	}

	for (const joinedAt of delivered.values()) {
		if (joinedAt <= settled && joinedAt > joinedAfter) joinedAfter = joinedAt;
	}
	position.joinedAfter = joinedAfter;
	position.delivered = Object.fromEntries(
		[...delivered].filter(([, joinedAt]) => joinedAt > joinedAfter),
	);
	return fresh;
}
