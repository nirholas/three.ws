// Holder rewards and draws are a closed product (api/_lib/closed-products.js):
// paying coin holders a share of revenue, or a prize drawn among holders, makes a
// coin look like an investment. Every way in must refuse and every old code path
// that sent holders value must be gone:
//   - a reinvest rule with a holder_rewards leg cannot be created, edited or confirmed
//   - an existing rule that still has one skips that leg and never sends
//   - the run-coin-cycle and run-coin-payouts crons answer closed and touch nothing
//   - the lottery, reflection and airdrop code no longer exists

import { existsSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ rule: null, legUpdates: [], statements: [], transfers: 0 }));

vi.mock('../api/_lib/db.js', () => {
	const sql = (strings, ...values) => {
		const text = strings.join('?').replace(/\s+/g, ' ');
		state.statements.push(text);
		const run = () => {
			if (/from agent_identities where id/.test(text)) return [{ id: 'a', user_id: 'u1', name: 'Agent', meta: {} }];
			if (/from revenue_reinvest_rules where id/.test(text)) return state.rule ? [state.rule] : [];
			if (/insert into revenue_reinvest_rules/.test(text)) return [{ ...state.rule }];
			if (/from revenue_ledger_entries/.test(text)) return [{ kind: 'revenue', usd: 100, n: 1 }];
			if (/from revenue_reinvest_legs l join/.test(text)) return [{ usd: 0 }];
			if (/insert into revenue_reinvest_runs/.test(text)) return [{ id: 'run1', rule_id: state.rule.id }];
			if (/insert into revenue_reinvest_legs/.test(text)) return [{ id: 'leg1', kind: values[2], capped_usd: values[5] }];
			if (/update revenue_reinvest_legs set status/.test(text)) {
				state.legUpdates.push(values[0]);
				return [{ id: 'leg1', status: values[0], capped_usd: 10 }];
			}
			if (/update revenue_reinvest_runs set status/.test(text)) return [{ id: 'run1', status: values[0] }];
			if (/update revenue_reinvest_rules/.test(text)) return [{ ...state.rule }];
			return [];
		};
		return { text, then: (ok, bad) => Promise.resolve().then(run).then(ok, bad) };
	};
	return { sql, isDbUnavailableError: () => false, isDbCapacityError: () => false };
});
vi.mock('../api/_lib/notify.js', () => ({ insertNotification: vi.fn() }));
vi.mock('../api/_lib/trader-stats.js', () => ({ cachedSolUsd: vi.fn(async () => 100) }));
vi.mock('../api/_lib/credit-deposit.js', () => ({ depositWallet: () => null }));
vi.mock('../api/_lib/agent-purchase.js', () => ({
	loadBuyerAgentKeypair: vi.fn(async () => {
		state.transfers++;
		throw new Error('the agent key must not be loaded for a closed leg');
	}),
}));
vi.mock('../api/_lib/cron-auth.js', () => ({ requireCron: vi.fn(() => true) }));
vi.mock('../api/_lib/payout-kill-switch.js', async (orig) => ({ ...(await orig()), payoutsPaused: vi.fn(async () => false) }));

process.env.COIN_DEMO_ENABLED = 'true';

const { createRule, updateRule, confirmRule, runRule } = await import('../api/_lib/revenue-reinvest.js');
const { isProductClosedError } = await import('../api/_lib/closed-products.js');
const { default: cron } = await import('../api/cron/[name].js');

const RULE = {
	id: '11111111-1111-4111-8111-111111111111',
	user_id: 'u1',
	agent_id: '22222222-2222-4222-8222-222222222222',
	name: 'Weekly reinvest',
	status: 'active',
	network: 'devnet',
	period: 'weekly',
	basis: 'revenue',
	legs: [{ kind: 'holder_rewards', pct: 20, mode: 'lottery', recipients: 3 }],
	per_run_cap_usd: '25',
	lifetime_cap_usd: '250',
	min_run_usd: '1',
	confirmed_hash: null,
	confirmed_at: null,
	active_from: new Date('2020-01-01'),
};
const BODY = { name: 'r', per_run_cap_usd: 25, lifetime_cap_usd: 250, legs: [{ kind: 'holder_rewards', pct: 20 }] };

beforeEach(() => {
	state.rule = { ...RULE };
	state.legUpdates = [];
	state.statements = [];
	state.transfers = 0;
});

