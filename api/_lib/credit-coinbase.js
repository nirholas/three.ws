// Credit top-ups paid through a Coinbase Business checkout.
//
// Trust model: nothing the browser or a webhook says changes a balance. Both
// only name a top-up; syncTopup() then reads the checkout back from Coinbase and
// acts on that answer alone. Credits and refunds are keyed on Coinbase's own ids
// in the credit ledger, so the page polling, the webhook and a webhook retry can
// all arrive at once and the money still moves exactly once.
//
// A refund made in Coinbase (dashboard or API) takes the same amount of credits
// back, down to a zero balance. Credits already spent cannot be taken back; the
// shortfall is recorded on the ledger row.
//
// A checkout can also be for something: a plan, a developer plan, a data pass
// (purchases.js). The payment still lands as credits first and then buys it, so
// a purchase that cannot go through leaves the buyer with their money as credits.

import { sql } from './db.js';
import { env } from './env.js';
import { creditAccount, reverseCredits } from './credits.js';
import { logAudit } from './audit.js';
import { coinbaseBusinessConfig, createCheckout, getCheckout } from './coinbase-business.js';
import { USDC_CREDIT_RATE } from './pricing/catalog.js';
import { buyWithCredits, quotePurchase, undoPurchase } from './purchases.js';

export const COINBASE_TOPUP_MIN_USD = 1;
export const COINBASE_TOPUP_MAX_USD = 2_000;
const TOPUP_TTL_MS = 60 * 60_000;
const SYNC_BATCH = 5;

function fail(status, code, message) {
	return Object.assign(new Error(message), { status, code, expose: true });
}

const toCents = (v) => Math.round(Number(v) * 100);

/** What the credits page needs to offer this option, or null when it is off. */
export function coinbaseTopupOptions() {
	const config = coinbaseBusinessConfig();
	if (!config) return null;
	return { min_usd: COINBASE_TOPUP_MIN_USD, max_usd: COINBASE_TOPUP_MAX_USD, sandbox: config.sandbox };
}

export function publicTopup(row) {
	return {
		id: row.id,
		amount_usd: Number(row.amount_usd),
		status: row.status,
		// A finished checkout is single-use, so its link is only worth showing
		// while it can still be paid.
		url: row.status === 'pending' ? row.checkout_url : null,
		// The same checkout for a program: an x402 client pays it in USDC on Base.
		x402_url: row.status === 'pending' ? row.x402_url || null : null,
		purchase: row.purchase && {
			...row.purchase,
			status: row.purchase_status,
			active_until: row.purchase_result?.activeUntil ?? null,
			error: row.purchase_result?.error ?? null,
		},
		created_at: row.created_at,
		expires_at: row.expires_at,
	};
}

/** Accepts 25, "25" or "25.50". Returns whole cents as USD, or throws a 400. */
export function parseTopupAmount(value) {
	const text = String(value ?? '').trim();
	if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) throw fail(400, 'bad_amount', 'Enter an amount in dollars, such as 25 or 25.50.');
	const usd = Number(text);
	if (usd < COINBASE_TOPUP_MIN_USD || usd > COINBASE_TOPUP_MAX_USD) {
		throw fail(400, 'bad_amount', `Enter an amount from $${COINBASE_TOPUP_MIN_USD} to $${COINBASE_TOPUP_MAX_USD.toLocaleString('en-US')}.`);
	}
	return usd;
}

/**
 * Open a checkout for an amount of credits, or for something those credits buy.
 * @param {{ userId: string, amount?: unknown, buy?: { kind: string, id: string }|null, req?: object }} o
 */
