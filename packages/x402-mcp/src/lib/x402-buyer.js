// x402 buyer wiring — pay any x402 endpoint from a local Solana keypair.
//
// Self-custodial: the signer is YOUR key (SOLANA_SECRET_KEY or a per-call
// `secret`), not a custodial wallet. Real `@x402/*` libraries do the
// 402 dance and sign the Solana `exact`-scheme payment — nothing is mocked.
//
// The flow:
//   1. x402Client + registerExactSvmScheme(client, { signer }) registers BOTH
//      wire formats: v2's CAIP-2 `solana:*` wildcard and v1's flat network
//      strings (`solana`, `solana-devnet`, `solana-testnet`), which many
//      sellers still speak.
//   2. wrapFetchWithPayment(fetch, client) → a fetch that, on a 402, signs and
//      retries with the X-PAYMENT header, then exposes the settlement response.
//      @x402/core prefers the v2 `PAYMENT-REQUIRED` header over a v1-shaped
//      body whenever a seller advertises both.

import bs58 from 'bs58';

import { SOLANA_DEFAULT_SECRET } from '../config.js';

const SOLANA_NETWORK = /^solana(:|-|$)/;
const BASE_NETWORK = /^(eip155:8453|base)$/;

// The assets this wallet knows, with their real decimals. An accept is matched
// by network and mint only: the name, decimals and price a seller puts next to
// them are claims, not facts, and never decide what a payment is worth.
const KNOWN_ASSETS = [
	{ token: 'usdc', name: 'USDC', decimals: 6, network: SOLANA_NETWORK, asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
	{ token: 'usdc', name: 'USDC', decimals: 6, network: SOLANA_NETWORK, asset: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU' }, // devnet + testnet
	{ token: 'usdc', name: 'USDC', decimals: 6, network: BASE_NETWORK, asset: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' },
	{ token: 'three', name: 'THREE', decimals: 6, network: SOLANA_NETWORK, asset: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump' },
];

/** The known asset an `accepts[]` entry settles in, or null. */
export function knownAsset(a) {
	const network = String(a?.network || '');
	const asset = String(a?.asset || '');
	// Hex addresses are case-insensitive; base58 mints are not.
	const id = asset.startsWith('0x') ? asset.toLowerCase() : asset;
	return KNOWN_ASSETS.find((k) => k.asset === id && k.network.test(network)) || null;
}

/** True when an `accepts[]` entry settles in $THREE. */
export function isThreeAccept(a) {
	return knownAsset(a)?.token === 'three';
}
/** True when an `accepts[]` entry settles in USDC. */
export function isUsdcAccept(a) {
	return knownAsset(a)?.token === 'usdc';
}

/** Narrow an `accepts[]` to the caller's token ('usdc' | 'three'); empty when it is not offered. */
export function filterAcceptsByToken(accepts, token) {
	return (Array.isArray(accepts) ? accepts : []).filter((a) => knownAsset(a)?.token === token);
}

/**
 * What an `accepts[]` entry really charges, from the atomic amount that gets
 * signed: `maxAmountRequired` in x402 v1, `amount` in v2. Null when the asset is
 * unknown or that amount is not a whole number, i.e. when it cannot be capped.
 * @param {object} a
 * @param {number} [version] The challenge's x402Version.
 * @returns {{ accept: object, token: 'usdc'|'three', atomic: bigint, amount: number, usd: number|null } | null}
 */
export function quoteAccept(a, version) {
	const known = knownAsset(a);
	const raw = version === 1 ? a?.maxAmountRequired : a?.amount;
	if (!known || !['string', 'number'].includes(typeof raw) || !/^\d+$/.test(String(raw))) return null;
	const atomic = BigInt(raw);
	const amount = Number(atomic) / 10 ** known.decimals;
	return { accept: a, token: known.token, atomic, amount, usd: known.token === 'usdc' ? amount : null };
}

const refuse = (code, message, extra) => Object.assign(new Error(message), { code, ...extra });

/** Throw `over_cap` unless `usd` is a number at or under `maxUsd`. */
export function assertUnderUsdCap(usd, maxUsd) {
	if (usd <= maxUsd) return;
	throw refuse('over_cap', `Price $${usd} exceeds the cap $${maxUsd}. Raise max_usd / MAX_PAY_USD to allow it.`, {
		price_usd: usd,
		cap_usd: maxUsd,
	});
}

/**
 * Choose the cheapest Solana `exact` option in the caller's token and hold it to
 * the caller's limits. Throws rather than fall back to another asset.
 * @param {object[]} accepts
 * @param {{ version?: number, token: 'usdc'|'three', limits: { maxUsd: number, maxThree?: number } }} opts
 */
export function choosePayment(accepts, { version, token, limits }) {
	const solana = (Array.isArray(accepts) ? accepts : []).filter((a) => a?.scheme === 'exact' && SOLANA_NETWORK.test(String(a.network || '')));
	if (!solana.length) {
		throw refuse('no_solana_requirement', 'Endpoint has no Solana (solana:*) payment option this wallet can settle.');
	}
	const offered = filterAcceptsByToken(solana, token);
	if (token === 'three' && !offered.length) {
		throw refuse('three_not_offered', 'Endpoint does not advertise a $THREE payment option, retry with token:"usdc".');
	}
	const quotes = offered.map((a) => quoteAccept(a, version)).filter(Boolean);
	if (!quotes.length) {
		throw refuse('price_unknown', `Endpoint has no ${token === 'three' ? '$THREE' : 'USDC'} option with a readable amount, so its price cannot be checked against the cap.`);
	}
	const quote = quotes.reduce((best, q) => (q.atomic < best.atomic ? q : best));

	if (token === 'three') {
		if (limits.maxThree === undefined) {
			throw refuse('token_limit_required', '$THREE has no USD price to check against the cap. Set max_three (or MAX_PAY_THREE) to the most $THREE this call may spend.');
		}
		if (!(quote.amount <= limits.maxThree)) {
			throw refuse('over_cap', `Price ${quote.amount} $THREE exceeds the cap ${limits.maxThree} $THREE. Raise max_three / MAX_PAY_THREE to allow it.`);
		}
	} else {
		assertUnderUsdCap(quote.usd, limits.maxUsd);
	}
	return quote;
}

/** Decode a base58 string OR a JSON byte array into raw secret-key bytes. */
function secretKeyBytes(secret) {
	const s = String(secret || '').trim();
	if (!s) {
		throw Object.assign(new Error('No Solana signer configured. Set SOLANA_SECRET_KEY or pass `secret`.'), {
			code: 'no_signer',
		});
	}
	if (s.startsWith('[')) {
		let arr;
		try {
			arr = JSON.parse(s);
		} catch {
			throw Object.assign(new Error('SOLANA_SECRET_KEY looks like a JSON array but failed to parse.'), {
				code: 'bad_secret',
			});
		}
		return Uint8Array.from(arr);
	}
	try {
		return bs58.decode(s);
	} catch {
		throw Object.assign(new Error('SOLANA_SECRET_KEY must be a base58 string or a JSON byte array.'), {
			code: 'bad_secret',
		});
	}
}

/**
 * Build a Solana signer (from @solana/kit) for the given secret. Returns the
 * kit signer (its `.address` is the base58 pubkey).
 */
export async function getSigner(secretOverride) {
	const { createKeyPairSignerFromBytes } = await import('@solana/kit');
	const bytes = secretKeyBytes(secretOverride || SOLANA_DEFAULT_SECRET);
	return createKeyPairSignerFromBytes(bytes);
}

/**
 * Build a payment-aware fetch bound to a Solana signer. The returned `payingFetch`
 * behaves like global fetch but transparently settles a 402 challenge in `token`.
 *
 * The limits are applied to the 402 that answers the paying request itself: the
 * only requirement the client is given to sign is the one choosePayment checked.
 *
 * @param {string} [secretOverride]
 * @param {object} opts
 * @param {'usdc' | 'three'} opts.token
 * @param {{ maxUsd: number, maxThree?: number }} opts.limits
 * @param {(quote: object) => void} [opts.onQuote] Called just before signing; throw to refuse.
 * @returns {Promise<{ payingFetch: typeof fetch, address: string, payment: { quote: object|null, signed: boolean, refusal: Error|null } }>}
 *   `payment` is filled in as `payingFetch` runs.
 */
export async function buildPayingFetch(secretOverride, { token, limits, onQuote }) {
	const [{ x402Client }, { registerExactSvmScheme }, { wrapFetchWithPayment }] = await Promise.all([
		import('@x402/core/client'),
		import('@x402/svm/exact/client'),
		import('@x402/fetch'),
	]);
	const signer = await getSigner(secretOverride);
	const client = new x402Client();
	registerExactSvmScheme(client, { signer });

	const payment = { quote: null, signed: false, refusal: null };
	// The policy below replaces the client's built-in controls, which allow several
	// stablecoins up to a fixed $1 and never $THREE. It is narrower on assets and
	// uses the caller's own limits.
	client.setSpendControls(false);
	client.registerPolicy((version, accepts) => {
		try {
			const quote = choosePayment(accepts, { version, token, limits });
			onQuote?.(quote);
			payment.quote = quote;
			return [quote.accept];
		} catch (err) {
			payment.refusal = err;
			throw err;
		}
	});
	client.onAfterPaymentCreation(() => {
		payment.signed = true;
	});
	const payingFetch = wrapFetchWithPayment(globalThis.fetch, client);
	return { payingFetch, address: String(signer.address), payment };
}

/** Decode the settlement receipt from a paid response's `x-payment-response` header. */
export async function decodeSettlement(response) {
	const header = response?.headers?.get?.('x-payment-response');
	if (!header) return null;
	try {
		const { decodePaymentResponseHeader } = await import('@x402/fetch');
		return decodePaymentResponseHeader(header);
	} catch {
		try {
			return JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
		} catch {
			return null;
		}
	}
}

/**
 * Fetch an x402 endpoint WITHOUT paying and return its 402 challenge (the
 * `accepts` payment requirements) decoded, or the plain result if it's free.
 * Like @x402/core, the v2 `PAYMENT-REQUIRED` header wins over the body, so the
 * offer read here is the one a payment would settle.
 */
export async function probeChallenge(url, { method = 'GET', body, timeoutMs = 30000 } = {}) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	let res;
	try {
		res = await fetch(url, {
			method,
			headers: {
				accept: 'application/json',
				...(body !== undefined ? { 'content-type': 'application/json' } : {}),
			},
			body: body !== undefined ? JSON.stringify(body) : undefined,
			signal: controller.signal,
		});
	} catch (err) {
		clearTimeout(timer);
		if (err?.name === 'AbortError') throw Object.assign(new Error(`${url} timed out`), { code: 'timeout' });
		throw Object.assign(new Error(`${url} request failed: ${err?.message || err}`), { code: 'network_error' });
	}
	clearTimeout(timer);
	const text = await res.text();
	let parsed;
	try {
		parsed = text ? JSON.parse(text) : null;
	} catch {
		parsed = text;
	}
	if (res.status !== 402) {
		return { paid: false, status: res.status, ok: res.ok, result: parsed };
	}
	let challenge = parsed;
	const header = res.headers.get('payment-required');
	if (header) {
		const { decodePaymentRequiredHeader } = await import('@x402/core/http');
		try {
			challenge = decodePaymentRequiredHeader(header);
		} catch {
			throw Object.assign(new Error(`${url} sent an unreadable PAYMENT-REQUIRED header`), { code: 'bad_challenge' });
		}
	}
	const accepts = Array.isArray(challenge?.accepts) ? challenge.accepts : [];
	return { paid: true, status: 402, version: challenge?.x402Version, accepts, challenge };
}
