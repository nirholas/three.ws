// Signed requests to the Coinbase Developer Platform v2 REST API
// (https://api.cdp.coinbase.com/platform/v2/...), for the operations the
// installed @coinbase/cdp-sdk (1.65) carries only in its generated OpenAPI
// client: Disbursements (api/_lib/embed-payouts.js), Mandates and Payment
// Sessions (api/_lib/coinbase-mandates.js).
//
// Auth is the CDP API key's short-lived JWT from @coinbase/cdp-sdk/auth, the
// same helper api/_lib/coinbase-business.js uses, bound to one method, host and
// path. Requests go through the global fetch, so a test stubs exactly one
// boundary. Coinbase's own error wording goes to the log only: a 401 or 403 is
// about our key, which the person on the other end can do nothing about.

import { generateJwt } from '@coinbase/cdp-sdk/auth';

const DEFAULT_HOST = 'api.cdp.coinbase.com';
const BASE_PATH = '/platform';
const TIMEOUT_MS = 15_000;

const read = (name) => (process.env[name] || '').trim();

/**
 * The CDP API key the v2 platform calls sign with, or null when it is not set.
 * Env files often carry the PEM secret on one line with escaped newlines.
 * @returns {{ keyId: string, keySecret: string, host: string } | null}
 */
export function cdpV2Credentials() {
	const keyId = read('CDP_API_KEY_ID');
	const keySecret = read('CDP_API_KEY_SECRET').replace(/\\n/g, '\n');
	if (!keyId || !keySecret) return null;
	return { keyId, keySecret, host: read('CDP_API_HOST') || DEFAULT_HOST };
}

/** An error a route can answer with: `status`, `code`, and Coinbase's HTTP status. */
export class CdpV2Error extends Error {
	constructor(message, { status = 502, code = 'coinbase_unavailable', upstreamStatus = null, errorType = null } = {}) {
		super(message);
		this.name = 'CdpV2Error';
		this.status = status;
		this.code = code;
		this.upstreamStatus = upstreamStatus;
		this.errorType = errorType;
		this.expose = true;
	}
}

/**
 * One signed v2 call. `path` starts at `/v2/`.
 * @param {'GET'|'POST'|'PUT'|'DELETE'} method
 * @param {string} path
 * @param {{ body?: object, query?: Record<string, string|number|undefined>, idempotencyKey?: string, credentials?: ReturnType<typeof cdpV2Credentials> }} [opts]
 */
export async function cdpV2Request(method, path, { body, query, idempotencyKey, credentials = cdpV2Credentials() } = {}) {
	if (!credentials) throw new CdpV2Error('Coinbase is not set up', { status: 503, code: 'coinbase_not_configured' });
	if (!path.startsWith('/v2/')) throw new Error(`cdpV2Request: path must start with /v2/, got ${path}`);
	const requestPath = `${BASE_PATH}${path}`;
	const qs = query
		? new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)])).toString()
		: '';
	let res;
	try {
		const jwt = await generateJwt({
			apiKeyId: credentials.keyId,
			apiKeySecret: credentials.keySecret,
			requestMethod: method,
			requestHost: credentials.host,
			requestPath,
			expiresIn: 120,
		});
		res = await fetch(`https://${credentials.host}${requestPath}${qs ? `?${qs}` : ''}`, {
			method,
			headers: {
				authorization: `Bearer ${jwt}`,
				accept: 'application/json',
				...(body ? { 'content-type': 'application/json' } : {}),
				...(idempotencyKey ? { 'x-idempotency-key': idempotencyKey } : {}),
			},
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
	} catch (err) {
		console.error('[cdp-v2] request failed:', method, path, err?.message);
		throw new CdpV2Error('Coinbase did not respond. Try again in a moment.');
	}
	const data = await res.json().catch(() => null);
	if (!res.ok) {
		console.error('[cdp-v2]', method, path, res.status, data?.errorType, data?.errorMessage, data?.correlationId);
		const code = res.status === 404 ? 'coinbase_not_found' : res.status === 403 ? 'coinbase_forbidden' : 'coinbase_rejected';
		throw new CdpV2Error('Coinbase could not complete this request.', {
			status: res.status >= 500 ? 502 : res.status === 404 ? 404 : 502,
			code,
			upstreamStatus: res.status,
			errorType: data?.errorType || null,
		});
	}
	return data;
}
