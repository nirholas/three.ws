// Live perps are a closed product (perps_live): turning live mode on, opening or
// increasing a live position and depositing into the venue answer 451
// product_closed. Closing or reducing a position, take-profit and stop-loss on an
// existing position, withdrawals and switching live off stay open. The database,
// wallet and venue are mocked at their edges.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const AGENT = '11111111-1111-4111-8111-111111111111';
let liveOn = true;
const quote = vi.fn();

vi.mock('../api/_lib/db.js', () => {
	const sql = async () => [{ id: AGENT, user_id: 'u1', name: 'Test', meta: { perps_limits: { live_enabled: liveOn } } }];
	return { sql };
});
vi.mock('../api/_lib/agent-wallet.js', () => ({
	ensureAgentWallet: async () => ({ address: 'Wallet1111111111111111111111111111111111111' }),
	recoverSolanaAgentKeypair: vi.fn(),
	getSolanaAddressBalances: async () => ({ usdc: 100, sol: 1 }),
}));
vi.mock('../api/_lib/perps/index.js', async (orig) => {
	const real = await orig();
	const venue = {
		id: 'fake', label: 'Fake', chain: 'solana', collateral: { asset: 'USDC' }, capabilities: { order_types: ['market', 'limit', 'take_profit', 'stop_loss'] },
		accountRef: ({ wallet }) => wallet,
		getAccount: async () => ({ registered: true, equity_usd: 50, collateral_usd: 50, positions: [], orders: [], conditionals: [], authority: 'x', trader_account: 'y' }),
		getMarket: async () => ({ symbol: 'SOL', mark_price: 100, max_leverage: 10, taker_fee_rate: 0 }),
		quoteOrder: (...a) => quote(...a),
	};
	return { ...real, getVenue: () => venue };
});
vi.mock('../api/_lib/perps/limits.js', async (orig) => {
	const real = await orig();
	return { ...real, setPerpsLimits: vi.fn(async (_a, _u, patch) => ({ ...patch })) };
});

const perps = await import('../api/_lib/perps/service.js');
const { setPerpsLimits } = await import('../api/_lib/perps/limits.js');

beforeEach(() => {
	liveOn = true;
	quote.mockReset();
	setPerpsLimits.mockClear();
});

const closed = { status: 451, code: 'product_closed', product: 'perps_live' };

describe('perps_live closure: entries refused', () => {
	it('refuses turning live mode on', async () => {
		liveOn = false;
		await expect(perps.updateLimits({ agentId: AGENT, userId: 'u1', patch: { live_enabled: true } })).rejects.toMatchObject(closed);
		expect(setPerpsLimits).not.toHaveBeenCalled();
	});

	it('refuses a live deposit preview', async () => {
		await expect(perps.previewDeposit({ agentId: AGENT, userId: 'u1', mode: 'live', amountUsd: 10 })).rejects.toMatchObject(closed);
	});

	it('refuses a live order that opens or increases a position', async () => {
		quote.mockResolvedValue({ risk_increasing: true, symbol: 'SOL', size: 1 });
		await expect(
			perps.previewOrder({ agentId: AGENT, userId: 'u1', mode: 'live', symbol: 'SOL', side: 'long', type: 'market', size: 1 }),
		).rejects.toMatchObject(closed);
	});

	it('describeError maps the refusal to a 451 for REST and MCP', async () => {
		liveOn = false;
		const err = await perps.updateLimits({ agentId: AGENT, userId: 'u1', patch: { live_enabled: true } }).catch((e) => e);
		expect(perps.describeError(err)).toMatchObject({ status: 451, code: 'product_closed' });
	});
});

describe('perps_live closure: exits stay open', () => {
	it('lets the owner switch live off', async () => {
		const out = await perps.updateLimits({ agentId: AGENT, userId: 'u1', patch: { live_enabled: false } });
		expect(setPerpsLimits).toHaveBeenCalled();
		expect(out.limits.live_enabled).toBe(false);
	});

	it('does not refuse a live order that only reduces the position', async () => {
		quote.mockResolvedValue({ risk_increasing: false, symbol: 'SOL', size: 1, account_leverage_after: 1, market_max_leverage: 10, position_after: { notional_usd: 0 } });
		const err = await perps
			.previewOrder({ agentId: AGENT, userId: 'u1', mode: 'live', symbol: 'SOL', side: 'short', type: 'market', size: 1, reduceOnly: true })
			.catch((e) => e);
		expect(err?.code).not.toBe('product_closed');
	});
});
