// An agent buying a skill or asset on its own (purchase-as-agent, buy-asset
// with agent_id) paid whatever the seller's price row said at that moment, in
// whatever token it named, and none of the agent's spend policy ran: no freeze,
// no per-transaction or daily limit, no policy rules, no anomaly guard. A seller
// could reprice a skill to the buyer agent's whole balance mid-run.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({ price: 1, enforced: [], enforceThrows: null }));

vi.mock('../api/_lib/balances.js', () => ({ solanaMintUsdPrice: vi.fn(async () => h.price) }));
vi.mock('../api/_lib/agent-trade-guards.js', () => {
	class SpendLimitError extends Error {
		constructor(code, message) {
			super(message);
			this.code = code;
			this.status = 403;
		}
	}
	return {
		SpendLimitError,
		getSpendLimits: (meta) => ({ per_tx_usd: meta?.spend_limits?.per_tx_usd ?? null }),
		enforceSpendLimit: vi.fn(async (args) => {
			h.enforced.push(args);
			if (h.enforceThrows) throw new SpendLimitError(h.enforceThrows, 'blocked by policy');
		}),
	};
});

const { guardAutonomousPurchase, DEFAULT_AUTONOMOUS_MAX_USD, PRICE_SETTLE_MS } = await import('../api/_lib/autonomous-purchase-guard.js');

const NOW = Date.UTC(2026, 11, 14, 12, 0, 0);
const OLD = new Date(NOW - PRICE_SETTLE_MS - 60_000).toISOString();
const base = (over = {}) => ({
	agentId: 'agent-1',
	userId: 'user-1',
	meta: {},
	mint: 'MintAAAA',
	amountAtomics: '5000000',
	decimals: 6,
	priceUpdatedAt: OLD,
	destination: 'SellerPayout111',
	now: NOW,
	...over,
});

beforeEach(() => {
	h.price = 1;
	h.enforced.length = 0;
	h.enforceThrows = null;
});

describe('guardAutonomousPurchase', () => {
	it('allows a settled, priced purchase within limits and runs the agent spend policy on it', async () => {
		const out = await guardAutonomousPurchase(base());
		expect(out.usd).toBeCloseTo(5);
		expect(h.enforced).toHaveLength(1);
		expect(h.enforced[0]).toMatchObject({ agentId: 'agent-1', userId: 'user-1', category: 'x402', usdValue: 5, asset: 'MintAAAA', destination: 'SellerPayout111' });
	});

	it('refuses a price the seller changed moments ago', async () => {
		await expect(guardAutonomousPurchase(base({ priceUpdatedAt: new Date(NOW - 60_000).toISOString() }))).rejects.toMatchObject({ status: 409, code: 'price_recently_changed' });
		expect(h.enforced).toHaveLength(0);
	});

	it('refuses a token it cannot price, since no USD limit could apply', async () => {
		h.price = 0;
		await expect(guardAutonomousPurchase(base())).rejects.toMatchObject({ status: 409, code: 'unpriced_token' });
	});

	it('caps an agent with no per-transaction limit at the default ceiling', async () => {
		h.price = 1;
		const overDefault = String(BigInt(Math.round((DEFAULT_AUTONOMOUS_MAX_USD + 1) * 1e6)));
		await expect(guardAutonomousPurchase(base({ amountAtomics: overDefault }))).rejects.toMatchObject({ status: 402, code: 'autonomous_purchase_over_limit' });
	});

	it("uses the owner's own per-transaction limit instead of the default when set", async () => {
		const meta = { spend_limits: { per_tx_usd: 100 } };
		const amount = String(BigInt(60 * 1e6));
		expect((await guardAutonomousPurchase(base({ meta, amountAtomics: amount }))).usd).toBeCloseTo(60);
	});

	it('passes the spend policy refusal through (freeze, daily cap, rules, anomaly)', async () => {
		h.enforceThrows = 'wallet_frozen';
		await expect(guardAutonomousPurchase(base())).rejects.toMatchObject({ code: 'wallet_frozen' });
	});
});

describe('both autonomous purchase routes use the guard', () => {
	it('purchase-as-agent and buy-asset call guardAutonomousPurchase', async () => {
		const { readFileSync } = await import('node:fs');
		for (const f of ['api/marketplace/purchase-as-agent.js', 'api/marketplace/buy-asset.js']) {
			const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
			expect(src, f).toMatch(/await guardAutonomousPurchase\(/);
			expect(src, f).toMatch(/updated_at/);
		}
	});
});
