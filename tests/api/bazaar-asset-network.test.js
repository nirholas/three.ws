// A verified USDC contract is only USDC on its own network. The asset table
// used to be keyed by address alone, so a listing quoting a known USDC
// address on any network was priced as USDC. On 2026-12-14 five live listings
// quoted Solana USDC on a misspelled Solana network id that no wallet can pay
// on, and any publisher could do the same with a fake chain id to land a
// "cheapest" row on /arbitrage.

import { describe, it, expect } from 'vitest';
import { normalizeItem, filterByMaxPrice } from '../../api/_lib/x402/bazaar-client.js';
import { minUsdcAtomic } from '../../api/_lib/x402/bazaar-capability.js';

const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const SOLANA_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
// The live misspelling: "...KqWZvdp" where the real id ends "...KqZKvdp".
const MISSPELLED_SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqWZvdp';

function listing(network, asset, amount = '1000') {
	return normalizeItem(
		{ resource: 'https://svc.example.com/api/x', type: 'http', accepts: [{ network, asset, amount, payTo: 'synthetic', scheme: 'exact' }] },
		'https://fac.example.com',
	);
}

describe('USDC is bound to its network', () => {
	it('prices a verified contract on its own network, however the network is spelled', () => {
		expect(minUsdcAtomic(listing('base', BASE_USDC))).toBe(1000);
		expect(minUsdcAtomic(listing('eip155:8453', BASE_USDC))).toBe(1000);
		expect(minUsdcAtomic(listing('solana', SOLANA_USDC))).toBe(1000);
		expect(minUsdcAtomic(listing('solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', SOLANA_USDC))).toBe(1000);
		expect(listing('base', BASE_USDC).accepts[0].priceLabel).toBe('0.001 USDC');
	});

	it('does not price a USDC address quoted on another or a misspelled network', () => {
		expect(minUsdcAtomic(listing(MISSPELLED_SOLANA, SOLANA_USDC))).toBeNull();
		expect(minUsdcAtomic(listing('eip155:999999', BASE_USDC))).toBeNull();
		expect(minUsdcAtomic(listing('eip155:10', BASE_USDC))).toBeNull();
		expect(listing('eip155:999999', BASE_USDC).accepts[0].priceLabel).not.toContain('USDC');
	});

	it('matches a USDC symbol filter only on the right network', () => {
		const items = [listing('base', BASE_USDC), listing('eip155:999999', BASE_USDC)];
		expect(filterByMaxPrice(items, '5000', 'usdc')).toHaveLength(1);
	});
});
