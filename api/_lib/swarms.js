// Agent Trading Swarms: wind-down of existing pooled treasuries.
//
// Swarms are a closed product (./closed-products.js, key 'swarms'). A swarm
// pooled several people's money in one platform-held treasury and traded it,
// which is a pooled investment the platform runs. Nothing here can create a
// swarm, add a member, take a contribution or open a treasury position any more;
// the consensus buy loop that used to live in workers/agent-sniper/swarm.js is
// gone. What remains is how money gets OUT of the swarms that already exist:
//
//   exitSwarm    a member redeems their share of current treasury value
//   killSwarm    the creator (or members over the kill threshold) liquidates
//   pauseSwarm   the creator pauses; there is no resume
//   settleSwarm  realized profit on closing treasury positions is paid out
//                pro-rata to members (run by the sniper worker's settle loop)
//
// Each treasury still carries its agent_sniper_strategies row, so the sniper
// position sweep keeps managing and exiting the positions it already holds.
// Every lamport moves on-chain and is reconciled to the treasury's live balance;
// there are no internal virtual balances. Distributions and exits are real
// transfers, spend-guarded and audited in agent_custody_events (category
// 'swarm_payout') plus the purpose-built swarm_payouts ledger.

import { sql } from './db.js';
import { ensureAgentWallet, getOrCreateAgentSolanaWallet, recoverSolanaAgentKeypair } from './agent-wallet.js';
import { transferNativeSol } from './solana-transfer.js';
import { solanaConnection } from './solana/connection.js';
import { readBalanceOrNull, rpcUnavailableError } from './solana/read-guards.js';
import { recordCustodyEvent } from './agent-trade-guards.js';

const LAMPORTS_PER_SOL = 1_000_000_000;

// Keep a small SOL buffer in the treasury for transaction fees so distributions
// and exits can never strand the wallet below the cost of its own next trade/payout.
export const GAS_RESERVE_LAMPORTS = 15_000_000n; // 0.015 SOL

// Floor weight a member with no track record carried in the (now retired)
// consensus vote. Still used to show each member's historical vote share.
const MIN_VOTE_WEIGHT = 5;

const BPS = 10000;

// ── policy ───────────────────────────────────────────────────────────────────

const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Validate + normalize a swarm policy. Throws SwarmError on an out-of-range value
 * so a malformed policy never reaches the treasury strategy.
 */
export function normalizeSwarmPolicy(input = {}) {
	const p = input && typeof input === 'object' ? input : {};

	const minConsensus = clamp(num(p.min_consensus) ?? 0.6, 0.05, 1);
	const maxPerTrade = BigInt(Math.max(1_000_000, Math.round(num(p.max_per_trade_lamports) ?? 50_000_000)));
	const dailyBudget = BigInt(Math.max(Number(maxPerTrade), Math.round(num(p.daily_budget_lamports) ?? 500_000_000)));
	const creatorFeeBps = Math.round(clamp(num(p.creator_fee_bps) ?? 0, 0, 2000)); // ≤ 20%
	const maxMemberShareBps = Math.round(clamp(num(p.max_member_share_bps) ?? 5000, 1000, 10000)); // 10%..100%
	const stopLoss = clamp(num(p.stop_loss_pct) ?? 35, 1, 95);
	const takeProfit = num(p.take_profit_pct) != null ? clamp(num(p.take_profit_pct), 5, 100000) : 80;
	const trailing = num(p.trailing_stop_pct) != null ? clamp(num(p.trailing_stop_pct), 1, 95) : 25;
	const maxHold = Math.round(clamp(num(p.max_hold_seconds) ?? 3600, 60, 86400));
	const slippageBps = Math.round(clamp(num(p.slippage_bps) ?? 500, 50, 5000));
	const firewallLevel = ['block', 'warn', 'off'].includes(p.firewall_level) ? p.firewall_level : 'block';
	const requireSmartMoney = p.require_smart_money === true;
	const minSmartMoney = clamp(num(p.min_smart_money_score) ?? 0, 0, 100);
	const joinOpen = p.join_open !== false; // default open
	const killThresholdBps = Math.round(clamp(num(p.kill_threshold_bps) ?? 3000, 0, 10000)); // members holding ≥30% can kill
	const exitPolicy = p.exit_policy === 'wait_to_close' ? 'wait_to_close' : 'settle_at_mark';

	return {
		min_consensus: minConsensus,
		max_per_trade_lamports: maxPerTrade.toString(),
		daily_budget_lamports: dailyBudget.toString(),
		creator_fee_bps: creatorFeeBps,
		max_member_share_bps: maxMemberShareBps,
		require_smart_money: requireSmartMoney,
		min_smart_money_score: minSmartMoney,
		stop_loss_pct: stopLoss,
		take_profit_pct: takeProfit,
		trailing_stop_pct: trailing,
		max_hold_seconds: maxHold,
		slippage_bps: slippageBps,
		firewall_level: firewallLevel,
		join_open: joinOpen,
		kill_threshold_bps: killThresholdBps,
		exit_policy: exitPolicy,
	};
}

