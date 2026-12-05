// Clone the champ: turn a public trader agent's live sniper strategy into a
// Strategy Lab spec that can enter the Backtest Battle as a paper entry.
//
// A sniper strategy (agent_sniper_strategies, armed through
// api/sniper/strategy.js) and a Strategy Lab spec (the
// examples/skills/pump-fun-strategy DSL) overlap but are not the same
// language. The sniper reads signals the DSL has no metric for (oracle score,
// creator graduation history, LLM judges, socials), and the DSL replays only
// what live bonding-curve data can answer. So a clone is a translation, never
// a claim of equivalence: every knob is either carried over with the exact
// predicate it became, or listed as not carried over with the reason. The page
// shows both lists before and after the one tap, so nobody mistakes a clone
// for the champion's full edge.
//
// Only a public agent can be cloned, and only its trading rules are read: no
// wallet, budget, Telegram chat, model choice or other private setting leaves
// this module.

import { BATTLE } from './strategy-battle.js';

const LAMPORTS_PER_SOL = 1e9;

const TRIGGERS = {
	new_mint: 'every new pump.fun launch',
	first_claim: 'a creator’s first fee claim',
	intel_confirmed: 'coin-intel confirmed launches',
	prelaunch_radar: 'pre-launch radar creators',
	alpha_hunt: 'smart-money and narrative signals',
	graduation_ride: 'AMM pools at graduation',
};

const num = (v) => {
	if (v == null || v === '') return null;
	const n = Number(v);
	return Number.isFinite(n) ? n : null;
};

/** Trim a number for a predicate: no float noise, no exponent notation. */
function fmt(n, digits = 4) {
	const fixed = Number(n).toFixed(digits);
	return fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed;
}

/**
 * Translate one agent_sniper_strategies row into a Strategy Lab spec. PURE.
 *
 * @param {object} s       the strategy row
 * @param {object} opts
 * @param {number} opts.solUsd  live SOL/USD, used to turn USD market-cap bands
 *                              into the DSL's SOL market cap; 0 means unpriced
 * @returns {{ spec: object, carried: Array<{ knob: string, as: string }>, skipped: Array<{ knob: string, why: string }> }}
 */
