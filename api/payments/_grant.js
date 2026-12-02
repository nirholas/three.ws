// The subscription grant both plan-checkout rails (Solana and EVM) run inside
// their confirm transaction. One user holds at most one active subscription
// (partial unique index subscriptions_user_active), so a confirmed payment
// either opens it or updates it in place.
//
// Buying the plan you already hold, while it still has time left, adds one
// period to the time left (the /pricing FAQ promises this). Buying a different
// plan, or the same plan after it lapsed, starts a fresh period from now. In the
// ON CONFLICT SET list `subscriptions.*` is the row before the update, whatever
// order the assignments are written in.

import { PLANS } from './_config.js';

/**
 * The upsert that grants `plan` for one billing period. Returns a lazy sql
 * query for sql.transaction([...]), placed after the statement that claims the
 * intent (status -> 'confirmed', confirmed_at = now()). It returns one row with
 * the new active_until, or no row when that claim did not happen in this
 * transaction.
 *
 * The guard matters because the transaction always runs every statement: the
 * loser of two concurrent confirms claims nothing, and without the guard its
 * grant would still run and add a second period for one payment. now() is the
 * transaction's start time, so `confirmed_at = now()` holds only for an intent
 * this same transaction confirmed.
 *
 * @param {Function} sql the tagged-template client from api/_lib/db.js
 * @param {{ intentId: string, userId: string, plan: string, chainType: 'solana'|'evm', chainId?: number|null,
 *   tokenAddress: string|null, txHash: string, amountUsd: number|string }} grant
 */
export function grantPlanQuery(sql, { intentId, userId, plan, chainType, chainId = null, tokenAddress, txHash, amountUsd }) {
	const days = PLANS[plan].duration_days;
	return sql`insert into subscriptions (user_id, plan, chain_type, chain_id, token_address, tx_hash, amount_usd, status, active_until)
		select ${userId}, ${plan}, ${chainType}, ${chainId}::int, ${tokenAddress}, ${txHash}, ${amountUsd}::numeric, 'active', now() + make_interval(days => ${days}::int)
		where exists (select 1 from plan_payment_intents where id = ${intentId} and status = 'confirmed' and confirmed_at = now())
		on conflict (user_id) where status='active' do update set
			plan=excluded.plan, chain_type=excluded.chain_type, chain_id=excluded.chain_id, token_address=excluded.token_address,
			tx_hash=excluded.tx_hash, amount_usd=excluded.amount_usd, updated_at=now(),
			active_until = case
				when subscriptions.plan = excluded.plan and subscriptions.active_until > now()
					then subscriptions.active_until + make_interval(days => ${days}::int)
				else excluded.active_until
			end
		returning active_until`;
}
