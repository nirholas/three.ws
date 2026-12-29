// A small client for the Coinbase Business Checkouts API.
// Reference: https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/overview

import { randomUUID } from 'node:crypto';
import { createToken } from './cdp-auth.js';

const TIMEOUT_MS = 10_000;
const MAX_ERROR_TEXT = 300;

export class CoinbaseError extends Error {
	constructor(message, { status = 502, code = 'coinbase_error', correlationId } = {}) {
		super(message);
		this.name = 'CoinbaseError';
		this.status = status;
		this.code = code;
		this.correlationId = correlationId;
	}
}

/** Signed JSON request to any CDP host. */
async function cdpRequest({ keyId, keySecret, fetchFn = fetch }, method, url, { body, headers } = {}) {
	if (!keyId || !keySecret) {
		throw new CoinbaseError(
			'Coinbase is not connected yet. Set CDP_API_KEY_ID and CDP_API_KEY_SECRET, then restart.',
			{ status: 503, code: 'not_configured' },
		);
	}
	let token;
	try {
		token = createToken({ keyId, keySecret, method, url });
	} catch {
		throw new CoinbaseError(
			'CDP_API_KEY_SECRET is not a usable key. Copy it again: an Ed25519 key or a P-256 PEM key.',
			{ status: 503, code: 'bad_key' },
		);
	}
	let res;
	let text;
	try {
		res = await fetchFn(url, {
			method,
			headers: {
				authorization: `Bearer ${token}`,
				...(body ? { 'content-type': 'application/json' } : {}),
				...headers,
			},
			body: body ? JSON.stringify(body) : undefined,
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
		text = await res.text(); // the timeout covers the body too
	} catch (err) {
		throw new CoinbaseError(`Could not reach Coinbase: ${err.message}`, { code: 'unreachable' });
	}
	let data = null;
	try {
		data = text ? JSON.parse(text) : null;
	} catch {
		// Some auth failures answer in plain text; the status code carries the meaning.
	}
	if (!res.ok) {
		const hint = res.status === 401 ? ' Check the API key and that its scope includes View.' : '';
		throw new CoinbaseError(
			`Coinbase answered ${res.status}: ${(data?.errorMessage || text.trim() || res.statusText).slice(0, MAX_ERROR_TEXT)}.${hint}`,
			{ code: data?.errorType || `http_${res.status}`, correlationId: data?.correlationId },
		);
	}
	if (data === null || typeof data !== 'object') throw new CoinbaseError('Coinbase sent an answer that is not JSON.');
	return data;
}

export function createCheckouts({ keyId, keySecret, live = false, fetchFn = fetch }) {
	const base = `https://business.coinbase.com${live ? '' : '/sandbox'}/api/v1/checkouts`;
	const auth = { keyId, keySecret, fetchFn };
	return {
		live,
		/**
		 * @param {{ amount: string, currency: string, description: string, metadata?: Record<string,string> }} order
		 * @param {string} [idempotencyKey] reuse it to retry without creating a second checkout
		 */
		create: (order, idempotencyKey = randomUUID()) =>
			cdpRequest(auth, 'POST', base, {
				body: order,
				headers: { 'x-idempotency-key': idempotencyKey },
			}),
		get: (id) => cdpRequest(auth, 'GET', `${base}/${encodeURIComponent(id)}`),
		list: () => cdpRequest(auth, 'GET', base),
	};
}
