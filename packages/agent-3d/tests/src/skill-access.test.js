// Unit tests for the runtime skill-access checkers.
//
// `fromAgentDetail`, `remoteCheck`, and `autoBuying` decide whether a skill
// invocation is allowed. The runtime calls them in `_dispatchTool` for every
// skill-provided tool (built-ins are exempt — see runtime.test.js gate suite).

import { describe, it, expect, vi } from 'vitest';

import {
	PaymentRequiredError,
	alwaysAllow,
	fromAgentDetail,
	remoteCheck,
	autoBuying,
} from '../../src/runtime/skill-access.js';

// ── PaymentRequiredError ─────────────────────────────────────────────────────

describe('PaymentRequiredError', () => {
	it('captures the payload and exposes a `payment_required` code', () => {
		const e = new PaymentRequiredError({
			skill: 'premium',
			price: { amount: '1000000', currency_mint: 'EPjF', chain: 'solana' },
		});
		expect(e.code).toBe('payment_required');
		expect(e.payload.skill).toBe('premium');
		expect(e.payload.price.amount).toBe('1000000');
		expect(e.message).toContain('premium');
	});
});

// ── alwaysAllow ──────────────────────────────────────────────────────────────

describe('alwaysAllow', () => {
	it('returns a function that allows every skill', async () => {
		const check = alwaysAllow();
		expect(await check('any_skill')).toEqual({ allowed: true });
		expect(await check('another')).toEqual({ allowed: true });
	});
});

// ── fromAgentDetail ──────────────────────────────────────────────────────────

describe('fromAgentDetail', () => {
	const agent = {
		skill_prices: {
			premium: { amount: '1000000', currency_mint: 'EPjF', chain: 'solana' },
			plus:    { amount: '500000',  currency_mint: 'EPjF' /* defaults to solana */ },
		},
		purchased_skills: ['plus'],
	};

	it('allows free skills (not in skill_prices)', async () => {
		const check = fromAgentDetail(agent);
		expect(await check('free_skill')).toEqual({ allowed: true });
	});

	it('allows priced skills the user has purchased', async () => {
		const check = fromAgentDetail(agent);
		expect(await check('plus')).toEqual({ allowed: true });
	});

	it('denies priced skills the user has not purchased, returning price + skill name', async () => {
		const check = fromAgentDetail(agent);
		const result = await check('premium');
		expect(result.allowed).toBe(false);
		expect(result.skill).toBe('premium');
		expect(result.price).toEqual({
			amount: '1000000',
			currency_mint: 'EPjF',
			chain: 'solana',
		});
		expect(result.message).toContain('premium');
	});

	it('defaults missing chain to solana', async () => {
		const check = fromAgentDetail(agent);
		const result = await check('plus');
		expect(result).toEqual({ allowed: true }); // because purchased
		// flip purchased flag to verify chain default
		const check2 = fromAgentDetail({ ...agent, purchased_skills: [] });
		const r2 = await check2('plus');
		expect(r2.price.chain).toBe('solana');
	});

	it('handles missing skill_prices/purchased_skills gracefully', async () => {
		const empty = fromAgentDetail({});
		expect(await empty('whatever')).toEqual({ allowed: true });
	});
});

// ── remoteCheck ──────────────────────────────────────────────────────────────

describe('remoteCheck', () => {
	it('allows when /check-skill-access returns has_access: true', async () => {
		const fetchImpl = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ has_access: true }),
		});
		const check = remoteCheck({ agentId: 'agent-1', fetchImpl });
		expect(await check('skill-x')).toEqual({ allowed: true });

		expect(fetchImpl).toHaveBeenCalledWith(
			expect.stringContaining('agent_id=agent-1'),
			expect.objectContaining({ credentials: 'include' }),
		);
	});

	it('denies with skill name + message when has_access is false', async () => {
		const fetchImpl = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => ({ has_access: false }),
		});
		const check = remoteCheck({ agentId: 'agent-1', fetchImpl });
		const result = await check('skill-x');
		expect(result.allowed).toBe(false);
		expect(result.skill).toBe('skill-x');
	});

	it('fails open (allowed:true) on network error so transient issues do not block use', async () => {
		const fetchImpl = vi.fn().mockRejectedValue(new Error('ENETUNREACH'));
		const check = remoteCheck({ agentId: 'agent-1', fetchImpl });
		expect(await check('skill-x')).toEqual({ allowed: true });
	});

	it('treats non-ok HTTP as allowed (anonymous user, skill not for sale)', async () => {
		const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 401 });
		const check = remoteCheck({ agentId: 'agent-1', fetchImpl });
		expect(await check('skill-x')).toEqual({ allowed: true });
	});
});

// ── autoBuying ───────────────────────────────────────────────────────────────

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const THREE = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

