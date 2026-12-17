// What credits can buy outright: a plan, a developer plan, a data pass.
//
// One path for all of them, so every way of adding credits (SOL, USDC, $THREE,
// Coinbase) is also a way to pay for them. A Coinbase checkout made for a
// purchase adds the credits first and then buys with them (credit-coinbase.js):
// if the purchase cannot go through, the person still has what they paid for.
//
// `key` is a UUID that names one purchase. Every step is keyed on it, so running
// a purchase or its reversal twice changes nothing the second time.

import { sql } from './db.js';
import { debitCredits, refundCredits } from './credits.js';
import { logAudit } from './audit.js';
import { insertNotification } from './notify.js';
import { PLANS } from '../payments/_config.js';
import { grantPlanQuery } from '../payments/_grant.js';
import { devPlanById } from './dev-plans/config.js';
import { getDevSubscription, setDevSubscription } from './dev-plans/subscription.js';
import { createDevPlanCheckout, quoteDevPlanChange } from './dev-plans/billing.js';
import { activatePass, planById as passById } from './premium.js';
import { revokeSubscription } from './x402/api-keys.js';
import { recomputeUserPlan } from './microsoft-marketplace.js';

function fail(status, code, message, extra = {}) {
	return Object.assign(new Error(message), { status, code, expose: true, ...extra });
}

const iso = (d) => new Date(d).toISOString();

// ── Plans (Pro, Team, Enterprise) ────────────────────────────────────────────

async function activePlan(userId) {
	const [row] = await sql`
		select plan, active_until, tx_hash from subscriptions
		where user_id = ${userId} and status = 'active' limit 1
	`;
	return row || null;
}

const plan = {
	async quote(userId, id) {
		const p = Object.hasOwn(PLANS, id) ? PLANS[id] : null;
		if (!p) throw fail(400, 'bad_purchase', `plan must be one of: ${Object.keys(PLANS).join(', ')}`);
		return { label: `${p.label}, ${p.duration_days} days`, amountUsd: p.price_usd };
	},
	async buy({ userId, id, key, amountUsd }) {
		const before = await activePlan(userId);
		await sql`
			insert into plan_payment_intents (user_id, plan, chain_type, amount_usdc, asset, recipient, nonce, expires_at)
			values (${userId}, ${id}, 'credits', ${amountUsd}, 'credits', 'credits', ${key}, now() + interval '1 hour')
			on conflict (nonce) do nothing
		`;
		const [intent] = await sql`select * from plan_payment_intents where nonce = ${key} and user_id = ${userId}`;
		if (intent.status === 'confirmed') return { activeUntil: iso((await activePlan(userId))?.active_until ?? Date.now()), before };
		if (intent.status !== 'pending') throw fail(409, 'purchase_closed', 'This purchase was closed. Start a new one.');

		const giveBack = async (debited) => {
			const [closed] = await sql`update plan_payment_intents set status = 'failed' where id = ${intent.id} and status = 'pending' returning id`;
			if (closed && debited) {
				await refundCredits({ userId, amountUsd, action: 'plan.buy', refType: 'plan_payment_intent', refId: intent.id, idempotencyKey: `plan:${key}:undo` });
			}
		};
		try {
			await debitCredits({ userId, amountUsd, action: 'plan.buy', refType: 'plan_payment_intent', refId: intent.id, idempotencyKey: `plan:${key}`, meta: { plan: id } });
		} catch (err) {
			if (err.code === 'insufficient_credits') await giveBack(false);
			throw err;
		}
		try {
			const [, granted] = await sql.transaction([
				sql`update plan_payment_intents set status = 'confirmed', tx_hash = ${key}, confirmed_at = now() where id = ${intent.id} and status = 'pending' returning id`,
				grantPlanQuery(sql, { intentId: intent.id, userId, plan: id, chainType: 'credits', tokenAddress: null, txHash: key, amountUsd }),
				sql`update users set plan = ${id} where id = ${userId}`,
			]);
			// No row means a second run of the same purchase got there first.
			const until = granted?.[0]?.active_until ?? (await activePlan(userId))?.active_until;
			return { activeUntil: iso(until), before };
		} catch (err) {
			await giveBack(true);
			throw err;
		}
	},
	async undo({ userId, id, key, result }) {
		const now = await activePlan(userId);
		if (!now) return;
		const { before } = result;
		if (now.tx_hash === key && before && before.plan !== id && new Date(before.active_until) > new Date()) {
			await sql`update subscriptions set plan = ${before.plan}, active_until = ${before.active_until}, updated_at = now() where user_id = ${userId} and status = 'active'`;
		} else {
			// Take back the time this purchase added, which may leave earlier or later paid time standing.
			await sql`
				update subscriptions set active_until = active_until - make_interval(days => ${PLANS[id].duration_days}::int), updated_at = now()
				where user_id = ${userId} and status = 'active'
			`;
		}
		await sql`
			update subscriptions set status = 'cancelled', cancelled_at = now(), updated_at = now()
			where user_id = ${userId} and status = 'active' and active_until <= now()
		`;
		await recomputeUserPlan(userId);
	},
};

// ── Developer API plans ──────────────────────────────────────────────────────