export class SwarmError extends Error {
	constructor(status, code, message) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

// ── on-chain treasury balance ─────────────────────────────────────────────────

/** Live treasury SOL balance in lamports (bigint). The single source of truth. */
export async function treasuryBalanceLamports(address, network = 'mainnet') {
	const { PublicKey } = await import('@solana/web3.js');
	const conn = solanaConnection({ network, commitment: 'confirmed' });
	// "Balance unknown" is the honest answer to an outage, and a caller must
	// never read it as zero, so this raises a typed retryable error instead of
	// letting a raw transport failure escape as a 500.
	const lamports = await readBalanceOrNull(conn, new PublicKey(address), 'confirmed');
	if (lamports == null) throw rpcUnavailableError(null, `treasury balance for ${address} is unreadable right now`);
	return BigInt(lamports);
}

// ── ownership + loading ────────────────────────────────────────────────────────

/** Assert the user owns the agent; returns the agent row. */
async function requireOwnedAgent(userId, agentId) {
	const [agent] = await sql`
		select id, user_id, name, meta from agent_identities
		where id = ${agentId} and deleted_at is null limit 1
	`;
	if (!agent) throw new SwarmError(404, 'agent_not_found', 'agent not found');
	if (agent.user_id !== userId) throw new SwarmError(403, 'forbidden', 'not your agent');
	return agent;
}

export async function getSwarm(swarmId) {
	const [row] = await sql`select * from swarms where id = ${swarmId} limit 1`;
	return row || null;
}

async function getSwarmTreasuryAddress(swarm) {
	const wallet = await getOrCreateAgentSolanaWallet(swarm.treasury_agent_id);
	return wallet.address;
}

// ── shares ─────────────────────────────────────────────────────────────────────

/**
 * Recompute every active member's share_bps from net contributions. Caps each
 * member at the policy's max_member_share_bps and redistributes the overflow
 * proportionally across the others, so no member can capture the treasury.
 */
export async function recomputeShares(swarmId) {
	const swarm = await getSwarm(swarmId);
	if (!swarm) return [];
	const pol = normalizeSwarmPolicy(swarm.policy);
	const members = await sql`
		select id, agent_id, contribution_lamports, withdrawn_lamports
		from swarm_members where swarm_id = ${swarmId} and status = 'active'
	`;
	const nets = members.map((m) => {
		const net = BigInt(m.contribution_lamports) - BigInt(m.withdrawn_lamports);
		return { id: m.id, net: net > 0n ? Number(net) : 0 };
	});
	const total = nets.reduce((a, b) => a + b.net, 0);
	let bps = {};
	if (total <= 0) {
		for (const m of nets) bps[m.id] = 0;
	} else {
		// Initial proportional split.
		for (const m of nets) bps[m.id] = Math.round((m.net / total) * BPS);
		// Enforce the cap with proportional redistribution of overflow.
		const cap = pol.max_member_share_bps;
		const capped = new Set();
		for (let iter = 0; iter < 8; iter++) {
			const over = nets.filter((m) => !capped.has(m.id) && bps[m.id] > cap);
			if (!over.length) break;
			let overflow = 0;
			for (const m of over) { overflow += bps[m.id] - cap; bps[m.id] = cap; capped.add(m.id); }
			const free = nets.filter((m) => !capped.has(m.id));
			const freeTotal = free.reduce((a, b) => a + bps[b.id], 0);
			if (freeTotal <= 0) break;
			for (const m of free) bps[m.id] += Math.round((bps[m.id] / freeTotal) * overflow);
		}
	}
	// Persist.
	for (const m of nets) {
		await sql`update swarm_members set share_bps = ${bps[m.id] || 0}, updated_at = now() where id = ${m.id}`;
	}
	return members.map((m) => ({ member_id: m.id, agent_id: m.agent_id, share_bps: bps[m.id] || 0 }));
}

// ── kill switch ────────────────────────────────────────────────────────────────

/**
 * Trigger the swarm kill switch. The creator can always kill; any member (or set
 * of members) holding ≥ policy.kill_threshold_bps of the treasury can too. Flips
 * kill_switch on the treasury strategy + every open position so the sweep
 * liquidates them and settlement pays members out.
 */
export async function killSwarm({ userId, swarmId, reason = null }) {
	const swarm = await getSwarm(swarmId);
	if (!swarm) throw new SwarmError(404, 'not_found', 'swarm not found');
	if (swarm.status === 'killed') return swarm;
	const pol = normalizeSwarmPolicy(swarm.policy);

	const isCreator = swarm.owner_user_id === userId;
	if (!isCreator) {
		const rows = await sql`
			select coalesce(sum(share_bps),0)::int as bps from swarm_members
			where swarm_id = ${swarm.id} and user_id = ${userId} and status = 'active'
		`;
		const callerBps = rows[0]?.bps || 0;
		if (callerBps < pol.kill_threshold_bps) {
			throw new SwarmError(403, 'below_threshold', `you hold ${(callerBps / 100).toFixed(1)}% — need ${(pol.kill_threshold_bps / 100).toFixed(0)}% to kill`);
		}
	}

	await sql`
		update swarms set status = 'killed', killed_at = now(), killed_by_user_id = ${userId},
			kill_reason = ${reason ? String(reason).slice(0, 280) : null}, updated_at = now()
		where id = ${swarm.id}
	`;
	if (swarm.strategy_id) {
		// Flipping the strategy kill_switch forces every open treasury position to
		// liquidate on the next sweep: getOpenPositions joins s.kill_switch onto each
		// position, and positions.js exits any position whose kill_switch is set.
		await sql`update agent_sniper_strategies set kill_switch = true, enabled = false, updated_at = now() where id = ${swarm.strategy_id}`;
	}

	await recordCustodyEvent({
		agentId: swarm.treasury_agent_id, userId, eventType: 'limit_change', category: 'swarm_payout',
		network: swarm.network, reason: 'swarm_killed', meta: { swarm_id: swarm.id, by: isCreator ? 'creator' : 'member', note: reason || null },
	}).catch(() => {});

	return await getSwarm(swarm.id);
}

// ── pause ──────────────────────────────────────────────────────────────────────

/**
 * Pause a swarm. Swarms are a closed product, so there is no resume: a paused
 * swarm stays paused, its members can still exit, and settlement still pays out
 * any treasury position that closes.
 */
export async function pauseSwarm({ userId, swarmId }) {
	const swarm = await getSwarm(swarmId);
	if (!swarm) throw new SwarmError(404, 'not_found', 'swarm not found');
	if (swarm.owner_user_id !== userId) throw new SwarmError(403, 'forbidden', 'only the creator can pause');
	if (swarm.status === 'killed') throw new SwarmError(409, 'killed', 'swarm is killed');
	await sql`update swarms set status = 'paused', updated_at = now() where id = ${swarm.id}`;
	return await getSwarm(swarm.id);
}

// ── exit + redeem ──────────────────────────────────────────────────────────────

/**
 * Net asset value of the treasury in lamports: liquid SOL + the marked value of
 * its open positions (last quoted value). The basis for settle_at_mark exits.
 */
export async function treasuryNavLamports(swarm) {
	const treasury = await getSwarmTreasuryAddress(swarm);
	const liquid = await treasuryBalanceLamports(treasury, swarm.network);
	const [row] = await sql`
		select coalesce(sum(coalesce(last_value_lamports, entry_quote_lamports, 0)),0)::numeric as marked
		from agent_sniper_positions
		where agent_id = ${swarm.treasury_agent_id} and network = ${swarm.network} and status in ('open','opening','closing')
	`;
	const marked = BigInt(row?.marked ? String(row.marked).split('.')[0] : '0');
	return { liquid, marked, nav: liquid + marked, treasury };
}

/**
 * Exit a member and redeem their share to their own wallet via a real SOL transfer.
 *
 * Open-position policy (explicit):
 *   - settle_at_mark (default): redeem share_bps × treasury NAV (liquid SOL + marked
 *     open-position value), PAID from liquid SOL. If liquid can't cover the marked
 *     portion, the payout is capped to available liquid (minus the fee reserve) and
 *     flagged `capped` — the member is told plainly.
 *   - wait_to_close: exit is refused while the treasury holds open positions; the
 *     member kills or waits for positions to close, then redeems pure liquid SOL.
 */
export async function exitSwarm({ userId, swarmId, agentId }) {
	const swarm = await getSwarm(swarmId);
	if (!swarm) throw new SwarmError(404, 'not_found', 'swarm not found');
	const agent = await requireOwnedAgent(userId, agentId);
	const [member] = await sql`select * from swarm_members where swarm_id = ${swarm.id} and agent_id = ${agent.id} and status = 'active' limit 1`;
	if (!member) throw new SwarmError(404, 'not_member', 'not an active member of this swarm');

	const pol = normalizeSwarmPolicy(swarm.policy);
	const dest = await ensureAgentWallet(agent.id, userId, { reason: 'swarm_exit' });

	const openCount = (await sql`
		select count(*)::int as n from agent_sniper_positions
		where agent_id = ${swarm.treasury_agent_id} and network = ${swarm.network} and status in ('open','opening','closing')
	`)[0]?.n || 0;

	if (pol.exit_policy === 'wait_to_close' && openCount > 0 && swarm.status !== 'killed') {
		throw new SwarmError(409, 'positions_open', 'this swarm settles exits only when no positions are open — wait for them to close or trigger the kill switch');
	}

	const { liquid, nav } = await treasuryNavLamports(swarm);
	const shareBps = BigInt(member.share_bps || 0);
	const spendable = liquid > GAS_RESERVE_LAMPORTS ? liquid - GAS_RESERVE_LAMPORTS : 0n;

	// Entitlement: share of NAV (settle_at_mark) or share of liquid (wait_to_close).
	const basis = pol.exit_policy === 'wait_to_close' ? liquid : nav;
	let redeem = (basis * shareBps) / BigInt(BPS);
	let capped = false;
	if (redeem > spendable) { redeem = spendable; capped = true; }

	// Claim this member's one exit BEFORE any SOL moves. The member read above is
	// a plain SELECT, so concurrent exits each saw 'active', each priced the
	// share off the same pre-transfer NAV, and each paid it: a 30% member drained
	// the treasury in a few parallel calls. The payout row's unique idempotency
	// key is the claim; a concurrent exit conflicts here and pays nothing.
	const [claim] = await sql`
		insert into swarm_payouts (swarm_id, member_id, agent_id, kind, amount_lamports, share_bps, destination, status, idempotency_key, meta)
		values (${swarm.id}, ${member.id}, ${agent.id}, 'exit', ${redeem.toString()}, ${member.share_bps || 0}, ${dest.address}, 'pending',
			${`swarm_exit:${member.id}`}, ${JSON.stringify({ capped, exit_policy: pol.exit_policy })}::jsonb)
		on conflict (idempotency_key) do nothing
		returning id
	`;
	if (!claim) throw new SwarmError(409, 'exit_in_progress', 'this member already has an exit in progress or settled');

	let signature = null;
	if (redeem > 0n) {
		try {
			const keypair = await recoverSolanaAgentKeypair(
				(await sql`select meta from agent_identities where id = ${swarm.treasury_agent_id} limit 1`)[0]?.meta?.encrypted_solana_secret,
				{ agentId: swarm.treasury_agent_id, userId, reason: 'swarm_exit_redeem', meta: { swarm_id: swarm.id, member_id: member.id } },
			);
			signature = await transferNativeSol({ fromKeypair: keypair, toAddress: dest.address, lamports: redeem, network: swarm.network });
		} catch (err) {
			// Nothing was paid: release the claim so the member can retry.
			await sql`delete from swarm_payouts where id = ${claim.id} and status = 'pending'`;
			throw err;
		}
	}
	await sql`
		update swarm_payouts set status = 'confirmed', signature = ${signature}, updated_at = now()
		where id = ${claim.id}
	`;
	if (redeem > 0n) {
		await recordCustodyEvent({
			agentId: swarm.treasury_agent_id, userId, eventType: 'withdraw', category: 'swarm_payout',
			network: swarm.network, asset: 'SOL', amountLamports: redeem, destination: dest.address,
			signature, reason: 'swarm_exit_redeem', status: 'confirmed',
			idempotencyKey: `swarm_exit:${member.id}:${signature}`, meta: { swarm_id: swarm.id, member_id: member.id, capped },
		}).catch(() => {});
	}

	await sql`
		update swarm_members
		set status = 'exited', exited_at = now(), withdrawn_lamports = withdrawn_lamports + ${redeem.toString()}, share_bps = 0, updated_at = now()
		where id = ${member.id}
	`;
	await recomputeShares(swarm.id);

	return { redeemed_lamports: redeem.toString(), redeemed_sol: Number(redeem) / LAMPORTS_PER_SOL, signature, capped, exit_policy: pol.exit_policy };
}

// ── settlement: distribute realized profit on closed positions ─────────────────

/**
 * For one swarm, distribute the realized profit of any newly-closed treasury
 * positions pro-rata to members by share, minus the creator fee. Principal stays
 * in the treasury so it keeps trading; only positive realized PnL is paid out.
 * Idempotent: a position that has any 'profit' payout row is never re-scanned.
 * Losing/break-even closes write a single zero-amount marker row so they settle
 * once and don't re-scan forever.
 *
 * Returns the number of positions settled and total lamports distributed. Pass a
 * `transfer` override for tests; defaults to a real on-chain SOL transfer.
 */
export async function settleSwarm(swarmId, { transfer = transferNativeSol } = {}) {
	const swarm = await getSwarm(swarmId);
	if (!swarm) return { settled: 0, distributed: '0' };

	const pending = await sql`
		select p.id, p.mint, p.symbol, p.realized_pnl_lamports, p.exit_quote_lamports, p.entry_quote_lamports
		from agent_sniper_positions p
		where p.agent_id = ${swarm.treasury_agent_id} and p.network = ${swarm.network}
		  and p.status = 'closed' and p.realized_pnl_lamports is not null
		  and not exists (select 1 from swarm_payouts sp where sp.position_id = p.id and sp.kind = 'profit')
		order by p.closed_at asc
		limit 25
	`;
	if (!pending.length) return { settled: 0, distributed: '0' };

	const pol = normalizeSwarmPolicy(swarm.policy);
	let settled = 0;
	let distributedTotal = 0n;
	let treasuryKeypair = null;

	for (const pos of pending) {
		const profit = BigInt(pos.realized_pnl_lamports);
		// Loss / break-even — record a settled marker (no transfer) and move on.
		if (profit <= 0n) {
			await sql`
				insert into swarm_payouts (swarm_id, position_id, kind, amount_lamports, status, idempotency_key, meta)
				values (${swarm.id}, ${pos.id}, 'profit', 0, 'confirmed', ${`swarm_profit:${pos.id}:noop`},
					${JSON.stringify({ realized_pnl_lamports: pos.realized_pnl_lamports, loss: true, mint: pos.mint })}::jsonb)
				on conflict (idempotency_key) do nothing
			`;
			settled++;
			continue;
		}

		// Snapshot member shares at settlement time.
		const members = await sql`
			select id, agent_id, user_id, share_bps from swarm_members
			where swarm_id = ${swarm.id} and status = 'active' and share_bps > 0
		`;
		if (!members.length) {
			await sql`
				insert into swarm_payouts (swarm_id, position_id, kind, amount_lamports, status, idempotency_key, meta)
				values (${swarm.id}, ${pos.id}, 'profit', 0, 'confirmed', ${`swarm_profit:${pos.id}:noop`},
					${JSON.stringify({ note: 'no_active_members', profit: profit.toString() })}::jsonb)
				on conflict (idempotency_key) do nothing
			`;
			settled++;
			continue;
		}

		// Bound distribution to liquid SOL minus the fee reserve.
		const treasuryAddr = await getSwarmTreasuryAddress(swarm);
		const liquid = await treasuryBalanceLamports(treasuryAddr, swarm.network);
		const spendable = liquid > GAS_RESERVE_LAMPORTS ? liquid - GAS_RESERVE_LAMPORTS : 0n;
		if (spendable <= 0n) break; // nothing to pay with right now — retry next sweep

		let distributable = profit > spendable ? spendable : profit;
		const fee = (distributable * BigInt(pol.creator_fee_bps)) / BigInt(BPS);
		const netDistributable = distributable - fee;

		if (!treasuryKeypair) {
			const meta = (await sql`select meta from agent_identities where id = ${swarm.treasury_agent_id} limit 1`)[0]?.meta;
			treasuryKeypair = await recoverSolanaAgentKeypair(meta?.encrypted_solana_secret, {
				agentId: swarm.treasury_agent_id, userId: swarm.owner_user_id, reason: 'swarm_profit_settle', meta: { swarm_id: swarm.id },
			});
		}

		// Pro-rata member payouts.
		for (const m of members) {
			const amount = (netDistributable * BigInt(m.share_bps)) / BigInt(BPS);
			if (amount <= 0n) continue;
			await payoutMember({
				swarm, position: pos, member: m, amount, kind: 'profit',
				keypair: treasuryKeypair, transfer,
				idempotencyKey: `swarm_profit:${pos.id}:${m.id}`,
			});
			distributedTotal += amount;
		}

		// Creator fee → owner agent wallet.
		if (fee > 0n) {
			const ownerWallet = await ensureAgentWallet(swarm.owner_agent_id, swarm.owner_user_id, { reason: 'swarm_fee' });
			await payoutFee({ swarm, position: pos, amount: fee, destination: ownerWallet.address, keypair: treasuryKeypair, transfer });
		}
		settled++;
	}

	return { settled, distributed: distributedTotal.toString() };
}

async function payoutMember({ swarm, position, member, amount, keypair, transfer, idempotencyKey }) {
	// Reserve the row first (pending) so a crash mid-transfer is recoverable +
	// never double-pays (idempotency_key is unique).
	const inserted = await sql`
		insert into swarm_payouts (swarm_id, member_id, agent_id, position_id, kind, amount_lamports, share_bps, status, idempotency_key, meta)
		values (${swarm.id}, ${member.id}, ${member.agent_id}, ${position.id}, 'profit', ${amount.toString()}, ${member.share_bps},
			'pending', ${idempotencyKey}, ${JSON.stringify({ mint: position.mint, symbol: position.symbol })}::jsonb)
		on conflict (idempotency_key) do nothing
		returning id
	`;
	if (!inserted.length) return; // already paid

	const dest = (await sql`select meta from agent_identities where id = ${member.agent_id} limit 1`)[0]?.meta?.solana_address;
	if (!dest) {
		await sql`update swarm_payouts set status = 'failed', meta = meta || ${JSON.stringify({ error: 'member_no_wallet' })}::jsonb, updated_at = now() where id = ${inserted[0].id}`;
		return;
	}
	try {
		const signature = await transfer({ fromKeypair: keypair, toAddress: dest, lamports: amount, network: swarm.network });
		await sql`update swarm_payouts set status = 'confirmed', signature = ${signature}, destination = ${dest}, updated_at = now() where id = ${inserted[0].id}`;
		await recordCustodyEvent({
			agentId: swarm.treasury_agent_id, userId: member.user_id, eventType: 'spend', category: 'swarm_payout',
			network: swarm.network, asset: 'SOL', amountLamports: amount, destination: dest, signature,
			reason: 'swarm_profit_payout', status: 'confirmed', idempotencyKey: `${idempotencyKey}:${signature}`,
			meta: { swarm_id: swarm.id, position_id: position.id, mint: position.mint },
		}).catch(() => {});
	} catch (e) {
		await sql`update swarm_payouts set status = 'failed', meta = meta || ${JSON.stringify({ error: String(e?.message || e).slice(0, 200) })}::jsonb, updated_at = now() where id = ${inserted[0].id}`;
	}
}

async function payoutFee({ swarm, position, amount, destination, keypair, transfer }) {
	const inserted = await sql`
		insert into swarm_payouts (swarm_id, agent_id, position_id, kind, amount_lamports, status, idempotency_key, destination, meta)
		values (${swarm.id}, ${swarm.owner_agent_id}, ${position.id}, 'fee', ${amount.toString()}, 'pending', ${`swarm_fee:${position.id}`}, ${destination},
			${JSON.stringify({ mint: position.mint })}::jsonb)
		on conflict (idempotency_key) do nothing
		returning id
	`;
	if (!inserted.length) return;
	try {
		const signature = await transfer({ fromKeypair: keypair, toAddress: destination, lamports: amount, network: swarm.network });
		await sql`update swarm_payouts set status = 'confirmed', signature = ${signature}, updated_at = now() where id = ${inserted[0].id}`;
		await recordCustodyEvent({
			agentId: swarm.treasury_agent_id, userId: swarm.owner_user_id, eventType: 'spend', category: 'swarm_payout',
			network: swarm.network, asset: 'SOL', amountLamports: amount, destination, signature,
			reason: 'swarm_creator_fee', status: 'confirmed', idempotencyKey: `swarm_fee:${position.id}:${signature}`,
			meta: { swarm_id: swarm.id, position_id: position.id },
		}).catch(() => {});
	} catch (e) {
		await sql`update swarm_payouts set status = 'failed', meta = meta || ${JSON.stringify({ error: String(e?.message || e).slice(0, 200) })}::jsonb, updated_at = now() where id = ${inserted[0].id}`;
	}
}

// ── reads (directory + dashboard) ──────────────────────────────────────────────

/** Directory of open/active swarms with aggregate stats. */
export async function listSwarms({ network = 'mainnet', status = null, limit = 30, offset = 0 } = {}) {
	const net = network === 'devnet' ? 'devnet' : 'mainnet';
	const rows = status
		? await sql`
			select s.*, ${net} as _n from swarms s
			where s.network = ${net} and s.status = ${status}
			order by s.created_at desc limit ${limit} offset ${offset}`
		: await sql`
			select s.* from swarms s
			where s.network = ${net} and s.status in ('open','active','paused')
			order by (s.status = 'active') desc, s.created_at desc limit ${limit} offset ${offset}`;
	return summarizeSwarms(rows);
}

/** Every swarm the user owns or is (or was) a member of, any status — for "My swarms". */
export async function listSwarmsForUser(userId) {
	const rows = await sql`
		select distinct s.* from swarms s
		left join swarm_members m on m.swarm_id = s.id and m.user_id = ${userId}
		where s.owner_user_id = ${userId} or m.id is not null
		order by s.created_at desc
		limit 100
	`;
	return summarizeSwarms(rows);
}

/**
 * Summarize a batch of swarm rows for a directory listing. Aggregate stats for
 * every swarm are fetched in two grouped queries (not two-per-swarm) so a long
 * directory stays a fixed cost. A single member/position sub-query failure
 * degrades to zeroed stats for the whole batch rather than 500-ing the endpoint,
 * and a malformed individual row is skipped — a public directory must never die
 * on one bad record.
 */
async function summarizeSwarms(rows) {
	if (!rows.length) return [];
	const swarmIds = rows.map((s) => s.id);
	const treasuryIds = [...new Set(rows.map((s) => s.treasury_agent_id).filter(Boolean))];

	const [memberRows, tradeRows] = await Promise.all([
		sql`
			select swarm_id,
			       count(*) filter (where status = 'active')::int as members,
			       coalesce(sum(contribution_lamports) filter (where status = 'active'),0)::numeric as contributed,
			       coalesce(sum(withdrawn_lamports),0)::numeric as withdrawn
			from swarm_members where swarm_id = any(${swarmIds}) group by swarm_id
		`.catch(() => []),
		treasuryIds.length
			? sql`
				select agent_id, network,
				       count(*)::int as closed,
				       coalesce(sum(realized_pnl_lamports),0)::numeric as pnl,
				       count(*) filter (where realized_pnl_lamports > 0)::int as wins,
				       count(*) filter (where status in ('open','opening','closing'))::int as open
				from agent_sniper_positions where agent_id = any(${treasuryIds}) group by agent_id, network
			`.catch(() => [])
			: Promise.resolve([]),
	]);

	const memberBy = new Map(memberRows.map((r) => [r.swarm_id, r]));
	const tradeBy = new Map(tradeRows.map((r) => [`${r.agent_id}|${r.network}`, r]));

	const out = [];
	for (const s of rows) {
		try {
			out.push(summarizeSwarmRow(s, memberBy.get(s.id), tradeBy.get(`${s.treasury_agent_id}|${s.network}`)));
		} catch {
			// A malformed row (e.g. unparseable policy) must not sink the whole list.
		}
	}
	return out;
}

function summarizeSwarmRow(swarm, agg, trades) {
	const lamports = (v) => (v == null ? 0 : Number(String(v).split('.')[0]) / LAMPORTS_PER_SOL);
	const closed = Number(trades?.closed || 0);
	return {
		id: swarm.id,
		name: swarm.name,
		description: swarm.description,
		network: swarm.network,
		status: swarm.status,
		policy: normalizeSwarmPolicy(swarm.policy),
		members: Number(agg?.members || 0),
		contributed_sol: lamports(agg?.contributed),
		closed_trades: closed,
		open_positions: Number(trades?.open || 0),
		wins: Number(trades?.wins || 0),
		win_rate: closed > 0 ? Number(trades.wins) / closed : null,
		realized_pnl_sol: lamports(trades?.pnl),
		created_at: swarm.created_at,
	};
}

/** Full dashboard state for one swarm: treasury (on-chain), members, positions, votes, payouts. */
export async function getSwarmState(swarmId, { viewerUserId = null } = {}) {
	const swarm = await getSwarm(swarmId);
	if (!swarm) return null;
	const pol = normalizeSwarmPolicy(swarm.policy);
	const treasury = await getSwarmTreasuryAddress(swarm);

	const [balance, members, positions, votes, payouts] = await Promise.all([
		treasuryBalanceLamports(treasury, swarm.network).catch(() => null),
		sql`
			select sm.id, sm.agent_id, sm.user_id, sm.contribution_lamports, sm.withdrawn_lamports, sm.share_bps,
			       sm.reputation, sm.status, sm.is_creator, sm.joined_at, ai.name as agent_name, ai.profile_image_url, ai.avatar_url
			from swarm_members sm join agent_identities ai on ai.id = sm.agent_id
			where sm.swarm_id = ${swarmId} order by sm.share_bps desc, sm.joined_at asc`,
		sql`
			select id, mint, symbol, name, status, exit_reason, entry_quote_lamports, last_value_lamports,
			       realized_pnl_lamports, realized_pnl_pct, opened_at, closed_at, buy_sig, sell_sig
			from agent_sniper_positions where agent_id = ${swarm.treasury_agent_id} and network = ${swarm.network}
			order by coalesce(closed_at, opened_at) desc limit 50`,
		sql`select id, mint, decision, consensus, min_consensus, conviction, size_lamports, members_long, members_total, smart_money_score, breakdown, position_id, reason, created_at
			from swarm_votes where swarm_id = ${swarmId} order by created_at desc limit 40`,
		sql`select id, member_id, agent_id, position_id, kind, amount_lamports, share_bps, destination, signature, status, created_at
			from swarm_payouts where swarm_id = ${swarmId} order by created_at desc limit 60`,
	]);

	const sol = (v) => (v == null ? null : Number(String(v).split('.')[0]) / LAMPORTS_PER_SOL);
	const balLamports = balance == null ? null : balance;
	const contributed = members.filter((m) => m.status === 'active').reduce((a, m) => a + (Number(m.contribution_lamports) - Number(m.withdrawn_lamports)), 0);
	const closed = positions.filter((p) => p.status === 'closed');
	const wins = closed.filter((p) => Number(p.realized_pnl_lamports) > 0).length;
	const realizedPnl = closed.reduce((a, p) => a + Number(p.realized_pnl_lamports || 0), 0);

	const solscan = (sig) => (!sig || sig === 'SIMULATED' ? null : swarm.network === 'devnet' ? `https://solscan.io/tx/${sig}?cluster=devnet` : `https://solscan.io/tx/${sig}`);

	return {
		swarm: {
			id: swarm.id, name: swarm.name, description: swarm.description, network: swarm.network, status: swarm.status,
			owner_user_id: swarm.owner_user_id, owner_agent_id: swarm.owner_agent_id, created_at: swarm.created_at,
			kill_reason: swarm.kill_reason,
		},
		policy: pol,
		is_owner: viewerUserId != null && viewerUserId === swarm.owner_user_id,
		viewer_member: viewerUserId == null ? null : members.find((m) => m.user_id === viewerUserId && m.status === 'active') || null,
		treasury: {
			address: treasury,
			balance_lamports: balLamports == null ? null : balLamports.toString(),
			balance_sol: balLamports == null ? null : Number(balLamports) / LAMPORTS_PER_SOL,
			net_contributed_sol: contributed / LAMPORTS_PER_SOL,
			explorer: swarm.network === 'devnet' ? `https://solscan.io/account/${treasury}?cluster=devnet` : `https://solscan.io/account/${treasury}`,
		},
		track_record: {
			closed_trades: closed.length, wins, win_rate: closed.length ? wins / closed.length : null,
			realized_pnl_sol: realizedPnl / LAMPORTS_PER_SOL,
			open_positions: positions.filter((p) => ['open', 'opening', 'closing'].includes(p.status)).length,
		},
		members: (() => {
			// Vote weight is what the retired consensus engine ran on: max(MIN_VOTE_WEIGHT,
			// rep), summed over ACTIVE members only (exited members carry none). It stays
			// on the board so the vote history in swarm_votes still reads correctly.
			const voteWeight = (m) => (m.status === 'active' ? Math.max(MIN_VOTE_WEIGHT, Number(m.reputation) || 0) : 0);
			const totalVoteWeight = members.reduce((sum, m) => sum + voteWeight(m), 0);
			return members.map((m) => {
				const weight = voteWeight(m);
				return {
					id: m.id, agent_id: m.agent_id, name: m.agent_name,
					image: m.profile_image_url || m.avatar_url || null,
					contribution_sol: (Number(m.contribution_lamports) - Number(m.withdrawn_lamports)) / LAMPORTS_PER_SOL,
					share_bps: m.share_bps, reputation: m.reputation == null ? null : Number(m.reputation),
					vote_weight: weight, vote_power: totalVoteWeight > 0 ? weight / totalVoteWeight : 0,
					status: m.status, is_creator: m.is_creator, joined_at: m.joined_at,
				};
			});
		})(),
		positions: positions.map((p) => ({
			id: p.id, mint: p.mint, symbol: p.symbol, name: p.name, status: p.status, exit_reason: p.exit_reason,
			entry_sol: sol(p.entry_quote_lamports), current_sol: sol(p.last_value_lamports),
			pnl_sol: p.realized_pnl_lamports == null ? null : sol(p.realized_pnl_lamports), pnl_pct: p.realized_pnl_pct == null ? null : Number(p.realized_pnl_pct),
			opened_at: p.opened_at, closed_at: p.closed_at, buy_url: solscan(p.buy_sig), sell_url: solscan(p.sell_sig),
		})),
		votes: votes.map((v) => ({
			id: v.id, mint: v.mint, decision: v.decision, consensus: v.consensus, min_consensus: v.min_consensus,
			conviction: v.conviction, size_sol: sol(v.size_lamports), members_long: v.members_long, members_total: v.members_total,
			smart_money_score: v.smart_money_score, breakdown: v.breakdown, reason: v.reason, created_at: v.created_at,
		})),
		payouts: payouts.map((p) => ({
			id: p.id, kind: p.kind, amount_sol: sol(p.amount_lamports), share_bps: p.share_bps, status: p.status,
			agent_id: p.agent_id, destination: p.destination, tx_url: solscan(p.signature), created_at: p.created_at,
		})),
	};
}
