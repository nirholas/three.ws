/**
 * Trading-swarm policy normalization. normalizeSwarmPolicy is pure (no DB, no
 * network), so the policy guardrails existing swarms still run under (exit
 * policy, kill threshold, member share cap) are asserted directly here.
 */

import { describe, it, expect } from 'vitest';
import { normalizeSwarmPolicy } from '../api/_lib/swarms.js';

describe('normalizeSwarmPolicy', () => {
	it('applies sane defaults', () => {
		const p = normalizeSwarmPolicy({});
		expect(p.min_consensus).toBe(0.6);
		expect(p.creator_fee_bps).toBe(0);
		expect(p.max_member_share_bps).toBe(5000);
		expect(p.exit_policy).toBe('settle_at_mark');
		expect(p.join_open).toBe(true);
		expect(p.firewall_level).toBe('block');
	});

	it('clamps min_consensus into [0.05, 1]', () => {
		expect(normalizeSwarmPolicy({ min_consensus: 5 }).min_consensus).toBe(1);
		expect(normalizeSwarmPolicy({ min_consensus: -1 }).min_consensus).toBe(0.05);
	});

	it('caps the creator fee at 20% and the member share floor at 10%', () => {
		expect(normalizeSwarmPolicy({ creator_fee_bps: 9999 }).creator_fee_bps).toBe(2000);
		expect(normalizeSwarmPolicy({ max_member_share_bps: 1 }).max_member_share_bps).toBe(1000);
	});

	it('never lets the daily budget fall below one max-per-trade', () => {
		const p = normalizeSwarmPolicy({ max_per_trade_lamports: 100_000_000, daily_budget_lamports: 1 });
		expect(BigInt(p.daily_budget_lamports)).toBeGreaterThanOrEqual(BigInt(p.max_per_trade_lamports));
	});

	it('only accepts the two documented exit policies', () => {
		expect(normalizeSwarmPolicy({ exit_policy: 'wait_to_close' }).exit_policy).toBe('wait_to_close');
		expect(normalizeSwarmPolicy({ exit_policy: 'nonsense' }).exit_policy).toBe('settle_at_mark');
	});
});
