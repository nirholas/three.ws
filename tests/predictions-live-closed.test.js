// Live prediction orders are a closed product (predictions_live): buying outcome
// shares and enabling live decisions answer 451 product_closed. Selling,
// redeeming and switching back to shadow stay open. The database and venue are
// mocked at their edges.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const AGENT = '11111111-1111-4111-8111-111111111111';
const state = { meta: {}, wrote: [] };

vi.mock('../api/_lib/db.js', () => {
	const sql = (strings, ...vals) => {
		const text = strings.join('?');
		if (/UPDATE agent_identities/.test(text)) state.wrote.push(vals);
		if (/FROM agent_identities/.test(text)) return Promise.resolve([{ id: AGENT, user_id: 'u1', name: 'T', meta: state.meta }]);
		return Promise.resolve([]);
	};
	return { sql };
});
vi.mock('../api/_lib/audit.js', () => ({ logAudit: vi.fn() }));
vi.mock('../api/_lib/agent-wallet.js', () => ({
	ensureAgentWallet: async () => ({ address: 'Wallet1111111111111111111111111111111111111' }),
	recoverSolanaAgentKeypair: vi.fn(),
	getSolanaAddressBalances: async () => ({ usdc: 100, sol: 1 }),
}));

const venue = {
	id: 'fake',
	getMarket: vi.fn(async () => ({ id: 'M', tradable: true, outcomes: [{ side: 'yes', buy_price: 0.4, label: 'Yes' }] })),
	listPositions: vi.fn(async () => []),
	getOrderbook: vi.fn(async () => ({ yes_bids: [], no_bids: [] })),
	buildOpenOrder: vi.fn(),
};
vi.mock('../api/_lib/predictions/index.js', async (orig) => ({ ...(await orig()), getVenue: () => venue }));

const engine = await import('../api/_lib/predictions/engine.js');
const shadow = await import('../api/_lib/predictions/shadow.js');

const closed = { status: 451, code: 'product_closed', product: 'predictions_live' };

beforeEach(() => {
	state.meta = {};
	state.wrote = [];
	venue.buildOpenOrder.mockClear();
});

describe('predictions_live closure: entries refused', () => {
	it('refuses a live buy preview', async () => {
		await expect(engine.previewOpen({ agentId: AGENT, userId: 'u1', marketId: 'M', side: 'yes', stakeUsd: 5 })).rejects.toMatchObject(closed);
	});

	it('refuses executing a live buy and builds nothing', async () => {
		await expect(engine.executeOpen({ agentId: AGENT, userId: 'u1', previewId: 'p', confirm: true })).rejects.toMatchObject(closed);
		expect(venue.buildOpenOrder).not.toHaveBeenCalled();
	});

	it('refuses enabling live decisions and writes nothing', async () => {
		await expect(shadow.setStrategy({ agentId: AGENT, userId: 'u1', patch: { mode: 'live' }, ownerSession: true })).rejects.toMatchObject(closed);
		expect(state.wrote).toHaveLength(0);
	});

	it('describeError maps the refusal to a 451', async () => {
		const err = await engine.previewOpen({ agentId: AGENT, userId: 'u1', marketId: 'M', side: 'yes', stakeUsd: 5 }).catch((e) => e);
		expect(engine.describeError(err)).toMatchObject({ status: 451, code: 'product_closed' });
	});

	it('treats a stored live strategy as shadow and previews no order', async () => {
		expect(shadow.getStrategy({ prediction_strategy: { mode: 'live' } }).mode).toBe('shadow');
		state.meta = { prediction_strategy: { mode: 'live' } };
		const out = await shadow.submitIntent({ agentId: AGENT, userId: 'u1', intent: { market_id: 'M', side: 'yes', stake_usd: 5 } }).catch((e) => e);
		expect(out.mode ?? out.code).not.toBe('live');
		expect(venue.buildOpenOrder).not.toHaveBeenCalled();
	});
});

describe('predictions_live closure: exits stay open', () => {
	it('lets the owner switch back to shadow', async () => {
		state.meta = { prediction_strategy: { mode: 'live' } };
		const out = await shadow.setStrategy({ agentId: AGENT, userId: 'u1', patch: { mode: 'shadow' }, ownerSession: true });
		expect(out.mode).toBe('shadow');
		expect(state.wrote).toHaveLength(1);
	});

	it('does not refuse a sell preview', async () => {
		const err = await engine.previewClose({ agentId: AGENT, userId: 'u1', positionId: 'x' }).catch((e) => e);
		expect(err.code).toBe('position_not_found');
	});

	it('does not refuse a redeem preview', async () => {
		const err = await engine.previewRedeem({ agentId: AGENT, userId: 'u1', positionId: 'x' }).catch((e) => e);
		expect(err.code).not.toBe('product_closed');
	});
});
