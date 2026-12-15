// Network ids on normalized bazaar listings. CAIP-2 references are
// case-sensitive (Solana's is a base58 genesis hash), and the client used to
// lowercase the whole id, so Solana mainnet showed up under two spellings in
// one catalog depending on whether the facilitator sent "solana" or the full
// CAIP-2 id. Live catalogs on 2026-12-14 carried both forms.

import { describe, it, expect } from 'vitest';
import { normalizeItem, filterByNetwork } from '../../api/_lib/x402/bazaar-client.js';

const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

function listing(network) {
	return normalizeItem(
		{
			resource: `https://svc.example.com/api/${network.replace(/\W/g, '')}`,
			type: 'http',
			accepts: [{ network, asset: 'synthetic-asset', amount: '1000', payTo: 'synthetic-recipient', scheme: 'exact' }],
		},
		'https://fac.example.com',
	);
}

describe('bazaar network normalization', () => {
	it('gives Solana mainnet one canonical spelling however a facilitator writes it', () => {
		for (const net of ['solana', 'SOLANA', SOLANA, SOLANA.toLowerCase(), `  ${SOLANA}  `]) {
			expect(listing(net).networks).toEqual([SOLANA]);
		}
	});

	it('keeps legacy EVM aliases and folds only the namespace of other CAIP-2 ids', () => {
		expect(listing('base').networks).toEqual(['eip155:8453']);
		expect(listing('EIP155:8453').networks).toEqual(['eip155:8453']);
		// A non-Solana reference keeps its own case instead of being flattened.
		expect(listing('example:AbCdEf').networks).toEqual(['example:AbCdEf']);
	});

	it('still matches network filters case-insensitively', () => {
		const items = [listing(SOLANA.toLowerCase()), listing('base')];
		expect(filterByNetwork(items, 'solana:*')).toHaveLength(1);
		expect(filterByNetwork(items, SOLANA.toLowerCase())).toHaveLength(1);
		expect(filterByNetwork(items, 'eip155:8453')).toHaveLength(1);
	});
});