export function sniperToLabSpec(s, { solUsd = 0 } = {}) {
	const carried = [];
	const skipped = [];
	const filters = [];
	const exit = [];

	const trigger = s.trigger || 'new_mint';
	if (trigger === 'new_mint') {
		carried.push({ knob: 'trigger: new launches', as: 'scan the 20 newest pump.fun launches each tick' });
	} else {
		skipped.push({
			knob: `trigger: ${TRIGGERS[trigger] || trigger}`,
			why: trigger === 'graduation_ride'
				? 'graduated coins trade on the AMM, where the battle cannot paper-fill; the clone scans new launches instead'
				: 'that signal has no live paper equivalent; the clone scans new pump.fun launches instead',
		});
	}

	const minUsd = num(s.min_market_cap_usd);
	const maxUsd = num(s.max_market_cap_usd);
	for (const [usd, op, label] of [[minUsd, '>=', 'minimum'], [maxUsd, '<=', 'maximum']]) {
		if (usd == null) continue;
		if (solUsd > 0) {
			const pred = `token.marketCapSol ${op} ${fmt(usd / solUsd, 2)}`;
			filters.push(pred);
			carried.push({ knob: `${label} market cap $${Math.round(usd).toLocaleString('en-US')}`, as: `${pred} (at $${fmt(solUsd, 2)}/SOL)` });
		} else {
			skipped.push({ knob: `${label} market cap $${Math.round(usd).toLocaleString('en-US')}`, why: 'no live SOL price to convert it to the SOL market cap the DSL reads' });
		}
	}

	const notCarried = [
		[num(s.min_creator_graduated) != null, `creator has graduated at least ${num(s.min_creator_graduated)}`, 'the DSL has no creator graduation metric'],
		[num(s.max_creator_launches) != null, `creator has at most ${num(s.max_creator_launches)} launches`, 'the DSL has no creator launch-count metric'],
		[s.require_socials === true, 'require socials', 'the DSL has no socials metric'],
		[num(s.min_oracle_score) != null, `oracle score at least ${num(s.min_oracle_score)}`, 'oracle scores are not replayed in paper'],
		[num(s.min_quality_score) != null, `quality score at least ${num(s.min_quality_score)}`, 'coin-intel scores are not replayed in paper'],
		[num(s.max_bundle_score) != null, `bundle score at most ${num(s.max_bundle_score)}`, 'coin-intel scores are not replayed in paper'],
		[num(s.max_concentration_top1) != null, `top-holder concentration at most ${num(s.max_concentration_top1)}`, 'it is measured on a different scale from the DSL’s top-holder %, so it is not guessed at'],
		[Array.isArray(s.allowed_categories) && s.allowed_categories.length > 0, 'allowed categories', 'the DSL has no category metric'],
		[s.decision_mode === 'llm', 'LLM judge', 'model verdicts are not replayed in paper'],
		[s.decision_mode === 'paid_intel', 'paid intel gate', 'paid intel is not replayed in paper'],
		[num(s.trailing_stop_pct) != null, `trailing stop ${num(s.trailing_stop_pct)}%`, 'the DSL has no peak-price metric to trail from'],
		[num(s.initials_out_multiple) != null, `take initials at ${num(s.initials_out_multiple)}x`, 'battle exits close the whole position, so laddered exits are not replayed'],
	];
	for (const [present, knob, why] of notCarried) if (present) skipped.push({ knob, why });

	const sl = num(s.stop_loss_pct);
	if (sl != null && sl > 0 && sl < 100) {
		const pred = `position.pnlPct <= -${fmt(sl, 2)}`;
		exit.push({ if: pred, do: { side: 'sell', percent: 100 } });
		carried.push({ knob: `stop loss ${fmt(sl, 2)}%`, as: pred });
	} else if (sl != null) {
		skipped.push({ knob: `stop loss ${fmt(sl, 2)}%`, why: 'a loss of 100% or more can never trigger' });
	}
	const tp = num(s.take_profit_pct);
	if (tp != null && tp > 0) {
		const pred = `position.pnlPct >= ${fmt(tp, 2)}`;
		exit.push({ if: pred, do: { side: 'sell', percent: 100 } });
		carried.push({ knob: `take profit ${fmt(tp, 2)}%`, as: pred });
	}
	const hold = num(s.max_hold_seconds);
	if (hold != null && hold > 0) {
		const pred = `position.ageSec >= ${Math.round(hold)}`;
		exit.push({ if: pred, do: { side: 'sell', percent: 100 } });
		carried.push({ knob: `max hold ${Math.round(hold)}s`, as: pred });
	}

	const perTrade = num(s.per_trade_lamports);
	let amountSol;
	if (perTrade != null && perTrade > 0) {
		amountSol = Number(fmt(perTrade / LAMPORTS_PER_SOL, 4));
		carried.push({ knob: `${fmt(amountSol, 4)} SOL per trade`, as: `entry.amountSol ${fmt(amountSol, 4)} (the battle fits it to its own size range)` });
	} else {
		amountSol = BATTLE.defaultTradeSol;
		skipped.push({ knob: 'trade size', why: `the agent has no per-trade size set, so the clone uses the battle default of ${BATTLE.defaultTradeSol} SOL` });
	}
	const maxOpen = num(s.max_concurrent_positions);
	if (maxOpen != null && maxOpen >= 1) carried.push({ knob: `${Math.floor(maxOpen)} open positions at once`, as: `caps.maxOpenPositions ${Math.floor(maxOpen)}` });

	const spec = {
		scan: { kind: 'newTokens', limit: 20 },
		filters,
		entry: { side: 'buy', amountSol },
		exit,
		caps: { ...(maxOpen != null && maxOpen >= 1 ? { maxOpenPositions: Math.floor(maxOpen) } : {}) },
	};
	return { spec, carried, skipped };
}

/**
 * The public agent and its strategy row, preferring mainnet. Null when the
 * agent is private, deleted, or has never armed a strategy.
 */
export async function loadClonableStrategy(sql, agentId) {
	const rows = await sql`
		select s.*, i.name as agent_name, coalesce(i.profile_image_url, i.avatar_url) as agent_image
		from agent_sniper_strategies s
		join agent_identities i on i.id = s.agent_id and i.deleted_at is null and i.is_public is not false
		where s.agent_id = ${agentId}
		order by (s.network = 'mainnet') desc, s.updated_at desc
		limit 1
	`;
	return rows[0] || null;
}

/** The default entry name for a clone: "Clone of <agent>", within 60 chars. */
export function cloneEntryName(agentName) {
	const base = String(agentName || 'a top trader').replace(/\s+/g, ' ').trim() || 'a top trader';
	const name = `Clone of ${base}`;
	return name.length > 60 ? `${name.slice(0, 59)}…` : name;
}
