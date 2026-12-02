import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { tokenDeltaFromMeta, lamportsToSolString, rawToUi } from '../api/_lib/coin-control/core.js';
import { normalizeRule, ruleHash, planRun, LEG_KINDS } from '../api/_lib/revenue-ledger-core.js';

describe('tokenDeltaFromMeta', () => {
	const mint = 'MintAAA';
	it('reads what the owner gained from pre/post balances', () => {
		const meta = {
			preTokenBalances: [{ mint, owner: 'Agent', uiTokenAmount: { amount: '100' } }],
			postTokenBalances: [
				{ mint, owner: 'Agent', uiTokenAmount: { amount: '1500' } },
				{ mint, owner: 'Curve', uiTokenAmount: { amount: '9' } },
				{ mint: 'Other', owner: 'Agent', uiTokenAmount: { amount: '77' } },
			],
		};
		expect(tokenDeltaFromMeta(meta, 'Agent', mint)).toBe(1400n);
	});

	it('counts a freshly opened token account (no pre balance) and never goes negative', () => {
		expect(tokenDeltaFromMeta({ preTokenBalances: [], postTokenBalances: [{ mint, owner: 'Agent', uiTokenAmount: { amount: '42' } }] }, 'Agent', mint)).toBe(42n);
		expect(tokenDeltaFromMeta({ preTokenBalances: [{ mint, owner: 'Agent', uiTokenAmount: { amount: '42' } }], postTokenBalances: [] }, 'Agent', mint)).toBe(0n);
		expect(tokenDeltaFromMeta(null, 'Agent', mint)).toBe(0n);
	});
});

describe('formatting', () => {
	it('prints lamports and raw token units exactly', () => {
		expect(lamportsToSolString(1_500_000_000n)).toBe('1.5');
		expect(lamportsToSolString(1_000_000n)).toBe('0.001');
		expect(lamportsToSolString(0n)).toBe('0');
		expect(rawToUi('123456789', 6)).toBe('123.456789');
		expect(rawToUi('1000000', 6)).toBe('1');
		expect(rawToUi('5', 0)).toBe('5');
	});
});

describe('engine legs in a rule', () => {
	const base = { per_run_cap_usd: 50, lifetime_cap_usd: 500, period: 'weekly' };

	it('accepts buyback and burn and no longer offers holder rewards', () => {
		expect(LEG_KINDS).toContain('buyback_burn');
		expect(LEG_KINDS).not.toContain('holder_rewards');
		const r = normalizeRule({ ...base, legs: [{ kind: 'buyback_burn', pct: 30 }] });
		expect(r.legs).toEqual([{ kind: 'buyback_burn', pct: 30 }]);
		expect(() => normalizeRule({ ...base, legs: [{ kind: 'holder_rewards', pct: 10 }] })).toThrow();
	});

	it('plans the new legs under the same caps', () => {
		const r = normalizeRule({ ...base, legs: [{ kind: 'buyback_burn', pct: 50 }, { kind: 'dca_own_coin', pct: 50 }] });
		const plan = planRun({ baseUsd: 1000, legs: r.legs, perRunCapUsd: 50, lifetimeCapUsd: 500, lifetimeSpentUsd: 0, minRunUsd: 1 });
		expect(plan.legs.reduce((a, l) => a + l.capped_usd, 0)).toBeCloseTo(50, 6);
	});

	it('keeps the hash of a rule confirmed before leg options existed', () => {
		const rule = { agent_id: 'a', network: 'mainnet', period: 'weekly', basis: 'revenue', per_run_cap_usd: 10, lifetime_cap_usd: 100, min_run_usd: 1, legs: [{ kind: 'model_credits', pct: 20 }, { kind: 'dca_own_coin', pct: 10 }] };
		const legacy = createHash('sha256').update(JSON.stringify({
			agent_id: 'a', network: 'mainnet', period: 'weekly', basis: 'revenue', per_run_cap_usd: 10, lifetime_cap_usd: 100, min_run_usd: 1,
			legs: [{ kind: 'dca_own_coin', pct: 10, session_id: null }, { kind: 'model_credits', pct: 20, session_id: null }],
		})).digest('hex');
		expect(ruleHash(rule)).toBe(legacy);
	});
});
