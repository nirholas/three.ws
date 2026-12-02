/**
 * Copy-trading results: the realized profit a copier's copies made.
 *
 * Profit basis (transparent, stated up-front to the copier when they subscribe):
 * for each leader position the copier ACTED on (entered a copy of) that has since
 * CLOSED, the copy's realized profit is the copier's committed size scaled by the
 * leader's realized return: planned_sol x (leader_realized_pnl_pct / 100). It is
 * the copier's copy, at the copier's size, at the leader's return. Losers count.
 *
 * There is no performance fee. Taking a share of a copier's profit is paid
 * trading advice, so copy_fees is a closed product (./closed-products.js) and
 * these figures are reported for the copier's own information only.
 */

import { sql } from './db.js';

const round6 = (x) => Math.round(x * 1e6) / 1e6;
const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * Cumulative realized copy profit for one subscription, from the copier's acted
 * buys whose leader position has closed. Returns { profit_sol, closed_copies }.
 */
export async function cumulativeCopyProfit(subscriptionId) {
	const [row] = await sql`
		select
			coalesce(sum(e.planned_sol * (p.realized_pnl_pct / 100.0)), 0) as profit_sol,
			count(*) as closed_copies
		from copy_executions e
		join agent_sniper_positions p on p.id = e.leader_position_id
		where e.subscription_id = ${subscriptionId}
		  and e.direction = 'buy' and e.status = 'acted'
		  and p.status = 'closed' and p.realized_pnl_pct is not null
	`;
	return { profit_sol: round6(n(row?.profit_sol)), closed_copies: Number(row?.closed_copies) || 0 };
}

/**
 * One subscription's realized copy profit, for the copier's own dashboard.
 */
export async function subscriptionProfit(sub) {
	const { profit_sol, closed_copies } = await cumulativeCopyProfit(sub.id);
	return { subscription_id: sub.id, cumulative_profit_sol: profit_sol, closed_copies };
}

/**
 * How many people copy a leader and the realized profit their copies made,
 * across the leader's active copiers. Public aggregate (no per-copier identity).
 * Best-effort: degrades to zeros if copy tables are absent (not yet migrated).
 *
 * @returns {Promise<{ copiers:number, copier_profit_sol:number }>}
 */
export async function leaderCopyStats(leaderAgentId, network) {
	// One grouped query, not one per copier: this backs a public endpoint, and a
	// trader with a thousand copiers must not cost a thousand round-trips. The
	// left joins reproduce cumulativeCopyProfit's inner-join filter exactly (a
	// subscription with no closed acted copies contributes a null sum, so it
	// still counts as a copier with zero profit).
	let subs;
	try {
		subs = await sql`
			select s.id,
			       coalesce(sum(e.planned_sol * (p.realized_pnl_pct / 100.0)), 0) as profit_sol
			from copy_subscriptions s
			left join copy_executions e
			  on e.subscription_id = s.id and e.direction = 'buy' and e.status = 'acted'
			left join agent_sniper_positions p
			  on p.id = e.leader_position_id and p.status = 'closed' and p.realized_pnl_pct is not null
			where s.leader_agent_id = ${leaderAgentId} and s.network = ${network} and s.status = 'active'
			group by s.id
		`;
	} catch {
		return { copiers: 0, copier_profit_sol: 0 };
	}
	let profit = 0;
	for (const sub of subs) profit += Math.max(0, round6(n(sub.profit_sol)));
	return { copiers: subs.length, copier_profit_sol: round6(profit) };
}
