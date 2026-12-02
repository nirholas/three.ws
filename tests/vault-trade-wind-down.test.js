// Vaults are closed to new money (api/_lib/closed-products.js), so the trade
// executor only ever sells: it turns a vault's positions back into USDC that
// backers can redeem. A buy is refused before the vault or its key is touched,
// and a sell must work while the vault is paused or closing (that is exactly
// when an owner winds down), refusing only a vault that is already closed.

import { beforeEach, describe, expect, it, vi } from 'vitest';

const VAULT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

const state = vi.hoisted(() => ({ vault: null, loads: 0, quotes: [] }));

vi.mock('../api/_lib/vault-store.js', () => ({
	getVaultWithSecret: vi.fn(async () => {
		state.loads += 1;
		return state.vault;
	}),
	getOpenPositions: vi.fn(async () => []),
	getDailyTradeSpend: vi.fn(async () => 0n),
	claimVaultBuyBudget: vi.fn(async () => ({ ok: true, claimId: 1 })),
	recordVaultEvent: vi.fn(async () => 1),
	updateVaultEvent: vi.fn(async () => {}),
	applyVaultShareDelta: vi.fn(async () => {}),
	setVaultStatus: vi.fn(async () => ({})),
	upsertPosition: vi.fn(async () => {}),
	reducePosition: vi.fn(async () => {}),
}));

vi.mock('../api/_lib/vault-wallet.js', () => ({
	recoverVaultKeypair: vi.fn(async () => {
		throw new Error('the key must not be touched in this test');
	}),
	computeVaultNav: vi.fn(async () => ({ navAtomics: 0n, priced: true, positions: [] })),
	readVaultUsdcAtomics: vi.fn(async () => 0n),
	hasSolHeadroom: vi.fn(async () => true),
}));

vi.mock('../api/_lib/vault-jupiter.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		quoteBuy: vi.fn(async () => {
			throw new Error('a buy must never be priced');
		}),
		quoteSell: vi.fn(async (args) => {
			state.quotes.push(args);
			throw Object.assign(new Error('no route'), { code: 'no_route' });
		}),
	};
});

vi.mock('../api/_lib/agent-pumpfun.js', () => ({
	solanaConnection: () => ({
		getAccountInfo: async () => null,
		getTokenAccountBalance: async () => ({ value: { amount: '5000' } }),
	}),
}));

vi.mock('@solana/spl-token', async (importActual) => {
	const actual = await importActual();
	return { ...actual, getMint: async () => ({ decimals: 6 }) };
});

const { vaultTrade } = await import('../api/_lib/vault-trade.js');

function vault(status) {
	return {
		id: VAULT_ID,
		owner_user_id: USER,
		network: 'mainnet',
		status,
		vault_address: 'So11111111111111111111111111111111111111112',
		encrypted_secret: 'enc',
		max_per_trade_atomics: '5000000',
		daily_budget_atomics: '50000000',
	};
}

const sell = () =>
	vaultTrade({ vaultId: VAULT_ID, userId: USER, side: 'sell', mint: MINT, amountRaw: 'max', slippageBps: 100, idempotencyKey: 'k' });

beforeEach(() => {
	state.loads = 0;
	state.quotes.length = 0;
	state.vault = vault('open');
});

describe('vault trade executor during the wind-down', () => {
	it('refuses a buy as a closed product without loading the vault', async () => {
		const r = await vaultTrade({ vaultId: VAULT_ID, userId: USER, side: 'buy', mint: MINT, usdcInAtomics: 1_000_000n, slippageBps: 100, idempotencyKey: 'k' });
		expect(r.status).toBe('blocked');
		expect(r.code).toBe('product_closed');
		expect(r.message).toMatch(/no longer offers/);
		expect(state.loads).toBe(0);
	});

	it.each(['open', 'paused', 'closing'])('lets the owner sell back to cash while the vault is %s', async (status) => {
		state.vault = vault(status);
		const r = await sell();
		// The quote is reached (and the stubbed router has no route), so the status
		// check let the sell through.
		expect(r.code).toBe('no_route');
		expect(state.quotes).toHaveLength(1);
		expect(state.quotes[0]).toMatchObject({ mint: MINT, amountRaw: 5000n });
	});

	it('refuses a sell on a vault that is already closed', async () => {
		state.vault = vault('closed');
		const r = await sell();
		expect(r.code).toBe('vault_not_open');
		expect(state.quotes).toHaveLength(0);
	});
});
