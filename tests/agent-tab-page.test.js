// The pure helpers behind the /agent-tab demo page (src/agent-tab-page-core.js):
// money formatting, the wallet requests it builds, the four steps and the
// sentences a visitor reads. The page itself runs in a real browser in
// tests/e2e/agent-tab-demo.spec.js.

import { describe, expect, it } from 'vitest';
import {
	amountChoices,
	balanceOfCall,
	chainParams,
	errorText,
	outcomeLine,
	shortAddress,
	stepStates,
	tabNumbers,
	unitsFromHex,
	unitsFromUsd,
	usdFromUnits,
} from '../src/agent-tab-page-core.js';

describe('money', () => {
	it('formats USDC units like the API does', () => {
		expect(usdFromUnits(2_000_000n)).toBe('$2.00');
		expect(usdFromUnits('1500000')).toBe('$1.50');
		expect(usdFromUnits(2304)).toBe('$0.002304');
		expect(usdFromUnits(3600)).toBe('$0.0036');
		expect(usdFromUnits(1_988_480n)).toBe('$1.98848');
		expect(usdFromUnits(0)).toBe('$0.00');
		expect(usdFromUnits(-500_000n)).toBe('-$0.50');
		expect(usdFromUnits('not a number')).toBe('$0.00');
	});

	it('reads dollar strings back to units', () => {
		expect(unitsFromUsd('$0.50')).toBe(500_000n);
		expect(unitsFromUsd('2')).toBe(2_000_000n);
		expect(unitsFromUsd('$0.002304')).toBe(2304n);
		expect(unitsFromUsd('$1.0000001')).toBe(0n);
		expect(unitsFromUsd(undefined)).toBe(0n);
		for (const u of [1n, 2304n, 500_000n, 1_988_480n]) expect(unitsFromUsd(usdFromUnits(u))).toBe(u);
	});

	it('offers only the ceilings the server allows', () => {
		expect(amountChoices({ min_usd: '$0.50', max_usd: '$2.00' })).toEqual([500_000n, 1_000_000n, 2_000_000n]);
		expect(amountChoices({ min_usd: '$0.50', max_usd: '$1.00' })).toEqual([500_000n, 1_000_000n]);
		expect(amountChoices({ min_usd: '$0.10', max_usd: '$0.25' })).toEqual([250_000n]);
		expect(amountChoices({})).toEqual([]);
	});
});

describe('wallet requests', () => {
	it('builds balanceOf calls and reads the answer', () => {
		const call = balanceOfCall('0xusdc', '0xAbCdEf0000000000000000000000000000001234');
		expect(call.to).toBe('0xusdc');
		expect(call.data).toBe(`0x70a08231${'abcdef0000000000000000000000000000001234'.padStart(64, '0')}`);
		expect(unitsFromHex('0x1e8480')).toBe(2_000_000n);
		expect(unitsFromHex('0x')).toBe(0n);
		expect(unitsFromHex('garbage')).toBe(0n);
	});

	it('describes the chain for wallet_addEthereumChain', () => {
		const sepolia = chainParams({ chain_id: 84532, chain_name: 'Base Sepolia', explorer: 'https://sepolia.basescan.org' });
		expect(sepolia.chainId).toBe('0x14a34');
		expect(sepolia.rpcUrls).toEqual(['https://sepolia.base.org']);
		expect(sepolia.blockExplorerUrls).toEqual(['https://sepolia.basescan.org']);
		expect(chainParams({ chain_id: 8453 })).toMatchObject({ chainId: '0x2105', chainName: 'Base', rpcUrls: ['https://mainnet.base.org'] });
	});

	it('shortens addresses and leaves anything else alone', () => {
		expect(shortAddress('0xD906b1f88BfCAD4EfdEF6F564E4b86Cea0e9Ba99')).toBe('0xD906…Ba99');
		expect(shortAddress('treasury')).toBe('treasury');
		expect(shortAddress(null)).toBe('');
	});
});

describe('the four steps', () => {
	const A = '0x1C6c179b1216a18792c9D88485549a8b885B0431';

	it('walks connect, sign, chat, close', () => {
		expect(stepStates()).toEqual({ connect: 'current', sign: 'upcoming', chat: 'upcoming', close: 'upcoming' });
		expect(stepStates({ account: A, chainOk: false })).toMatchObject({ connect: 'current', sign: 'upcoming' });
		expect(stepStates({ account: A, chainOk: true })).toEqual({ connect: 'done', sign: 'current', chat: 'upcoming', close: 'upcoming' });
		expect(stepStates({ account: A, chainOk: true, tab: { status: 'pending' } })).toMatchObject({ sign: 'current' });
		expect(stepStates({ account: A, chainOk: true, tab: { status: 'active' } })).toEqual({ connect: 'done', sign: 'done', chat: 'current', close: 'upcoming' });
		expect(stepStates({ account: A, chainOk: true, tab: { status: 'active' }, uses: 2 })).toEqual({ connect: 'done', sign: 'done', chat: 'done', close: 'current' });
		expect(stepStates({ tab: { status: 'closed' }, uses: 5 })).toEqual({ connect: 'done', sign: 'done', chat: 'done', close: 'done' });
		expect(stepStates({ tab: { status: 'expired' } })).toMatchObject({ chat: 'upcoming', close: 'done' });
	});

	it('counts held, spent and left', () => {
		const open = tabNumbers({ status: 'active', held_units: '2000000', captured_units: '4608', pending_units: '6912', remaining_units: '1988480' });
		expect(open).toMatchObject({ held: 2_000_000n, spent: 11_520n, pending: 6912n, left: 1_988_480n });
		expect(open.pct).toBeCloseTo(0.57, 2);
		expect(tabNumbers({ status: 'active', held_units: '1000000', captured_units: '250000' }).left).toBe(750_000n);
		expect(tabNumbers({ status: 'closed', held_units: '2000000', captured_units: '11520', remaining_units: '1988480' }).left).toBe(0n);
		expect(tabNumbers(null)).toMatchObject({ held: 0n, spent: 0n, pct: 0 });
	});
});

describe('what the visitor reads', () => {
	it('explains every chat outcome', () => {
		expect(outcomeLine({ status: 'charged', charged_usd: 0.002304, remaining_usd: '$1.997696' })).toBe('Paid $0.002304 from your tab, $1.997696 left');
		expect(outcomeLine({ status: 'charged', charged_usd: 0.5 })).toBe('Paid $0.50 from your tab');
		for (const status of ['billing', 'exhausted', 'inactive', 'off', 'charge_failed', 'free']) expect(outcomeLine({ status })).not.toBe('');
		expect(outcomeLine(null)).toBe('');
	});

	it('turns wallet and network failures into sentences', () => {
		expect(errorText({ code: 4001 })).toMatch(/declined/);
		expect(errorText({ code: 'ACTION_REJECTED' })).toMatch(/declined/);
		expect(errorText({ code: -32002 })).toMatch(/already has a request open/);
		expect(errorText({ status: 429 })).toMatch(/Too many requests/);
		expect(errorText(new TypeError('Failed to fetch'))).toMatch(/Could not reach three\.ws/);
		expect(errorText(new Error('This tab is closed.'))).toBe('This tab is closed.');
		expect(errorText(undefined)).toMatch(/Something went wrong/);
	});
});
