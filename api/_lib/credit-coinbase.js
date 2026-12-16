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

import { sql } from './db.js';
import { env } from './env.js';
import { creditAccount, reverseCredits } from './credits.js';
import { logAudit } from './audit.js';
import { coinbaseBusinessConfig, createCheckout, getCheckout } from './coinbase-business.js';
import { USDC_CREDIT_RATE } from './pricing/catalog.js';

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

export async function createTopup({ userId, amount, req = null }) {
	const config = coinbaseBusinessConfig();
	if (!config) throw fail(503, 'coinbase_not_configured', 'Coinbase payments are not available right now.');
	const amountUsd = parseTopupAmount(amount);
	const expiresAt = new Date(Date.now() + TOPUP_TTL_MS);
	const [row] = await sql`
		insert into coinbase_topups (user_id, amount_usd, sandbox, expires_at)
		values (${userId}, ${amountUsd.toFixed(2)}, ${config.sandbox}, ${expiresAt.toISOString()})
		returning *
	`;
	let checkout;
	try {
		checkout = await createCheckout({
			amountUsd,
			description: `three.ws credits: $${amountUsd.toFixed(2)}`,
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
		update coinbase_topups set checkout_id = ${checkout.id}, checkout_url = ${checkout.url}, updated_at = now()
		where id = ${row.id} returning *
	`;
	logAudit({ userId, action: 'credits_coinbase_checkout', resourceId: row.id, meta: { amount_usd: amountUsd, checkout_id: checkout.id }, req });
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

const UNPAID = { EXPIRED: 'expired', DEACTIVATED: 'expired', FAILED: 'failed' };

/** Bring one top-up in line with what Coinbase says about it. Safe to repeat. */
export async function syncTopup(row) {
	if (!row.checkout_id) return row;
	// A sandbox row can outlive a switch to a live key; live Coinbase does not know it.
	if (coinbaseBusinessConfig()?.sandbox !== row.sandbox) return row;
	const checkout = await getCheckout(row.checkout_id);
	if (['COMPLETED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(checkout.status)) {
		await applyPayment(row, checkout);
		await applyRefunds(row, checkout);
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
