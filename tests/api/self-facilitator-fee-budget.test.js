// The platform's self-hosted facilitator must run with a sponsor fee budget.
//
// The package's budget (packages/x402-server/src/facilitator/guards.js) charges
// every broadcast, including settles that simulated clean and then failed on
// chain. The platform fee meter counts only successful settles from platform
// wallets, so without the budget N concurrent transfers from one source that
// holds the amount once all broadcast, N-1 fail, and the sponsor pays every fee
// (run C audit, fixed by run E). The adapter never configured it.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const ORIGINAL = { ...process.env };
// The adapter pulls in the Solana stack; a cold import can take a while.
const SLOW = 90_000;

async function loadAdapter() {
	vi.resetModules();
	return import('../../api/_lib/x402/self-facilitator.js');
}

describe('self-facilitator sponsor fee budget', () => {
	beforeEach(() => {
		delete process.env.X402_SELF_FAC_FEE_BUDGET_LAMPORTS;
		delete process.env.X402_SELF_FAC_FEE_BUDGET_WINDOW_MS;
	});
	afterEach(() => {
		process.env = { ...ORIGINAL };
	});

	it('is on by default at 1 SOL per 24 hours', async () => {
		const { sponsorFeeBudget } = await loadAdapter();
		const budget = sponsorFeeBudget();
		expect(budget).toBeTruthy();
		expect(budget.lamports).toBe(1_000_000_000);
		expect(budget.windowMs).toBe(24 * 3600_000);
		expect(budget.used()).toBe(0);
	}, SLOW);

	it('follows the operator override', async () => {
		process.env.X402_SELF_FAC_FEE_BUDGET_LAMPORTS = '250000000';
		process.env.X402_SELF_FAC_FEE_BUDGET_WINDOW_MS = '3600000';
		const { sponsorFeeBudget } = await loadAdapter();
		expect(sponsorFeeBudget().lamports).toBe(250_000_000);
		expect(sponsorFeeBudget().windowMs).toBe(3_600_000);
	}, SLOW);

	it('can be turned off explicitly with 0', async () => {
		process.env.X402_SELF_FAC_FEE_BUDGET_LAMPORTS = '0';
		const { sponsorFeeBudget } = await loadAdapter();
		expect(sponsorFeeBudget()).toBeNull();
	}, SLOW);
});
