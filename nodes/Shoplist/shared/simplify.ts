import type { IDataObject } from 'n8n-workflow';

import type { ListStore } from './client';

function group(record: IDataObject, name: string): IDataObject {
	const value = record[name];
	return value && typeof value === 'object' && !Array.isArray(value) ? (value as IDataObject) : {};
}

function revenueLabel(store: IDataObject): string | null {
	const revenue = group(group(store, 'company'), 'estimated_annual_revenue');
	return typeof revenue.label === 'string' ? revenue.label : null;
}

function appCount(store: IDataObject): number | null {
	const total = group(store, 'apps').total;
	return typeof total === 'number' ? total : null;
}

/** The 10 store fields most workflows use, with nested groups flattened. */
export function simplifyStore(store: IDataObject): IDataObject {
	return {
		id: store.id,
		domain: store.domain,
		name: store.name,
		url: store.url,
		status: store.status,
		category: store.category,
		country: group(store, 'location').country ?? null,
		traffic_rank_tier: group(store, 'traffic').rank_tier ?? null,
		estimated_annual_revenue: revenueLabel(store),
		app_count: appCount(store),
	};
}

/**
 * One store on a list as one flat record: the store's own fields, then why and when it
 * joined. The store already has a `status`, open or closed, so the team's is `list_status`.
 * Simplified stores keep their main public email and phone, which sales tools need.
 */
export function listStoreRecord(entry: ListStore, simplify: boolean): IDataObject {
	const { store, reason, reason_at, joined_at, status, note } = entry;
	const channels = group(store, 'contact_channels');
	return {
		...(simplify
			? {
					...simplifyStore(store),
					email: channels.primary_email ?? null,
					phone: channels.primary_phone ?? null,
				}
			: store),
		reason,
		reason_at,
		joined_at,
		list_status: status,
		note,
	};
}

/** One enrichment result in at most 10 fields: the input, the outcome and the key store fields. */
export function simplifyEnrichment(result: IDataObject): IDataObject {
	const store = group(result, 'store');
	const simplified: IDataObject = { input: result.input, outcome: result.outcome };
	if (Object.keys(store).length === 0) return simplified;
	return {
		...simplified,
		id: store.id,
		domain: store.domain,
		name: store.name,
		status: store.status,
		category: store.category,
		country: group(store, 'location').country ?? null,
		traffic_rank_tier: group(store, 'traffic').rank_tier ?? null,
		app_count: appCount(store),
	};
}

/** The 10 app fields most workflows use. */
export function simplifyApp(app: IDataObject): IDataObject {
	return {
		id: app.id,
		handle: app.handle,
		name: app.name,
		app_store_url: app.app_store_url,
		developer: group(app, 'developer').name ?? null,
		category: app.category,
		rating: app.rating,
		review_count: app.review_count,
		built_for_shopify: app.built_for_shopify,
		has_free_plan: app.has_free_plan,
	};
}