const devPlan = {
	async quote(userId, id) {
		const quote = quoteDevPlanChange(await getDevSubscription(userId, { fresh: true }), id, 'credits');
		return { label: `${quote.plan.name} developer plan`, amountUsd: quote.amountUsd };
	},
	async buy({ userId, id, key, req }) {
		const was = await getDevSubscription(userId, { fresh: true });
		const { receipt } = await createDevPlanCheckout({ userId, planId: id, asset: 'credits', checkoutId: key, req });
		return {
			activeUntil: iso(receipt.period_end),
			paidUsd: receipt.amount_usd,
			before: { planId: was.planId, periodStart: iso(was.periodStart), periodEnd: iso(was.periodEnd), renewWith: was.renewWith, paidUsd: was.paidUsd },
		};
	},
	async undo({ userId, id, result }) {
		const now = await getDevSubscription(userId, { fresh: true });
		// A later change replaced this one, so there is nothing of it left to end.
		if (now.planId !== devPlanById(id).id || iso(now.periodEnd) !== result.activeUntil) return;
		const { before } = result;
		await setDevSubscription(userId, { ...before, periodStart: new Date(before.periodStart), periodEnd: new Date(before.periodEnd) });
	},
};

// ── Data passes ──────────────────────────────────────────────────────────────

// Passes belong to a wallet. One bought from an account has none, so it is filed
// under the account, which GET /api/premium/mine lists and manages.
const passHolder = (userId) => `account:${userId}`;

const pass = {
	async quote(userId, id) {
		const p = passById(id);
		return { label: `${p.name} data pass, ${p.days} days`, amountUsd: p.usd };
	},
	async buy({ userId, id, key, amountUsd }) {
		await sql`
			insert into premium_quotes (id, wallet, plan, asset, amount_atomics, usd_price, price_source, user_id, expires_at)
			values (${key}, ${passHolder(userId)}, ${id}, 'credits', ${Math.round(amountUsd * 1e6)}, ${amountUsd}, 'credits', ${userId}, now() + interval '1 hour')
			on conflict (id) do nothing
		`;
		const [quote] = await sql`select * from premium_quotes where id = ${key} and user_id = ${userId}`;
		if (quote.status === 'expired') throw fail(409, 'purchase_closed', 'This purchase was closed. Start a new one.');
		try {
			await debitCredits({ userId, amountUsd, action: 'pass.buy', refType: 'premium_quote', refId: key, idempotencyKey: `pass:${key}`, meta: { plan: id } });
		} catch (err) {
			if (err.code === 'insufficient_credits') await sql`update premium_quotes set status = 'expired' where id = ${key} and status = 'pending'`;
			throw err;
		}
		const { pass: issued, apiKey, renewed } = await activatePass({ quote, txSignature: `credits:${key}`, userId });
		return { activeUntil: iso(issued.expires_at), startedAt: iso(issued.started_at), keyId: issued.api_subscription_id, apiKey, renewed };
	},
	async undo({ key, result }) {
		await sql`update premium_passes set expires_at = started_at where tx_signature = ${`credits:${key}`}`;
		if (new Date(result.startedAt) > new Date()) {
			// It extended a running pass: the key goes back to ending when that one does.
			await sql`update x402_subscriptions set expires_at = ${result.startedAt} where id = ${result.keyId}`;
		} else {
			await revokeSubscription(result.keyId);
		}
	},
};

const KINDS = { plan, dev_plan: devPlan, pass };

function kindOf(kind) {
	if (!Object.hasOwn(KINDS, kind)) throw fail(400, 'bad_purchase', `kind must be one of: ${Object.keys(KINDS).join(', ')}`);
	return KINDS[kind];
}

/** Price a purchase for this account. @returns {{ kind, id, label, amount_usd }} */
export async function quotePurchase(userId, { kind, id }) {
	const { label, amountUsd } = await kindOf(kind).quote(userId, String(id || '').toLowerCase());
	return { kind, id: String(id).toLowerCase(), label, amount_usd: amountUsd };
}

/**
 * Buy with the account's credits.
 * @param {{ userId: string, purchase: { kind, id, label, amount_usd }, key: string, req?: object }} o
 *   `purchase` comes from quotePurchase
 * @returns {Promise<object>} what was granted; keep it, undoPurchase needs it.
 *   `apiKey` is a secret shown once: never store it.
 * @throws 402 insufficient_credits, with available_usd and required_usd
 */
export async function buyWithCredits({ userId, purchase, key, req = null }) {
	const result = await kindOf(purchase.kind).buy({ userId, id: purchase.id, key, amountUsd: purchase.amount_usd, req });
	// A developer plan writes its own audit row, receipt and notice.
	if (purchase.kind !== 'dev_plan') {
		logAudit({ userId, action: `${purchase.kind}_buy`, resourceId: key, meta: { id: purchase.id, amount_usd: purchase.amount_usd }, req });
		insertNotification(userId, 'purchase_active', { label: purchase.label, active_until: result.activeUntil, link: purchase.kind === 'plan' ? '/dashboard/account' : '/dashboard/data-api' });
	}
	return { ...result, paidUsd: result.paidUsd ?? purchase.amount_usd };
}

/** End a purchase whose payment was returned, and give its credits back. */
export async function undoPurchase({ userId, purchase, key, result }) {
	await kindOf(purchase.kind).undo({ userId, id: purchase.id, key, result });
	if (result.paidUsd > 0) {
		await refundCredits({ userId, amountUsd: result.paidUsd, action: `${purchase.kind}.undo`, refType: 'purchase', refId: key, idempotencyKey: `purchase:${key}:undo` });
	}
}