async function expectClosed(promise) {
	const err = await promise.then(() => null, (e) => e);
	expect(err, 'expected a product_closed refusal').not.toBeNull();
	expect(isProductClosedError(err)).toBe(true);
	expect(err.status).toBe(451);
	expect(err.product).toBe('holder_rewards');
}

describe('reinvest rules and holder rewards', () => {
	it('refuses to create a rule with a holder_rewards leg, before any insert', async () => {
		await expectClosed(createRule({ userId: 'u1', agentId: RULE.agent_id, body: BODY }));
		expect(state.statements.some((t) => /insert into revenue_reinvest_rules/.test(t))).toBe(false);
	});

	it('refuses to save an edit that keeps a holder_rewards leg', async () => {
		await expectClosed(updateRule({ ruleId: RULE.id, userId: 'u1', body: { name: 'renamed' } }));
		expect(state.statements.some((t) => /update revenue_reinvest_rules/.test(t))).toBe(false);
	});

	it('lets an edit drop the closed leg', async () => {
		const out = await updateRule({ ruleId: RULE.id, userId: 'u1', body: { legs: [{ kind: 'buyback_burn', pct: 20 }] } });
		expect(out).toBeTruthy();
	});

	it('refuses to confirm a rule that still has a holder_rewards leg', async () => {
		await expectClosed(confirmRule({ ruleId: RULE.id, userId: 'u1', hash: 'whatever' }));
	});

	it('runs an existing rule but skips the holder_rewards leg and never loads the agent key', async () => {
		const confirmedRule = { ...RULE, confirmed_hash: null };
		const { ruleView } = await import('../api/_lib/revenue-reinvest.js');
		confirmedRule.confirmed_hash = ruleView(confirmedRule).hash;
		confirmedRule.confirmed_at = new Date('2020-01-01');
		const out = await runRule({ rule: confirmedRule, now: Date.parse('2026-12-02T00:00:00Z') });
		expect(out.legs?.map((l) => l.status)).toEqual(['skipped']);
		expect(state.legUpdates).toEqual(['skipped']);
		expect(state.transfers).toBe(0);
	});
});

describe('run-coin-cycle and run-coin-payouts', () => {
	function call(name) {
		const req = { method: 'POST', url: `/api/cron/${name}?name=${name}`, query: { name }, headers: {} };
		const res = {
			statusCode: 200, headers: {}, body: '', headersSent: false, writableEnded: false,
			setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
			getHeader(k) { return this.headers[k.toLowerCase()]; },
			end(b) { this.body = b ?? ''; this.writableEnded = true; this.headersSent = true; },
		};
		return cron(req, res).then(() => ({ status: res.statusCode, body: JSON.parse(res.body) }));
	}

	it.each(['run-coin-cycle', 'run-coin-payouts'])('%s answers closed, even with COIN_DEMO_ENABLED=true, and reads nothing', async (name) => {
		const out = await call(name);
		expect(out.status).toBe(200);
		expect(out.body).toMatchObject({ ok: true, closed: true, product: 'holder_rewards' });
		expect(state.statements.filter((t) => /coin_launches|coin_draws|coin_payouts|coin_holders/.test(t))).toEqual([]);
	});
});

describe('the reward code is gone', () => {
	it.each([
		'api/_lib/coin/distribution.js',
		'api/_lib/coin/payouts.js',
		'api/_lib/coin/randomness.js',
	])('%s is deleted', (f) => {
		expect(existsSync(new URL(`../${f}`, import.meta.url))).toBe(false);
	});

	it('coin-control no longer exports the holder split, the draw or the airdrop', async () => {
		const core = await import('../api/_lib/coin-control/core.js');
		for (const name of ['splitProRata', 'drawLottery', 'lotterySeed', 'eligibleHolders']) expect(core[name]).toBeUndefined();
		const chain = await import('../api/_lib/coin-control/chain.js');
		for (const name of ['airdropSol', 'fetchEligibleHolders', 'recentBlockhash']) expect(chain[name]).toBeUndefined();
	});

	it('the ledger no longer lists holder_rewards as a leg kind', async () => {
		const { LEG_KINDS, LEG_LABELS } = await import('../api/_lib/revenue-ledger-core.js');
		expect(LEG_KINDS).not.toContain('holder_rewards');
		expect(LEG_LABELS.holder_rewards).toBeUndefined();
	});
});
