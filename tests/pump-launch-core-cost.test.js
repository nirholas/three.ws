// The per-wallet budget scripts/pump-launch-repos.mjs funds each launch wallet
// with (scripts/lib/pump-launch-core.mjs COST).
//
// The bug this pins: the model budgeted 0.02 SOL of create rent and 0.0025 SOL
// for the fee-sharing config. Mainnet says otherwise. Of the 943,272 pump.fun
// fee-sharing configs on chain on 2026-12-10, every one created since
// SIMD-0437 step 3 (2026-12-09) holds exactly 2,966,400 lamports, the rent of a
// 1,024-byte account at 2,575 lamports per byte, so the config line was short.
// The create line overstated a create_v2 by about 6x: its three accounts are
// the mint, the 206-byte bonding curve and the curve's 170-byte token account,
// which agent-token-plan.js already sizes for the launch quote.

import { describe, it, expect } from 'vitest';
import { COST, makeConfig } from '../scripts/lib/pump-launch-core.mjs';
import { PUMP_CREATE_V2_SPACE } from '../api/_lib/agent-token-plan.js';
import { rentLamports } from '../api/_lib/solana/rent.js';

const sol = (l) => l / 1e9;

describe('pump-launch-core COST', () => {
	it('prices the fee-sharing config at the 1,024-byte rent mainnet charges', () => {
		expect(COST.feeConfigRent).toBe(sol(2_966_400));
	});

	it('prices the create at the create_v2 accounts the launch quote uses', () => {
		const expected = rentLamports(PUMP_CREATE_V2_SPACE.mint)
			+ rentLamports(PUMP_CREATE_V2_SPACE.bondingCurve)
			+ rentLamports(PUMP_CREATE_V2_SPACE.tokenAccount);
		expect(COST.create).toBeCloseTo(sol(expected), 12);
	});

	it('funds a launch-only wallet with the real per-coin cost plus the buffer', () => {
		const cfg = makeConfig({ devBuySol: 0 });
		const perCoin = COST.create + COST.feeConfigRent + COST.txFees;
		expect(cfg.perCoinSol).toBeCloseTo(perCoin, 12);
		expect(cfg.fundPerWalletSol).toBeCloseTo(0.011, 9);
	});

	it('adds the creator token account a dev buy opens', () => {
		const cfg = makeConfig({ devBuySol: 0.01 });
		expect(cfg.perCoinSol).toBeCloseTo(COST.create + COST.feeConfigRent + COST.txFees + sol(rentLamports(170)) + 0.01, 12);
	});
});
