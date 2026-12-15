// Two defects ported from the standalone x402-bazaar audit (2026-12-15):
//   - filterByNetwork compiled the caller's `network` pattern into a RegExp with
//     `*` → `.*`. Alternating wildcards (`*a*a*a…*b`) backtrack combinatorially
//     against every listing on /api/bazaar/list, /api/bazaar/search and the bazaar
//     MCP discovery tools (ReDoS). Matching is now a linear glob.
//   - The /bazaar payment receipt linked the transaction on a block explorer by
//     substring network match (Base Sepolia "84532" contains "8453", so testnet
//     receipts linked to mainnet Basescan; "10" matched any id containing 10), and
//     wrote the third-party transaction id into the href unescaped.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeItem, filterByNetwork, globMatch } from '../../api/_lib/x402/bazaar-client.js';

const ROOT = join(import.meta.dirname, '..', '..');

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

describe('filterByNetwork glob', () => {
	it('keeps wildcard, exact and case-insensitive matching', () => {
		expect(globMatch('eip155:*', 'eip155:8453')).toBe(true);
		expect(globMatch('*:8453', 'eip155:8453')).toBe(true);
		expect(globMatch('EIP155:8453', 'eip155:8453')).toBe(true);
		expect(globMatch('eip155:845', 'eip155:8453')).toBe(false);
		expect(globMatch('eip155:.*', 'eip155:8453')).toBe(false);
		expect(globMatch('?', 'eip155:8453')).toBe(false);
		const items = [listing('eip155:8453'), listing('eip155:84532')];
		expect(filterByNetwork(items, 'eip155:*')).toHaveLength(2);
		expect(filterByNetwork(items, 'eip155:8453')).toHaveLength(1);
		expect(filterByNetwork(items, /84532/)).toHaveLength(1);
	});

	it('a pathological wildcard pattern stays fast', () => {
		const evil = `${'*a'.repeat(59)}*b`;
		const items = Array.from({ length: 2000 }, () => ({ networks: ['a'.repeat(30)] }));
		const t0 = performance.now();
		expect(filterByNetwork(items, evil)).toHaveLength(0);
		expect(performance.now() - t0).toBeLessThan(1000);
	});
});

describe('/bazaar receipt explorer link', () => {
	const src = readFileSync(join(ROOT, 'public/bazaar.js'), 'utf8');
	const start = src.indexOf('const EXPLORERS = {');
	const end = src.indexOf('\n}\n', src.indexOf('function explorerLink')) + 3;
	const explorerLink = new Function(`${src.slice(start, end)}; return explorerLink;`)();
	const evm = `0x${'ab'.repeat(32)}`;
	const sol = '5'.repeat(88);

	it('matches networks exactly', () => {
		expect(explorerLink('eip155:8453', evm)).toBe(`https://basescan.org/tx/${evm}`);
		expect(explorerLink('eip155:84532', evm)).toBe(`https://sepolia.basescan.org/tx/${evm}`);
		expect(explorerLink('base-sepolia', evm)).toBe(`https://sepolia.basescan.org/tx/${evm}`);
		expect(explorerLink('eip155:10', evm)).toBe(`https://optimistic.etherscan.io/tx/${evm}`);
		expect(explorerLink('eip155:100', evm)).toBe(null);
		expect(explorerLink('solana', sol)).toBe(`https://solscan.io/tx/${sol}`);
		expect(explorerLink('solana-devnet', sol)).toBe(`https://solscan.io/tx/${sol}?cluster=devnet`);
	});

	it('refuses a transaction id that is not a hash or signature', () => {
		expect(explorerLink('eip155:8453', `${evm}"><img src=x onerror=alert(1)>`)).toBe(null);
		expect(explorerLink('solana', 'javascript:alert(1)')).toBe(null);
		expect(src).toContain('href="${escape(explorer)}"');
	});
});
