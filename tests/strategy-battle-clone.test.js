// Backtest Battle entries and "Clone the champ", end to end.
//
// The translator (api/_lib/strategy-clone.js) is pure and checked first: every
// sniper knob is either carried into a Strategy Lab predicate or listed as not
// carried with a reason, and the spec it builds always passes the battle's own
// normalizer. Then the real handlers (api/battle/index.js, api/battle/[id].js,
// api/battle/clone.js) run on PGlite carrying the full production schema with
// a real session cookie: preview, clone, the one-entry-per-round rule, replace,
// withdraw permissions, the locked state, and the live board order. Only the
// rate limiter, the CSRF check and the SOL price feed are stubbed.

import { beforeAll, beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';
import { invoke } from './_helpers/scim-harness.js';
import { sniperToLabSpec, cloneEntryName } from '../api/_lib/strategy-clone.js';
import { BATTLE, normalizeBattleStrategy, nextRoundId, roundIdFor } from '../api/_lib/strategy-battle.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../api/_lib/db.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		sql: Object.assign((...args) => holder.db.sql(...args), {
			transaction: (...args) => holder.db.sql.transaction(...args),
		}),
	};
});
vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const ok = { success: true, limit: 10, remaining: 9, reset: Date.now() + 60_000 };
	return { ...actual, clientIp: () => '203.0.113.9', limits: new Proxy({}, { get: () => async () => ok }) };
});
vi.mock('../api/_lib/csrf.js', () => ({ requireCsrf: async () => true }));
vi.mock('../api/_lib/sol-price.js', async (importActual) => ({ ...(await importActual()), solPriceUsd: async () => 200 }));

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.WALLET_ENCRYPTION_KEY ||= 'test-wallet-encryption-key-0123456789abcdef';

const CHAMP = {
	trigger: 'new_mint',
	min_market_cap_usd: 8000,
	max_market_cap_usd: 60000,
	min_creator_graduated: 1,
	require_socials: true,
	min_oracle_score: 70,
	stop_loss_pct: 25,
	take_profit_pct: 80,
	trailing_stop_pct: 15,
	max_hold_seconds: 900,
	per_trade_lamports: 120_000_000,
	max_concurrent_positions: 3,
	daily_budget_lamports: 5_000_000_000,
	decision_mode: 'llm',
};

describe('sniperToLabSpec', () => {
	it('carries every replayable knob into a predicate the battle accepts', () => {
		const { spec, carried, skipped } = sniperToLabSpec(CHAMP, { solUsd: 200 });
		expect(spec.filters).toEqual(['token.marketCapSol >= 40', 'token.marketCapSol <= 300']);
		expect(spec.exit.map((r) => r.if)).toEqual(['position.pnlPct <= -25', 'position.pnlPct >= 80', 'position.ageSec >= 900']);
		expect(spec.entry).toEqual({ side: 'buy', amountSol: 0.12 });
		expect(spec.caps).toEqual({ maxOpenPositions: 3 });

		const norm = normalizeBattleStrategy(spec);
		expect(norm.ok).toBe(true);
		expect(norm.strategy.entry.amountSol).toBe(0.12);

		const carriedKnobs = carried.map((c) => c.knob);
		expect(carriedKnobs).toEqual(expect.arrayContaining(['stop loss 25%', 'take profit 80%', 'max hold 900s', '0.12 SOL per trade', '3 open positions at once']));
		expect(carried.find((c) => c.knob.startsWith('minimum market cap')).as).toBe('token.marketCapSol >= 40 (at $200/SOL)');
	});

	it('lists every knob the paper engine cannot replay, each with a reason', () => {
		const { skipped } = sniperToLabSpec(CHAMP, { solUsd: 200 });
		const knobs = skipped.map((s) => s.knob);
		expect(knobs).toEqual(expect.arrayContaining([
			'creator has graduated at least 1', 'require socials', 'oracle score at least 70', 'LLM judge', 'trailing stop 15%',
		]));
		for (const s of skipped) expect(s.why.length).toBeGreaterThan(10);
	});

	it('never copies the budget or any private setting into the spec', () => {
		const { spec } = sniperToLabSpec({ ...CHAMP, telegram_chat_id: '42', wallet: 'x' }, { solUsd: 200 });
		const text = JSON.stringify(spec);
		for (const word of ['budget', 'telegram', 'wallet', 'lamports', 'llm']) expect(text.toLowerCase()).not.toContain(word);
	});

	it('skips USD market caps when there is no SOL price instead of guessing', () => {
		const { spec, skipped } = sniperToLabSpec(CHAMP, { solUsd: 0 });
		expect(spec.filters).toEqual([]);
		expect(skipped.filter((s) => s.knob.includes('market cap'))).toHaveLength(2);
	});

	it('says so when the trigger has no paper equivalent, and falls back to the battle default size', () => {
		const { spec, skipped } = sniperToLabSpec({ trigger: 'graduation_ride', stop_loss_pct: 30, per_trade_lamports: 0 }, { solUsd: 200 });
		expect(spec.scan).toEqual({ kind: 'newTokens', limit: 20 });
		expect(skipped[0].knob).toBe('trigger: AMM pools at graduation');
		expect(spec.entry.amountSol).toBe(BATTLE.defaultTradeSol);
		expect(skipped.some((s) => s.knob === 'trade size')).toBe(true);
		expect(normalizeBattleStrategy(spec).ok).toBe(true);
	});

	it('names a clone within the 60 character limit', () => {
		expect(cloneEntryName('Ape King')).toBe('Clone of Ape King');
		expect(cloneEntryName('x'.repeat(80))).toHaveLength(60);
		expect(cloneEntryName('')).toBe('Clone of a top trader');
	});
});

