// Backtest Battle: entries, the public board and one entry's ledger.
//
// The engine (api/_lib/strategy-battle.js) owns the rules, the paper fills and
// the cron tick. This module owns everything a person does around it: submit
// a strategy into the next round, replace it, withdraw it before the round
// locks, and read the board and one entry's trades. Every read is public: a
// public forward test is only worth something when anyone can check the rules
// and the fills behind a rank.
//
// Nothing here can move a token. Entries hold a strategy and paper balances;
// there is no wallet column anywhere in these tables.

import {
	BATTLE,
	isRoundId,
	nextRoundId,
	normalizeBattleStrategy,
	rankEntries,
	roiPct,
	roundIdFor,
	roundWindow,
	strategyHash,
} from './strategy-battle.js';

export const NAME_MAX = 60;
const SOURCES = new Set(['lab', 'clone', 'fork']);
const ROUND_LIST_LIMIT = 10;
const POSITION_LIMIT = 200;

export const isMissingTable = (err) => err?.code === '42P01';

const num = (v) => (v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const iso = (v) => (v ? new Date(v).toISOString() : null);
const round = (v, d) => (v == null ? null : Number(Number(v).toFixed(d)));

/**
 * Clean a display name for an entry. Control characters are dropped and runs
 * of whitespace collapse, so a name cannot break the board's layout.
 */
export function validateEntryName(raw) {
	if (typeof raw !== 'string') return { ok: false, code: 'invalid_name', message: 'Give your entry a name.' };
	// eslint-disable-next-line no-control-regex
	const name = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
	if (!name) return { ok: false, code: 'invalid_name', message: 'Give your entry a name.' };
	if (name.length > NAME_MAX) return { ok: false, code: 'invalid_name', message: `Keep the name to ${NAME_MAX} characters.` };
	return { ok: true, name };
}

/** Create a round row if it does not exist yet. */
export async function ensureRound(sql, id) {
	const { startsAt, endsAt } = roundWindow(id);
	await sql`
		insert into strategy_battle_rounds (id, starts_at, ends_at, status)
		values (${id}, ${startsAt.toISOString()}, ${endsAt.toISOString()}, 'open')
		on conflict (id) do nothing
	`;
}

function ownerOf(row) {
	const name = row.owner_display_name || row.owner_username || 'Anonymous trader';
	return {
		name,
		username: row.owner_username || null,
		profile: row.owner_username ? `/u/${encodeURIComponent(row.owner_username)}` : null,
		avatar: row.owner_avatar_url || null,
	};
}

/** The public shape of one entry. `rank` is passed in (live or final). */
export function shapeEntry(row, { rank = null, viewerId = null } = {}) {
	const closed = Number(row.closed_count || 0);
	const wins = Number(row.win_count || 0);
	const equity = num(row.equity_sol) ?? BATTLE.bankrollSol;
	const bankroll = num(row.bankroll_sol) ?? BATTLE.bankrollSol;
	return {
		id: row.id,
		round_id: row.round_id,
		name: row.name,
		owner: ownerOf(row),
		mine: Boolean(viewerId && String(row.user_id) === String(viewerId)),
		source: row.source,
		cloned_from: row.source === 'clone' && row.source_ref
			? { agent_id: row.source_ref, name: row.clone_agent_name || null, url: `/trader/${row.source_ref}` }
			: null,
		status: row.status,
		rank: row.final_rank ?? rank,
		bankroll_sol: bankroll,
		cash_sol: round(row.cash_sol, 6),
		equity_sol: round(equity, 6),
		roi_pct: round(roiPct(equity, bankroll), 2),
		realized_pnl_sol: round(row.realized_pnl_sol, 6),
		fees_sol: round(row.fees_sol, 6),
		max_drawdown_pct: round(row.max_drawdown_pct, 2),
		trade_count: Number(row.trade_count || 0),
		closed_count: closed,
		win_count: wins,
		win_rate_pct: closed > 0 ? Math.round((wins / closed) * 100) : null,
		open_count: row.open_count != null ? Number(row.open_count) : null,
		evaluated_count: Number(row.evaluated_count || 0),
		skipped_data: Number(row.skipped_data || 0),
		strategy: row.strategy,
		strategy_hash: row.strategy_hash,
		last_tick_at: iso(row.last_tick_at),
		created_at: iso(row.created_at),
	};
}

export function shapeRound(row, nowMs = Date.now()) {
	if (!row) return null;
	const starts = new Date(row.starts_at).getTime();
	const ends = new Date(row.ends_at).getTime();
	let phase = row.status;
	// A round whose window has passed but whose settle tick has not run yet is
	// still shown as finishing, never as open for entries.
	if (row.status === 'open' && nowMs >= starts) phase = nowMs >= ends ? 'settling' : 'starting';
	if (row.status === 'running' && nowMs >= ends) phase = 'settling';
	return {
		id: row.id,
		status: row.status,
		phase,
		starts_at: iso(row.starts_at),
		ends_at: iso(row.ends_at),
		accepting_entries: row.status === 'open' && nowMs < starts,
		last_tick_at: iso(row.last_tick_at),
		last_tick: row.last_tick_stats && Object.keys(row.last_tick_stats).length ? row.last_tick_stats : null,
		settled_at: iso(row.settled_at),
		entry_count: row.entry_count != null ? Number(row.entry_count) : null,
	};
}

/**
 * Submit a strategy into the round that accepts entries at `now` (the next UTC
 * day). One entry per person per round: a second submit answers 409 unless
 * `replace` is set, in which case the queued entry is rewritten in place.
 */
export async function submitEntry(sql, { userId, name, spec, source = 'lab', sourceRef = null, replace = false, now = Date.now() }) {
	const checkedName = validateEntryName(name);
	if (!checkedName.ok) return { ok: false, status: 400, code: checkedName.code, message: checkedName.message };
	if (!SOURCES.has(source)) return { ok: false, status: 400, code: 'invalid_source', message: 'Unknown entry source.' };
	const norm = normalizeBattleStrategy(spec);
	if (!norm.ok) {
		return { ok: false, status: 400, code: 'invalid_strategy', message: 'The strategy did not validate. Fix the listed fields and submit again.', errors: norm.errors };
	}
	const roundId = nextRoundId(now);
	await ensureRound(sql, roundId);
	const hash = strategyHash(norm.strategy);
	const strategyJson = JSON.stringify(norm.strategy);

	const [existing] = await sql`
		select id, status from strategy_battle_entries where round_id = ${roundId} and user_id = ${userId}
	`;
	if (existing && !replace) {
		return { ok: false, status: 409, code: 'already_entered', message: 'You already have an entry in this round. Replace it or withdraw it first.', entry_id: existing.id, round_id: roundId };
	}
	if (existing) {
		const [row] = await sql`
			update strategy_battle_entries
			set name = ${checkedName.name}, strategy = ${strategyJson}::jsonb, strategy_hash = ${hash},
			    source = ${source}, source_ref = ${sourceRef}, updated_at = now()
			where id = ${existing.id} and status = 'queued'
			returning *
		`;
		if (!row) return { ok: false, status: 409, code: 'locked', message: 'This round has started, so its entries are locked.' };
		return { ok: true, replaced: true, entry: row, adjustments: norm.adjustments, round_id: roundId };
	}

	const [{ count }] = await sql`select count(*)::int as count from strategy_battle_entries where round_id = ${roundId}`;
	if (count >= BATTLE.maxEntriesPerRound) {
		return { ok: false, status: 409, code: 'round_full', message: `This round already has ${BATTLE.maxEntriesPerRound} entries, the most one round can paper-trade fairly. Enter the round after it tomorrow.`, round_id: roundId };
	}
	const [row] = await sql`
		insert into strategy_battle_entries
			(round_id, user_id, name, strategy, strategy_hash, source, source_ref,
			 bankroll_sol, cash_sol, equity_sol, peak_equity_sol)
		values (${roundId}, ${userId}, ${checkedName.name}, ${strategyJson}::jsonb, ${hash}, ${source}, ${sourceRef},
			${BATTLE.bankrollSol}, ${BATTLE.bankrollSol}, ${BATTLE.bankrollSol}, ${BATTLE.bankrollSol})
		on conflict (round_id, user_id) do nothing
		returning *
	`;
	if (!row) return { ok: false, status: 409, code: 'already_entered', message: 'You already have an entry in this round.', round_id: roundId };
	return { ok: true, replaced: false, entry: row, adjustments: norm.adjustments, round_id: roundId };
}

/** Withdraw a queued entry. A running or settled entry is part of the record. */
export async function withdrawEntry(sql, { userId, id }) {
	const removed = await sql`
		delete from strategy_battle_entries
		where id = ${id} and user_id = ${userId} and status = 'queued'
		returning id
	`;
	if (removed.length) return { ok: true, id };
	const [row] = await sql`select user_id, status from strategy_battle_entries where id = ${id}`;
	if (!row) return { ok: false, status: 404, code: 'not_found', message: 'No such entry.' };
	if (String(row.user_id) !== String(userId)) return { ok: false, status: 403, code: 'forbidden', message: 'Only the person who entered it can withdraw an entry.' };
	return { ok: false, status: 409, code: 'locked', message: 'This entry is already trading or settled, so it stays on the record.' };
}

const ENTRY_COLUMNS = (sql) => sql`
	e.*, u.display_name as owner_display_name, u.username as owner_username, u.avatar_url as owner_avatar_url,
	a.name as clone_agent_name,
	(select count(*)::int from strategy_battle_positions p where p.entry_id = e.id and p.status = 'open') as open_count
`;

/** Pick the round a board request means: an explicit id, else the live day. */
export function resolveBoardRoundId(requested, nowMs = Date.now()) {
	if (requested === 'next') return nextRoundId(nowMs);
	if (requested && isRoundId(requested)) return requested;
	return roundIdFor(nowMs);
}

/**
 * The board for one round plus the round picker and the viewer's own entries.
 * Live rounds rank with the engine's own rankEntries so the order on the page
 * is the order settlement would produce at that instant.
 */
export async function loadBoard(sql, { roundId, viewerId = null, now = Date.now() }) {
	// Today's live round and tomorrow's open round always exist on the board,
	// even before the first cron tick creates them.
	await ensureRound(sql, roundIdFor(now));
	await ensureRound(sql, nextRoundId(now));

	const [roundRow] = await sql`
		select r.*, (select count(*)::int from strategy_battle_entries e where e.round_id = r.id) as entry_count
		from strategy_battle_rounds r where r.id = ${roundId}
	`;
	const rounds = await sql`
		select r.*, (select count(*)::int from strategy_battle_entries e where e.round_id = r.id) as entry_count
		from strategy_battle_rounds r
		order by r.id desc
		limit ${ROUND_LIST_LIMIT}
	`;
	let entries = [];
	if (roundRow) {
		const rows = await sql`
			select ${ENTRY_COLUMNS(sql)}
			from strategy_battle_entries e
			join users u on u.id = e.user_id
			left join agent_identities a on e.source = 'clone' and a.id::text = e.source_ref and a.deleted_at is null
			where e.round_id = ${roundId} and e.status <> 'withdrawn'
		`;
		const ranked = roundRow.status === 'settled'
			? [...rows].sort((x, y) => (x.final_rank ?? 1e9) - (y.final_rank ?? 1e9))
			: rows.some((r) => r.status === 'running') ? rankEntries(rows) : [...rows].sort((x, y) => new Date(x.created_at) - new Date(y.created_at));
		entries = ranked.map((r) => shapeEntry(r, { rank: r.rank ?? null, viewerId }));
	}

	let mine = [];
	if (viewerId) {
		const rows = await sql`
			select ${ENTRY_COLUMNS(sql)}
			from strategy_battle_entries e
			join users u on u.id = e.user_id
			left join agent_identities a on e.source = 'clone' and a.id::text = e.source_ref and a.deleted_at is null
			where e.user_id = ${viewerId}
			order by e.round_id desc
			limit 5
		`;
		mine = rows.map((r) => shapeEntry(r, { viewerId }));
	}

	return {
		round: shapeRound(roundRow, now),
		entries,
		rounds: rounds.map((r) => shapeRound(r, now)),
		next_round_id: nextRoundId(now),
		live_round_id: roundIdFor(now),
		mine,
		rules: {
			bankroll_sol: BATTLE.bankrollSol,
			min_trade_sol: BATTLE.minTradeSol,
			max_trade_sol: BATTLE.maxTradeSol,
			max_open_positions: BATTLE.maxOpenPositions,
			max_entries_per_round: BATTLE.maxEntriesPerRound,
			fee_bps: BATTLE.feeBps,
		},
	};
}

/** One entry with its round and every paper position, newest first. */
export async function loadEntry(sql, { id, viewerId = null, now = Date.now() }) {
	const [row] = await sql`
		select ${ENTRY_COLUMNS(sql)}
		from strategy_battle_entries e
		join users u on u.id = e.user_id
		left join agent_identities a on e.source = 'clone' and a.id::text = e.source_ref and a.deleted_at is null
		where e.id = ${id}
	`;
	if (!row) return null;
	const [roundRow] = await sql`select * from strategy_battle_rounds where id = ${row.round_id}`;
	let rank = row.final_rank ?? null;
	if (rank == null && row.status === 'running') {
		const peers = await sql`
			select id, trade_count, equity_sol, max_drawdown_pct, created_at
			from strategy_battle_entries where round_id = ${row.round_id} and status = 'running'
		`;
		rank = rankEntries(peers).find((p) => p.id === row.id)?.rank ?? null;
	}
	const positions = await sql`
		select * from strategy_battle_positions
		where entry_id = ${id}
		order by opened_at desc
		limit ${POSITION_LIMIT}
	`;
	return {
		entry: shapeEntry(row, { rank, viewerId }),
		round: shapeRound(roundRow, now),
		positions: positions.map((p) => {
			const cost = num(p.cost_sol);
			const value = p.status === 'closed' ? num(p.proceeds_sol) : num(p.last_value_sol);
			const pnl = p.status === 'closed' ? num(p.pnl_sol) : value != null && cost != null ? value - cost : null;
			return {
				id: p.id,
				mint: p.mint,
				symbol: p.symbol,
				status: p.status,
				cost_sol: round(cost, 6),
				value_sol: round(value, 6),
				pnl_sol: round(pnl, 6),
				pnl_pct: cost > 0 && pnl != null ? round((pnl / cost) * 100, 2) : null,
				entry_price_sol: num(p.entry_price_sol),
				last_price_sol: num(p.last_price_sol),
				exit_price_sol: num(p.exit_price_sol),
				exit_reason: p.exit_reason,
				opened_at: iso(p.opened_at),
				closed_at: iso(p.closed_at),
			};
		}),
	};
}
