// Shared payment core for pay_and_call and every named tool in
// named-services.js: probe, enforce the spend cap, require confirm, settle,
// and record the spend in the local ledger. One implementation so a named
// tool (e.g. weather_go_no_go) and the generic pay_and_call behave identically
// for the same URL.

import { assertUnderUsdCap, buildPayingFetch, choosePayment, decodeSettlement, filterAcceptsByToken, probeChallenge, quoteAccept } from './x402-buyer.js';
import { recordSpend } from './ledger.js';
import { MAX_PAY_THREE, MAX_PAY_USD, MAX_TOTAL_USD, REQUIRE_CONFIRM, SOLANA_DEFAULT_SECRET, THREE_WS_BASE, HTTP_TIMEOUT_MS } from '../config.js';

// Atomic USDC this process has signed for, held against MAX_TOTAL_USD.
let committedUsdc = 0n;

function assertUnderTotal(quote) {
	if (MAX_TOTAL_USD === undefined || quote.token !== 'usdc') return;
	if (Number(committedUsdc + quote.atomic) / 1_000_000 > MAX_TOTAL_USD) {
		throw Object.assign(
			new Error(`Price $${quote.usd} would take this server past its total of $${MAX_TOTAL_USD} (MAX_TOTAL_USD), $${Number(committedUsdc) / 1_000_000} already spent.`),
			{ code: 'over_total_cap' },
		);
	}
}

function notPaywalled(url, status, result) {
	return {
		ok: true,
		paid: false,
		url,
		note: 'Endpoint is not paywalled, called directly, no payment needed.',
		status,
		result,
	};
}

/**
 * Pay a single x402 URL and return its result, exactly as pay_and_call does.
 * @param {string} url
 * @param {object} args
 * @param {'GET'|'POST'} [args.method]
 * @param {object} [args.body]
 * @param {string} [args.session_token]
 * @param {'usdc'|'three'} [args.token]
 * @param {number} [args.max_usd]
 * @param {number} [args.max_three] Most whole $THREE to spend when token is 'three'.
 * @param {string} [args.secret]
 * @param {boolean} [args.confirm]
 * @param {string} [args.idempotency_key]
 * @param {string} [args.toolName] Named-tool name, for the ledger only.
 */
