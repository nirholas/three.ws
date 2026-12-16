// Verifies that a webhook really came from Coinbase.
// Scheme: https://docs.cdp.coinbase.com/coinbase-business/checkout-apis/webhooks

import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_AGE_MS = 5 * 60_000;

/**
 * @param {{ payload: string, signature?: string, secret: string, headers: Record<string, any>, now?: number }} opts
 */
export function verifyWebhook({ payload, signature, secret, headers, now = Date.now() }) {
	if (!signature || !secret) return false;
	const part = Object.fromEntries(
		signature.split(',').map((piece) => {
			const at = piece.indexOf('=');
			return [piece.slice(0, at).trim(), piece.slice(at + 1)];
		}),
	);
	if (!part.t || part.h === undefined || !/^[0-9a-f]{64}$/.test(part.v1 || '')) return false;
	const age = now - Number(part.t) * 1000;
	if (!Number.isFinite(age) || Math.abs(age) > MAX_AGE_MS) return false;
	const values = part.h
		.split(' ')
		.map((name) => headers[name.toLowerCase()] || '')
		.join('.');
	const expected = createHmac('sha256', secret)
		.update(`${part.t}.${part.h}.${values}.${payload}`, 'utf8')
		.digest();
	return timingSafeEqual(expected, Buffer.from(part.v1, 'hex'));
}