export async function createTopup({ userId, amount, buy = null, req = null }) {
	const config = coinbaseBusinessConfig();
	if (!config) throw fail(503, 'coinbase_not_configured', 'Coinbase payments are not available right now.');
	const purchase = buy ? await quotePurchase(userId, buy) : null;
	// A prorated upgrade can cost cents. The rest of the minimum stays as credits.
	const amountUsd = purchase ? Math.max(COINBASE_TOPUP_MIN_USD, purchase.amount_usd) : parseTopupAmount(amount);
	const expiresAt = new Date(Date.now() + TOPUP_TTL_MS);
	const [row] = await sql`
		insert into coinbase_topups (user_id, amount_usd, sandbox, expires_at)
		values (${userId}, ${amountUsd.toFixed(2)}, ${config.sandbox}, ${expiresAt.toISOString()})
		returning *
	`;
	if (purchase) {
		await sql`update coinbase_topups set purchase = ${JSON.stringify(purchase)}::jsonb, purchase_status = 'pending' where id = ${row.id}`;
	}
	let checkout;
	try {
		checkout = await createCheckout({
			amountUsd,
			description: purchase ? purchase.label : `three.ws credits: $${amountUsd.toFixed(2)}`,
			reference: row.id,
			successUrl: `${env.APP_ORIGIN}/credits?topup=${row.id}`,
			failUrl: `${env.APP_ORIGIN}/credits?topup=${row.id}`,
			expiresAt,
		});
		if (!checkout.id || !/^https:\/\//.test(checkout.url || '')) throw fail(502, 'coinbase_unavailable', 'Coinbase returned no payment page. Try again in a moment.');
	} catch (err) {
		await sql`update coinbase_topups set status = 'failed', updated_at = now() where id = ${row.id}`;
		throw err;
	}
	const [saved] = await sql`
		update coinbase_topups set checkout_id = ${checkout.id}, checkout_url = ${checkout.url}, x402_url = ${checkout.x402_url ?? null}, updated_at = now()
		where id = ${row.id} returning *
	`;
	logAudit({ userId, action: 'credits_coinbase_checkout', resourceId: row.id, meta: { amount_usd: amountUsd, checkout_id: checkout.id, ...(purchase ? { purchase: `${purchase.kind}:${purchase.id}` } : {}) }, req });
	return publicTopup(saved);
}

async function setStatus(row, status, txHash = null) {
	// Two checks can overlap, and the slower one may carry an older answer. An
	// unpaid status therefore only ever replaces 'pending', never a paid one.
	const paid = status === 'credited' || status === 'refunded';
	const [next] = await sql`
		update coinbase_topups
		set status = ${status}, transaction_hash = coalesce(${txHash}, transaction_hash), updated_at = now()
		where id = ${row.id} and (${paid}::boolean or status = 'pending') returning *
	`;
	return next || getTopup(row.user_id, row.id);
}

async function applyPayment(row, checkout) {
	// Single-use checkouts are paid in full or not at all. A different amount or
	// currency means our record and Coinbase's disagree, which a person must look at.
	if (checkout.currency !== 'USDC' || toCents(checkout.amount) !== toCents(row.amount_usd)) {
		console.error('[credit-coinbase] amount mismatch on checkout', checkout.id, checkout.amount, checkout.currency, 'expected', row.amount_usd);
		throw fail(409, 'amount_mismatch', 'This payment needs a manual check. Contact support and we will credit it.');
	}
	const amount = Number(row.amount_usd);
	await creditAccount({
		userId: row.user_id,
		amountUsd: amount * USDC_CREDIT_RATE,
		kind: 'deposit',
		refType: 'deposit_coinbase',
		refId: row.checkout_id,
		asset: 'USDC',
		assetAmount: BigInt(toCents(amount)) * 10_000n,
		priceUsd: USDC_CREDIT_RATE,
		idempotencyKey: `deposit:coinbase:${row.checkout_id}`,
		meta: { topup_id: row.id, transaction_hash: checkout.transactionHash || null, settlement: checkout.settlement || null },
	});
}

async function applyRefunds(row, checkout) {
	for (const refund of checkout.refunds || []) {
		if (refund.status !== 'COMPLETED' || !(Number(refund.amount) > 0)) continue;
		await reverseCredits({
			userId: row.user_id,
			amountUsd: Number(refund.amount) * USDC_CREDIT_RATE,
			action: 'deposit.coinbase_refund',
			refType: 'deposit_coinbase_refund',
			refId: row.checkout_id,
			idempotencyKey: `refund:coinbase:${refund.id}`,
			meta: { topup_id: row.id, transaction_hash: refund.transactionHash || null },
		});
	}
}

async function setPurchase(row, status, result) {
	const [next] = await sql`
		update coinbase_topups set purchase_status = ${status}, purchase_result = ${JSON.stringify(result)}::jsonb, updated_at = now()
		where id = ${row.id} returning *
	`;
	return next;
}

/** Buy what the checkout was for. The credits that pay for it have just landed. */
async function fulfil(row) {
	if (row.purchase_status !== 'pending') return row;
	try {
		// The key of a data pass is a secret: it is never stored here, and the
		// buyer gets one from the pass page, where they can also rotate it.
		const { apiKey: _secret, ...result } = await buyWithCredits({ userId: row.user_id, purchase: row.purchase, key: row.id });
		return setPurchase(row, 'done', result);
	} catch (err) {
		// An outage leaves the purchase open, so the next check finishes it. A
		// refusal is final: the buyer keeps the credits and is told why.
		if (!(err.status >= 400 && err.status < 500)) throw err;
		console.error('[credit-coinbase] purchase refused for top-up', row.id, err.message);
		return setPurchase(row, 'failed', { error: err.message });
	}
}

async function unwind(row) {
	if (row.purchase_status === 'done') {
		await undoPurchase({ userId: row.user_id, purchase: row.purchase, key: row.id, result: row.purchase_result });
	}
	return setPurchase(row, 'undone', row.purchase_result);
}

// The return page, the webhook and its retries can all ask at the same moment.
// Sharing one run keeps receipts and emails to one each.
const running = new Map();

const UNPAID = { EXPIRED: 'expired', DEACTIVATED: 'expired', FAILED: 'failed' };

/** Bring one top-up in line with what Coinbase says about it. Safe to repeat. */
export function syncTopup(row) {
	let run = running.get(row.id);
	if (!run) {
		run = sync(row).finally(() => running.delete(row.id));
		running.set(row.id, run);
	}
	return run;
}

async function sync(row) {
	if (!row.checkout_id) return row;
	// A sandbox row can outlive a switch to a live key; live Coinbase does not know it.
	if (coinbaseBusinessConfig()?.sandbox !== row.sandbox) return row;
	const checkout = await getCheckout(row.checkout_id);
	if (['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(checkout.status)) {
		await applyPayment(row, checkout);
		const refunded = checkout.status === 'REFUNDED';
		if (row.purchase && ['pending', 'done'].includes(row.purchase_status)) {
			row = refunded ? await unwind(row) : await fulfil(row);
		}
		// A partial refund of a purchase returns part of its price, not credits:
		// the credits were spent on it, and the purchase stands until a full refund.
		if (row.purchase_status !== 'done') await applyRefunds(row, checkout);
		return setStatus(row, checkout.status === 'REFUNDED' ? 'refunded' : 'credited', checkout.transactionHash || null);
	}
	if (UNPAID[checkout.status]) return setStatus(row, UNPAID[checkout.status]);
	return row;
}

export async function getTopup(userId, id) {
	const [row] = await sql`select * from coinbase_topups where id = ${id} and user_id = ${userId} limit 1`;
	return row || null;
}

/**
 * Settle anything the user left open. Covers a closed tab and a missed webhook:
 * opening the credits page is enough to collect a paid top-up.
 */
export async function syncOpenTopups(userId) {
	const rows = await sql`
		select * from coinbase_topups
		where user_id = ${userId} and status = 'pending' and checkout_id is not null
		order by created_at desc limit ${SYNC_BATCH}
	`;
	return Promise.all(
		rows.map((row) =>
			syncTopup(row).catch((err) => {
				console.error('[credit-coinbase] sync failed for top-up', row.id, err?.message);
				return row;
			}),
		),
	);
}

/** Webhook entry point. Returns false when the checkout is not one of our top-ups. */
export async function syncTopupByCheckoutId(checkoutId) {
	const [row] = await sql`select * from coinbase_topups where checkout_id = ${checkoutId} limit 1`;
	if (!row) return false;
	await syncTopup(row);
	return true;
}
