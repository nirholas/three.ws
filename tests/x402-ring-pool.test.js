// Tests for the x402 ring PAYER POOL config and claim floors (api/_lib/x402/pool.js)
// and the SPL amount decoder the wallet readers share. The pool funder was
// removed with the synthetic_activity closure; pool wallets are only drained now.
// Pure logic only; no DB, no chain, no network.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import { ringPoolEnabled, ringPoolTargetSize, ringPoolMaxGenerate } from '../api/_lib/x402/pool.js';
import { tokenAmountFromAccountData } from '../api/_lib/x402/fresh-workers/chain.js';

describe('ring pool config gates', () => {
	const saved = {};
	beforeEach(() => { for (const k of ['X402_RING_POOL_ENABLED', 'X402_RING_POOL_SIZE', 'X402_RING_POOL_MAX_GENERATE']) saved[k] = process.env[k]; });
	afterEach(() => { for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

	it('is disabled by default and only "true" enables it', () => {
		delete process.env.X402_RING_POOL_ENABLED;
		expect(ringPoolEnabled()).toBe(false);
		process.env.X402_RING_POOL_ENABLED = '1';
		expect(ringPoolEnabled()).toBe(false);
		process.env.X402_RING_POOL_ENABLED = 'TRUE';
		expect(ringPoolEnabled()).toBe(true);
	});

	it('parses target size, rejecting junk and negatives', () => {
		delete process.env.X402_RING_POOL_SIZE;
		expect(ringPoolTargetSize()).toBe(0);
		process.env.X402_RING_POOL_SIZE = '750';
		expect(ringPoolTargetSize()).toBe(750);
		process.env.X402_RING_POOL_SIZE = '-5';
		expect(ringPoolTargetSize()).toBe(0);
		process.env.X402_RING_POOL_SIZE = 'abc';
		expect(ringPoolTargetSize()).toBe(0);
	});

	it('caps a single generate call (default 2000)', () => {
		delete process.env.X402_RING_POOL_MAX_GENERATE;
		expect(ringPoolMaxGenerate()).toBe(2000);
		process.env.X402_RING_POOL_MAX_GENERATE = '500';
		expect(ringPoolMaxGenerate()).toBe(500);
	});
});

describe('SPL token amount decode', () => {
	it('reads the u64 amount at byte offset 64, little-endian', () => {
		const data = Buffer.alloc(165); // SPL token account size
		data.writeBigUInt64LE(1_234_567n, 64);
		expect(tokenAmountFromAccountData(data)).toBe(1_234_567n);
	});
	it('treats a too-short / missing buffer as zero', () => {
		expect(tokenAmountFromAccountData(null)).toBe(0n);
		expect(tokenAmountFromAccountData(Buffer.alloc(10))).toBe(0n);
	});
});

// ── Claim floors (2026-09-22) ─────────────────────────────────────────────────
// The claim only hands out wallets whose recorded balances cover the call.

import { poolClaimFloors, CLAIM_FEE_ESTIMATE_LAMPORTS } from '../api/_lib/x402/pool.js';

describe('claim floors', () => {
	const keys = ['X402_RING_POOL_CLAIM_MIN_SOL_LAMPORTS', 'X402_RING_POOL_BALANCE_MAX_AGE_MINUTES', 'X402_SPONSOR_SOL_FLOOR_LAMPORTS'];
	const saved = {};
	beforeEach(() => { for (const k of keys) saved[k] = process.env[k]; });
	afterEach(() => { for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

	it('defaults to a few settles of SOL and a 30-minute freshness window', () => {
		for (const k of keys) delete process.env[k];
		expect(poolClaimFloors()).toEqual({ minSolLamports: 20_000, maxBalanceAgeMinutes: 30 });
		expect(poolClaimFloors().minSolLamports).toBeGreaterThan(CLAIM_FEE_ESTIMATE_LAMPORTS);
	});

	it('honors env overrides and never accepts a zero-minute window', () => {
		process.env.X402_RING_POOL_CLAIM_MIN_SOL_LAMPORTS = '50000';
		process.env.X402_RING_POOL_BALANCE_MAX_AGE_MINUTES = '0';
		process.env.X402_SPONSOR_SOL_FLOOR_LAMPORTS = '2000000';
		expect(poolClaimFloors()).toEqual({ minSolLamports: 50_000, maxBalanceAgeMinutes: 1 });
	});
});
