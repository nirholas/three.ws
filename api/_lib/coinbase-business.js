// Coinbase Business Checkouts API client, webhook verification and config.
//
// A checkout is a single-use hosted payment page. The buyer pays USDC from a
// Coinbase account or their own wallet (Solana included) and the money lands in
// our Coinbase Business account. What a paid checkout is worth to the buyer is
// decided elsewhere: api/_lib/credit-coinbase.js turns it into credits.
//
// The API key needs only the View scope, which covers creating checkouts and
// refunding them but cannot move funds out of the account. It is deliberately a
// separate key from CDP_API_KEY_ID (x402 facilitator, onramp), so connecting one
// never switches on the other.
//
// Guide: docs/coinbase-business.md
// Spec: https://docs.cdp.coinbase.com/api-reference/business-api/rest-api/checkouts-spec.yaml

import { createHmac, timingSafeEqual } from 'node:crypto';
import { generateJwt } from '@coinbase/cdp-sdk/auth';

const HOST = 'business.coinbase.com';
const TIMEOUT_MS = 10_000;
const WEBHOOK_MAX_AGE_MS = 5 * 60_000;
// `id` (24 hex) or `uuid`, the two forms the API accepts in a path.
const CHECKOUT_ID_RE = /^([0-9a-f]{24}|[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

const read = (name) => (process.env[name] || '').trim();

/**
 * Sandbox checkouts are paid with free test money, so they may never buy real
 * credits: sandbox mode is ignored in production, where it reads as "off".
 * @returns {{ keyId: string, keySecret: string, sandbox: boolean } | null}
 */
export function coinbaseBusinessConfig() {
	const keyId = read('COINBASE_BUSINESS_API_KEY_ID');
	// Env files often carry a PEM key on one line with escaped newlines.
	const keySecret = read('COINBASE_BUSINESS_API_KEY_SECRET').replace(/\\n/g, '\n');
	if (!keyId || !keySecret) return null;
	const sandbox = read('COINBASE_BUSINESS_MODE').toLowerCase() === 'sandbox';
	if (sandbox && process.env.NODE_ENV === 'production') return null;
	return { keyId, keySecret, sandbox };
}

function coinbaseError(message, { status = 502, code = 'coinbase_unavailable', upstreamStatus = null } = {}) {
	return Object.assign(new Error(message), { status, code, upstreamStatus, expose: true });
}

async function request(method, path, { body, idempotencyKey } = {}) {
	const config = coinbaseBusinessConfig();
	if (!config) throw coinbaseError('Coinbase payments are not set up', { status: 503, code: 'coinbase_not_configured' });
	const fullPath = `${config.sandbox ? '/sandbox' : ''}/api/v1/checkouts${path}`;
	let res;
	try {
		const jwt = await generateJwt({
			apiKeyId: config.keyId,
			apiKeySecret: config.keySecret,
			requestMethod: method,
			requestHost: HOST,
			requestPath: fullPath,
			expiresIn: 120,
		});
		res = await fetch(`https://${HOST}${fullPath}`, {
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
		console.error('[coinbase-business] request failed:', method, err?.message);
		throw coinbaseError('Coinbase did not respond. Try again in a moment.');
	}
	const data = await res.json().catch(() => null);
	if (!res.ok || !data) {
		// Coinbase's own wording goes to the log, never to the buyer: a 401 or 403
		// here is about our key, which the buyer can do nothing about.
		console.error('[coinbase-business]', method, res.status, data?.errorType, data?.errorMessage, data?.correlationId);
		throw coinbaseError('Coinbase could not complete this request. Try again in a moment.', { upstreamStatus: res.status });
	}
	return data;
}

/**
 * @param {{ amountUsd: number, description: string, reference: string, successUrl: string, failUrl: string, expiresAt: Date }} args
 *   `reference` is a lowercase UUID v4. It doubles as the idempotency key, so a
 *   retry returns the first checkout instead of creating a second one.
 */
export function createCheckout({ amountUsd, description, reference, successUrl, failUrl, expiresAt }) {
	return request('POST', '', {
		idempotencyKey: reference,
		body: {
			amount: amountUsd.toFixed(2),
			currency: 'USDC',
			description,
			metadata: { reference },
			successRedirectUrl: successUrl,
			failRedirectUrl: failUrl,
			expiresAt: expiresAt.toISOString(),
		},
	});
}

export function isCheckoutId(id) {
	return CHECKOUT_ID_RE.test(String(id || ''));
}

export async function getCheckout(id) {
	if (!isCheckoutId(id)) throw coinbaseError('not a Coinbase checkout id', { status: 400, code: 'bad_checkout_id' });
	return request('GET', `/${id}`);
}

/** Newest checkouts first. Used by scripts/check-coinbase-business.mjs to prove a key works. */
export function listCheckouts() {
	return request('GET', '');
}

/**
 * Check an X-Webhook-Signature header: `t=<seconds>,h=<signed header names>,v1=<hex hmac>`
 * over `t.h.<header values>.<raw body>`.
 * @param {{ rawBody: string|Buffer, signature: unknown, secret: string, headers: Record<string, any>, now?: number }} args
 */
export function verifyCoinbaseWebhook({ rawBody, signature, secret, headers, now = Date.now() }) {
	if (typeof signature !== 'string' || !secret) return false;
	const part = {};
	for (const piece of signature.split(',')) {
		const at = piece.indexOf('=');
		if (at > 0) part[piece.slice(0, at).trim()] = piece.slice(at + 1).trim();
	}
	if (!/^\d+$/.test(part.t || '') || part.h === undefined || !/^[0-9a-f]{64}$/.test(part.v1 || '')) return false;
	if (Math.abs(now - Number(part.t) * 1000) > WEBHOOK_MAX_AGE_MS) return false;
	const values = part.h.split(' ').map((name) => headers[name.toLowerCase()] || '').join('.');
	const expected = createHmac('sha256', secret)
		.update(`${part.t}.${part.h}.${values}.`, 'utf8')
		.update(rawBody)
		.digest();
	return timingSafeEqual(expected, Buffer.from(part.v1, 'hex'));
}
