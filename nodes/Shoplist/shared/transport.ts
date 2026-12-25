import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	INode,
	IPollFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';

export type ShoplistContext = IExecuteFunctions | ILoadOptionsFunctions | IPollFunctions;

export const SHOPLIST_API_URL = 'https://api.shoplist.co';

/** Lets Shoplist name the connector behind an API key call. */
export const USER_AGENT = 'shoplist-n8n';

const MAX_RETRIES = 2;
const MAX_RETRY_DELAY_MS = 30_000;

export interface ShoplistRequestOptions {
	/** Query parameters. */
	qs?: IDataObject;
	body?: IDataObject;
	/** Sent as Idempotency-Key, so a retried request never charges twice. */
	idempotencyKey?: string;
	itemIndex?: number;
}

interface FullResponse {
	statusCode: number;
	headers: Record<string, string | string[] | undefined>;
	body: unknown;
}

function header(response: FullResponse, name: string): string | undefined {
	const value = response.headers[name.toLowerCase()];
	return Array.isArray(value) ? value.join(', ') : value;
}

function parseBody(body: unknown): unknown {
	if (typeof body !== 'string') return body;
	try {
		return JSON.parse(body) as unknown;
	} catch {
		return body;
	}
}

/** The wait Shoplist asks for on 429 and 503, or undefined when it is missing or too long to wait in a run. */
function retryDelay(response: FullResponse): number | undefined {
	const value = header(response, 'retry-after')?.trim();
	if (!value) return undefined;
	const delay = /^\d+$/.test(value)
		? Number(value) * 1_000
		: Math.max(0, Date.parse(value) - Date.now());
	return Number.isFinite(delay) && delay <= MAX_RETRY_DELAY_MS ? delay : undefined;
}

const scopeHelp =
	"Give the API key the scope this operation needs: 'stores:read' for stores, 'lists:read' for lists and the Shoplist Trigger, 'apps:read' for apps, 'contacts:search' to search contacts and 'contacts:reveal' to reveal them.";

/** What to tell the user, by Shoplist problem code. The message says what happened; the description says what to do. */
const guidance: Record<string, { message?: string; description: string }> = {
	unauthenticated: {
		message: 'Shoplist did not accept the API key',
		description:
			"Check the API key in the 'Shoplist API' credential, or create a new key in Shoplist and update the credential.",
	},
	insufficient_scope: { description: scopeHelp },
	plan_required: {
		description:
			'This operation needs a paid Shoplist plan. Upgrade the plan of the team that owns the API key.',
	},
	allowance_exceeded: {
		description:
			"The team that owns the API key has used its store allowance for this period. Upgrade the Shoplist plan, or lower 'Limit' in operations that have it.",
	},
	insufficient_credits: {
		description: 'Add credits to the team in Shoplist, or lower the number of contacts to reveal.',
	},
	spending_cap_exceeded: {
		description: 'Raise the spending cap of the team in Shoplist, or wait until the cap resets.',
	},
	api_access_suspended: {
		description:
			'API access is paused for the team that owns the API key. Contact Shoplist support.',
	},
	key_owner_unavailable: {
		description:
			'The person who created the API key no longer has access to the team. Create a new key and update the credential.',
	},
	not_found: {
		description:
			"Check the value in 'Store', 'App' or 'List'. Shoplist may not track this store or app yet, and a list must be one the owner of the API key can open.",
	},
	invalid_request: {
		description: 'Check the parameters of the node and run it again.',
	},
	cursor_expired: {
		description: 'Run the node again to start the search from the first page.',
	},
	idempotency_in_progress: {
		description: 'The same request is still running. Run the node again in a few seconds.',
	},
	idempotency_key_reused: {
		description: 'Run the node again. If this keeps happening, contact Shoplist support.',
	},
	payload_too_large: {
		description: 'Send fewer values in one run, for example fewer domains or contact IDs.',
	},
	empty_selection: {
		description: "Enter at least one contact ID in 'Contact IDs'.",
	},
	rate_limited: {
		message: 'Shoplist received too many requests from this API key',
		description:
			"Wait a minute and run the node again, or turn on 'Retry On Fail' in the node settings.",
	},
	internal_error: {
		message: 'Shoplist could not complete the request',
		description:
			'Run the node again in a few minutes. If this keeps happening, contact Shoplist support.',
	},
	service_unavailable: {
		message: 'Shoplist is temporarily unavailable',
		description: 'Run the node again in a few minutes.',
	},
};

function fallbackCode(status: number): string {
	if (status === 401) return 'unauthenticated';
	if (status === 403) return 'insufficient_scope';
	if (status === 404) return 'not_found';
	if (status === 429) return 'rate_limited';
	if (status === 503) return 'service_unavailable';
	if (status >= 500) return 'internal_error';
	return 'invalid_request';
}

/** Builds the NodeApiError for a Shoplist answer outside 2xx. */
export function shoplistApiError(
	node: INode,
	response: FullResponse,
	itemIndex?: number,
): NodeApiError {
	const parsed = parseBody(response.body);
	const problem: IDataObject =
		parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as IDataObject) : {};
	const status = response.statusCode;
	const code = typeof problem.code === 'string' ? problem.code : fallbackCode(status);
	const help = guidance[code] ?? guidance[fallbackCode(status)];
	const detail = typeof problem.detail === 'string' ? problem.detail.replace(/\.$/, '') : undefined;
	const requestId =
		typeof problem.request_id === 'string' ? problem.request_id : header(response, 'x-request-id');
	const invalidInputs = Array.isArray(problem.errors)
		? (problem.errors as IDataObject[])
				.map((input) => `${String(input.path)}: ${String(input.message)}`)
				.join('; ')
		: '';
	const description = [
		invalidInputs && `Invalid inputs: ${invalidInputs}.`,
		help.description,
		requestId && `Shoplist request ID: ${requestId}.`,
	]
		.filter(Boolean)
		.join(' ');

	return new NodeApiError(node, { ...problem, httpCode: String(status) } as JsonObject, {
		message: help.message ?? detail ?? `Shoplist answered with HTTP status ${status}`,
		description,
		httpCode: String(status),
		itemIndex,
	});
}

/**
 * Calls the Shoplist API with the node's credential. Retries HTTP 429 and 503
 * up to twice when Shoplist asks for a wait of 30 seconds or less.
 */
export async function shoplistRequest<T>(
	this: ShoplistContext,
	method: IHttpRequestMethods,
	path: string,
	{ qs, body, idempotencyKey, itemIndex }: ShoplistRequestOptions = {},
): Promise<T> {
	const headers: IDataObject = {
		Accept: 'application/json, application/problem+json',
		'User-Agent': USER_AGENT,
	};
	if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey;

	for (let attempt = 0; ; attempt++) {
		const response = (await this.helpers.httpRequestWithAuthentication.call(this, 'shoplistApi', {
			method,
			url: `${SHOPLIST_API_URL}${path}`,
			headers,
			...(qs ? { qs } : {}),
			body,
			json: true,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			disableFollowRedirect: true,
		})) as FullResponse;

		if (response.statusCode >= 200 && response.statusCode < 300) {
			return parseBody(response.body) as T;
		}
		if (attempt < MAX_RETRIES && (response.statusCode === 429 || response.statusCode === 503)) {
			const delay = retryDelay(response);
			if (delay !== undefined) {
				await sleep(delay);
				continue;
			}
		}
		throw shoplistApiError(this.getNode(), response, itemIndex);
	}
}