describe('battle handlers on the production schema', () => {
	let fullPg;
	let auth;
	let boardHandler;
	let entryHandler;
	let cloneHandler;
	let ada;
	let bob;
	let adaToken;
	let bobToken;
	let champId;
	let privateId;
	const clock = Date.UTC(2026, 11, 5, 15, 0, 0);

	const headers = (token) => ({ 'content-type': 'application/json', host: 'three.test', ...(token ? { cookie: `__Host-sid=${token}` } : {}) });
	const board = (round, token) => invoke(boardHandler, { url: `/api/battle?round=${round}`, headers: headers(token) });
	const enter = (token, body) => invoke(boardHandler, { method: 'POST', url: '/api/battle', headers: headers(token), body });
	const entry = (id, token, method = 'GET') => invoke(entryHandler, { method, url: `/api/battle/${id}`, query: { id }, headers: headers(token) });
	const preview = (agentId) => invoke(cloneHandler, { url: `/api/battle/clone?agent_id=${agentId}`, headers: headers() });
	const clone = (token, body) => invoke(cloneHandler, { method: 'POST', url: '/api/battle/clone', headers: headers(token), body });

	const LAB_SPEC = {
		scan: { kind: 'newTokens', limit: 20 },
		filters: ['token.marketCapSol >= 30'],
		entry: { side: 'buy', amountSol: 0.05 },
		exit: [{ if: 'position.pnlPct >= 50', do: { side: 'sell', percent: 100 } }],
	};

	beforeAll(async () => {
		({ pg: fullPg } = await createFullSchemaDb());
		holder.db = createPgliteSql({ pg: fullPg });
		auth = await import('../api/_lib/auth.js');
		boardHandler = (await import('../api/battle/index.js')).default;
		entryHandler = (await import('../api/battle/[id].js')).default;
		cloneHandler = (await import('../api/battle/clone.js')).default;
	}, 300_000);

	beforeEach(async () => {
		holder.db = createPgliteSql({ pg: fullPg });
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(clock);
		const { sql } = holder.db;
		await sql`delete from strategy_battle_rounds`;
		await sql`delete from agent_sniper_strategies`;
		await sql`delete from agent_identities where name like 'Battle %'`;
		await sql`delete from sessions`;
		await sql`delete from users where email like '%@battle.test'`;
		[{ id: ada }] = await sql`insert into users (email, display_name, username) values ('ada@battle.test', 'Ada', 'ada_battle') returning id`;
		[{ id: bob }] = await sql`insert into users (email, display_name) values ('bob@battle.test', 'Bob') returning id`;
		adaToken = await auth.createSession({ userId: ada, userAgent: 'vitest', ip: null, mfaVerified: true });
		bobToken = await auth.createSession({ userId: bob, userAgent: 'vitest', ip: null, mfaVerified: true });
		[{ id: champId }] = await sql`insert into agent_identities (user_id, name, is_public) values (${bob}, 'Battle Champ', true) returning id`;
		[{ id: privateId }] = await sql`insert into agent_identities (user_id, name, is_public) values (${bob}, 'Battle Hidden', false) returning id`;
		for (const agentId of [champId, privateId]) {
			await sql`
				insert into agent_sniper_strategies
					(agent_id, user_id, per_trade_lamports, max_concurrent_positions, min_market_cap_usd, take_profit_pct,
					 stop_loss_pct, trailing_stop_pct, max_hold_seconds, require_socials, daily_budget_lamports)
				values (${agentId}, ${bob}, 100000000, 2, 10000, 60, 20, 10, 600, true, 9000000000)
			`;
		}
	});

	afterEach(() => vi.useRealTimers());

	it('previews a public agent publicly and hides a private one', async () => {
		const res = await preview(champId);
		expect(res.status).toBe(200);
		expect(res.json.agent).toMatchObject({ id: champId, name: 'Battle Champ', url: `/trader/${champId}` });
		expect(res.json.default_name).toBe('Clone of Battle Champ');
		expect(res.json.round_id).toBe(nextRoundId(clock));
		expect(res.json.errors).toEqual([]);
		expect(res.json.battle_strategy.filters).toEqual(['token.marketCapSol >= 50']);
		expect(res.json.skipped.map((s) => s.knob)).toEqual(expect.arrayContaining(['require socials', 'trailing stop 10%']));
		expect(JSON.stringify(res.json)).not.toContain('9000000000');

		expect((await preview(privateId)).status).toBe(404);
		expect((await preview('not-a-uuid')).status).toBe(400);
	});

	it('clones into the next round with credit, then holds one entry per person until replaced', async () => {
		expect((await clone(null, { agent_id: champId })).status).toBe(401);

		const first = await clone(adaToken, { agent_id: champId });
		expect(first.status).toBe(201);
		expect(first.json.entry).toMatchObject({
			name: 'Clone of Battle Champ', source: 'clone', status: 'queued', mine: true, round_id: nextRoundId(clock),
			cloned_from: { agent_id: champId, name: 'Battle Champ', url: `/trader/${champId}` },
		});
		expect(first.json.entry.strategy.entry.amountSol).toBe(0.1);

		const again = await clone(adaToken, { agent_id: champId });
		expect(again.status).toBe(409);
		expect(again.json).toMatchObject({ error: 'already_entered', entry_id: first.json.entry.id });

		const lab = await enter(adaToken, { name: 'My own', strategy: LAB_SPEC });
		expect(lab.status).toBe(409);
		const replaced = await enter(adaToken, { name: 'My own', strategy: LAB_SPEC, replace: true });
		expect(replaced.status).toBe(200);
		expect(replaced.json).toMatchObject({ replaced: true, entry: { id: first.json.entry.id, name: 'My own', source: 'lab', cloned_from: null } });

		const next = await board('next', adaToken);
		expect(next.status).toBe(200);
		expect(next.json.round).toMatchObject({ id: nextRoundId(clock), accepting_entries: true, entry_count: 1 });
		expect(next.json.entries.map((e) => e.name)).toEqual(['My own']);
		expect(next.json.mine.map((e) => e.id)).toEqual([first.json.entry.id]);
		expect(next.json.viewer).toEqual({ signed_in: true });
		expect(next.json.rules).toMatchObject({ bankroll_sol: BATTLE.bankrollSol, max_entries_per_round: BATTLE.maxEntriesPerRound });
	});

	it('rejects an invalid strategy with the field errors and an empty name', async () => {
		const bad = await enter(adaToken, { name: 'Broken', strategy: { scan: { kind: 'nope' } } });
		expect(bad.status).toBe(400);
		expect(bad.json.error).toBe('invalid_strategy');
		expect(bad.json.errors.length).toBeGreaterThan(0);
		const noName = await enter(adaToken, { name: '   ', strategy: LAB_SPEC });
		expect(noName.json.error).toBe('invalid_name');
	});

	it('lets only the person who entered withdraw, and only before the round starts', async () => {
		const made = await enter(adaToken, { name: 'Withdraw me', strategy: LAB_SPEC });
		const id = made.json.entry.id;
		expect((await entry(id, null)).status).toBe(200);
		expect((await entry(id, null, 'DELETE')).status).toBe(401);
		expect((await entry(id, bobToken, 'DELETE')).status).toBe(403);

		await holder.db.sql`update strategy_battle_entries set status = 'running' where id = ${id}`;
		const locked = await entry(id, adaToken, 'DELETE');
		expect(locked.status).toBe(409);
		expect(locked.json.error).toBe('locked');

		await holder.db.sql`update strategy_battle_entries set status = 'queued' where id = ${id}`;
		const gone = await entry(id, adaToken, 'DELETE');
		expect(gone.status).toBe(200);
		expect((await entry(id, null)).status).toBe(404);
	});

	it('ranks the live board the way settlement would: traded first, then equity, then drawdown', async () => {
		const { sql } = holder.db;
		const live = roundIdFor(clock);
		await sql`insert into strategy_battle_rounds (id, starts_at, ends_at, status) values (${live}, ${new Date(Date.UTC(2026, 11, 5)).toISOString()}, ${new Date(Date.UTC(2026, 11, 6)).toISOString()}, 'running')`;
		const [{ id: cara }] = await sql`insert into users (email, display_name) values ('cara@battle.test', 'Cara') returning id`;
		const rows = [
			[ada, 'Idle high', 0, 1.0, 0],
			[bob, 'Winner', 4, 1.3, 12],
			[cara, 'Same equity, calmer', 3, 1.3, 5],
		];
		for (const [userId, name, trades, equity, dd] of rows) {
			await sql`
				insert into strategy_battle_entries (round_id, user_id, name, strategy, strategy_hash, status, trade_count, equity_sol, max_drawdown_pct)
				values (${live}, ${userId}, ${name}, ${JSON.stringify(LAB_SPEC)}::jsonb, 'h', 'running', ${trades}, ${equity}, ${dd})
			`;
		}
		const res = await board('', null);
		expect(res.status).toBe(200);
		expect(res.json.round.phase).toBe('running');
		expect(res.json.entries.map((e) => [e.name, e.rank])).toEqual([['Same equity, calmer', 1], ['Winner', 2], ['Idle high', 3]]);
		expect(res.json.entries[0].roi_pct).toBe(30);
		expect(res.json.mine).toEqual([]);
		expect(res.json.viewer).toEqual({ signed_in: false });
	});
});