export async function payUrl(url, args = {}) {
	const method = args.method === 'POST' ? 'POST' : 'GET';
	const ceiling = Math.min(MAX_PAY_USD, args.max_usd ?? Infinity);

	// ── Session-governed mode ───────────────────────────────────────────────
	const sessionToken = args.session_token || process.env.PAYMENT_SESSION_TOKEN || '';
	if (sessionToken) {
		// The platform wallet signs, but the per-call cap is still ours to enforce:
		// probe the 402 and refuse before /api/pay/execute when the price is over
		// the cap or cannot be read. Sessions settle in USDC only, and the platform
		// picks the lane (Solana or Base), so the dearest one has to fit. It also
		// requests its own quote, which only the session's own policy can bound.
		const probe = await probeChallenge(url, { method, body: args.body });
		if (!probe.paid) return notPaywalled(url, probe.status, probe.result);
		const quotes = filterAcceptsByToken(probe.accepts, 'usdc').map((a) => quoteAccept(a, probe.version));
		if (!quotes.length || quotes.includes(null)) {
			throw Object.assign(new Error('Endpoint does not state a readable USDC amount, so its price cannot be checked against the cap.'), {
				code: 'price_unknown',
			});
		}
		const priceUsd = Math.max(...quotes.map((q) => q.usd));
		assertUnderUsdCap(priceUsd, ceiling);

		if (REQUIRE_CONFIRM && args.confirm !== true) {
			return {
				ok: false,
				error: 'confirm_required',
				message: `This will spend $${priceUsd} USDC (session-governed, checked against the cap of $${ceiling}) on ${url}. Re-issue with confirm:true to proceed (or set REQUIRE_CONFIRM=0).`,
				mode: 'session',
				url,
			};
		}

		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
		let res, text;
		try {
			res = await fetch(`${THREE_WS_BASE}/api/pay/execute`, {
				method: 'POST',
				signal: controller.signal,
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({
					session_token: sessionToken,
					url,
					method,
					body: args.body ?? undefined,
					idempotency_key: args.idempotency_key ?? undefined,
				}),
			});
			text = await res.text();
		} catch (err) {
			throw Object.assign(new Error(`Session payment failed: ${err?.message}`), { code: 'session_execute_failed' });
		} finally {
			clearTimeout(timer);
		}

		let result;
		try {
			result = text ? JSON.parse(text) : null;
		} catch {
			result = text;
		}

		if (!res.ok) {
			throw Object.assign(new Error(result?.message || result?.error || `Session execute returned HTTP ${res.status}`), {
				code: result?.code || 'session_execute_failed',
				status: res.status,
				body: result,
			});
		}

		await recordSpend({
			tool: args.toolName,
			url,
			amountUsd: typeof result?.price_usd === 'number' ? result.price_usd : null,
			token: args.token === 'three' ? 'three' : 'usdc',
			network: result?.network ?? 'solana',
			settlement: result?.settlement ?? null,
		});

		return { ...result, mode: 'session' };
	}

	// ── Self-custodial mode ─────────────────────────────────────────────────
	const secret = args.secret || SOLANA_DEFAULT_SECRET;
	if (!secret) {
		throw Object.assign(
			new Error('No signer configured. Set SOLANA_SECRET_KEY / pass `secret`, or provide a `session_token` for session-governed payments.'),
			{ code: 'no_signer' },
		);
	}

	// Probe first so we never pay blind and can enforce the cap pre-payment.
	const probe = await probeChallenge(url, { method, body: args.body });
	if (!probe.paid) return notPaywalled(url, probe.status, probe.result);

	const token = args.token === 'three' ? 'three' : 'usdc';
	const maxThree = Math.min(MAX_PAY_THREE ?? Infinity, args.max_three ?? Infinity);
	const limits = { maxUsd: ceiling, maxThree: maxThree === Infinity ? undefined : maxThree };
	const quote = choosePayment(probe.accepts, { version: probe.version, token, limits });
	assertUnderTotal(quote);
	if (REQUIRE_CONFIRM && args.confirm !== true) {
		const [price, cap] = token === 'three' ? [`${quote.amount} $THREE`, `${limits.maxThree} $THREE`] : [`$${quote.usd} USDC`, `$${ceiling}`];
		return {
			ok: false,
			error: 'confirm_required',
			message: `This will spend ${price} on ${url}, or at most the cap of ${cap} if the price changes. Re-issue with confirm:true to proceed (or set REQUIRE_CONFIRM=0).`,
			mode: 'self_custodial',
			token,
			price_usd: quote.usd,
			...(token === 'three' ? { three_amount: String(quote.atomic) } : {}),
			url,
		};
	}

	// The endpoint may quote this request differently from the probe, so the same
	// limits are applied again to the quote that gets signed. Its amount counts
	// towards the total from here, so parallel calls cannot overshoot it.
	let committed = 0n;
	const { payingFetch, address, payment } = await buildPayingFetch(secret, {
		token,
		limits,
		onQuote(signing) {
			assertUnderTotal(signing);
			if (signing.token === 'usdc') committed = signing.atomic;
			committedUsdc += committed;
		},
	});
	const init = {
		method,
		headers: { accept: 'application/json', ...(args.body !== undefined ? { 'content-type': 'application/json' } : {}) },
		body: args.body !== undefined ? JSON.stringify(args.body) : undefined,
	};
	let res;
	try {
		res = await payingFetch(url, init);
	} catch (err) {
		if (!payment.signed) committedUsdc -= committed;
		throw payment.refusal ?? err;
	}
	const text = await res.text();
	let result;
	try {
		result = text ? JSON.parse(text) : null;
	} catch {
		result = text;
	}
	if (!res.ok) {
		throw Object.assign(new Error(`Paid call to ${url} returned HTTP ${res.status}`), {
			code: 'call_failed',
			status: res.status,
			body: result,
		});
	}
	if (!payment.signed) return notPaywalled(url, res.status, result);
	const { usd: priceUsd, atomic, accept } = payment.quote;
	const settlement = await decodeSettlement(res);

	await recordSpend({
		tool: args.toolName,
		url,
		amountUsd: priceUsd,
		token,
		network: accept.network,
		settlement,
	});

	return {
		ok: true,
		paid: true,
		mode: 'self_custodial',
		url,
		payer: address,
		token,
		price_usd: priceUsd,
		...(token === 'three' ? { three_amount: String(atomic) } : {}),
		settlement,
		result,
	};
}