describe('autoBuying', () => {
	const reply = (body, status = 200) => ({
		ok: status < 400,
		status,
		json: async () => body,
	});

	// A server that says the skill is unowned, lists `price` for it, and answers
	// the purchase with `purchase`.
	function server({ owned = false, price, prices, purchase } = {}) {
		return vi.fn(async (url) => {
			if (url.includes('/check-skill-access')) return reply({ has_access: owned });
			if (url === '/api/agents/seller/skill-access') {
				return prices || reply({ data: { skill_prices: price ? { paid_tool: price } : {} } });
			}
			return purchase || reply({ data: { status: 'confirmed', tx_signature: 'sig' } });
		});
	}
	const purchases = (fetchImpl) =>
		fetchImpl.mock.calls.filter(([url]) => url === '/api/marketplace/purchase-as-agent');
	const buying = (fetchImpl, maxPrice = { amount: '1000000', currency_mint: USDC }) =>
		autoBuying({ buyerAgentId: 'buyer', sellerAgentId: 'seller', maxPrice, fetchImpl });

	const price = { amount: '1000000', currency_mint: USDC, chain: 'solana' };

	it.each([
		['missing', undefined],
		['without an amount', { currency_mint: USDC }],
		['without a token', { amount: '1000000' }],
		['not in whole atomic units', { amount: '1.5', currency_mint: USDC }],
		['negative', { amount: -1, currency_mint: USDC }],
		['infinite', { amount: Infinity, currency_mint: USDC }],
	])('refuses to be built when maxPrice is %s', (_label, maxPrice) => {
		expect(() =>
			autoBuying({ buyerAgentId: 'buyer', sellerAgentId: 'seller', maxPrice, fetchImpl: vi.fn() }),
		).toThrow(/maxPrice/);
	});

	it('allows when buyer already owns the skill (skips purchase)', async () => {
		const fetchImpl = server({ owned: true });
		expect(await buying(fetchImpl)('paid_tool')).toEqual({ allowed: true });
		expect(fetchImpl).toHaveBeenCalledTimes(1); // only the access check
	});

	it('reads the price, then purchases when it is within the maximum', async () => {
		const fetchImpl = server({ price });
		const result = await buying(fetchImpl)('paid_tool');
		expect(result.allowed).toBe(true);
		expect(result.autoPurchased).toBe(true);

		const [, priceCall, purchaseCall] = fetchImpl.mock.calls;
		expect(priceCall[0]).toBe('/api/agents/seller/skill-access');
		expect(purchaseCall[0]).toBe('/api/marketplace/purchase-as-agent');
		expect(purchaseCall[1].method).toBe('POST');
		const sentBody = JSON.parse(purchaseCall[1].body);
		expect(sentBody).toEqual({
			buyer_agent_id: 'buyer',
			seller_agent_id: 'seller',
			skill: 'paid_tool',
		});
	});

	it('does not purchase above the maximum, and reports the price', async () => {
		const fetchImpl = server({ price: { ...price, amount: '1000001' } });
		const result = await buying(fetchImpl)('paid_tool');
		expect(result.allowed).toBe(false);
		expect(result.price).toEqual({ ...price, amount: '1000001' });
		expect(result.message).toContain('above the maximum');
		expect(purchases(fetchImpl)).toHaveLength(0);
	});

	it('does not purchase when the price is in another token', async () => {
		const fetchImpl = server({ price: { ...price, amount: '1', currency_mint: THREE } });
		const result = await buying(fetchImpl)('paid_tool');
		expect(result.allowed).toBe(false);
		expect(result.message).toContain(THREE);
		expect(purchases(fetchImpl)).toHaveLength(0);
	});

	it.each([
		['lists no price for the skill', {}],
		['lists a price without an amount', { price: { currency_mint: USDC } }],
		['lists an amount that is not a whole number', { price: { ...price, amount: '0.5' } }],
		['lists a price without a token', { price: { amount: '1' } }],
		['answers the price request with an error', { prices: reply({}, 500) }],
		['answers the price request with something else', { prices: reply(null) }],
	])('does not purchase when the server %s', async (_label, options) => {
		const fetchImpl = server(options);
		const result = await buying(fetchImpl)('paid_tool');
		expect(result.allowed).toBe(false);
		expect(result.skill).toBe('paid_tool');
		expect(result.message).toContain('no price');
		expect(purchases(fetchImpl)).toHaveLength(0);
	});

	it('does not purchase when the price request fails', async () => {
		const answer = server({ price });
		const fetchImpl = vi.fn(async (url) => {
			if (url.startsWith('/api/agents/')) throw new Error('ENETUNREACH');
			return answer(url);
		});
		const result = await buying(fetchImpl)('paid_tool');
		expect(result.allowed).toBe(false);
		expect(purchases(fetchImpl)).toHaveLength(0);
	});

	it('respects already_owned response from purchase endpoint (no autoPurchased flag)', async () => {
		const fetchImpl = server({
			price,
			purchase: reply({ data: { already_owned: true, tx_signature: 'old' } }),
		});
		const result = await buying(fetchImpl)('paid_tool');
		expect(result).toEqual({ allowed: true, autoPurchased: false });
	});

	it('denies with descriptive message when purchase endpoint returns an error', async () => {
		const fetchImpl = server({
			price,
			purchase: reply(
				{
					error: 'no_buyer_wallet',
					error_description: 'buyer agent has no Solana wallet',
				},
				412,
			),
		});
		const result = await buying(fetchImpl)('paid_tool');
		expect(result.allowed).toBe(false);
		expect(result.skill).toBe('paid_tool');
		expect(result.message).toContain('buyer agent has no Solana wallet');
	});

	it('denies when purchase endpoint succeeds but status is not confirmed', async () => {
		const fetchImpl = server({ price, purchase: reply({ data: { status: 'pending' } }) });
		const result = await buying(fetchImpl)('paid_tool');
		expect(result.allowed).toBe(false);
	});
});
