// Staked event markets are a closed product (api/_lib/event-markets/staking):
// staking money on an outcome is a wager. The attest and stake routes refuse
// with 451 product_closed whatever EVENT_MARKETS_STAKING_ENABLED says, the gate
// can never open, and claims and refunds of existing stakes stay open.

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/_lib/event-markets/index.js', () => ({
	getMarket: vi.fn(async () => {
		throw new Error('the closed routes must refuse before any market lookup');
	}),
}));

const { stakingRoutes } = await import('../api/_lib/event-markets/staking/routes.js');
const { evaluateGate } = await import('../api/_lib/event-markets/staking/gate.js');
const { stakingConfig } = await import('../api/_lib/event-markets/staking/config.js');

const saved = { ...process.env };
afterEach(() => {
	process.env = { ...saved };
});

const routeByName = (name) => stakingRoutes().find((r) => r.name === name);

describe('staked event markets are closed', () => {
	it.each(['event_markets.staking_attest', 'event_markets.staking_stake'])(
		'%s refuses with 451 product_closed even with the env flag on',
		async (name) => {
			process.env.EVENT_MARKETS_STAKING_ENABLED = '1';
			const err = await routeByName(name)
				.handler({ req: { headers: {} }, params: { slug: 'm' }, body: { confirmed_age: true, confirmed_region: true }, principal: { userId: 'u' } })
				.then(() => null, (e) => e);
			expect(err).not.toBeNull();
			expect(err.status).toBe(451);
			expect(err.code).toBe('product_closed');
			expect(err.details.product).toBe('event_market_stakes');
		},
	);

	it('the gate stays closed whatever the env says', () => {
		process.env.EVENT_MARKETS_STAKING_ENABLED = '1';
		expect(stakingConfig().enabled).toBe(false);
		const req = { headers: { 'x-client-geo-location': 'DE' } };
		const att = { min_age: 21, country: 'DE', terms_version: '2026-10-13' };
		expect(evaluateGate({ req, attestation: att, stakesEnabled: true, agreementSigned: true })).toMatchObject({ available: false });
	});

	it('keeps the payout and record routes open', () => {
		expect(routeByName('event_markets.staking_payout')).toBeTruthy();
		expect(routeByName('event_markets.staking_record')).toBeTruthy();
	});
});
