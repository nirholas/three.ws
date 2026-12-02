// OFAC sanctioned-address screening: the committed snapshot blocks a real SDN
// address, a clean one passes, EVM matching ignores case, and when the runtime
// Treasury fetch fails the snapshot keeps screening.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const snapshot = JSON.parse(readFileSync(new URL('../data/ofac-crypto-addresses.json', import.meta.url), 'utf8'));

const sanctions = await import('../api/_lib/sanctions-screen.js');
const { extractAddresses, normalizeAddress } = await import('../api/_lib/ofac-sdn.js');

const evm = snapshot.addresses.find((a) => a.currency === 'ETH');
const sol = snapshot.addresses.find((a) => a.currency === 'SOL');
const trx = snapshot.addresses.find((a) => a.currency === 'TRX');
const CLEAN_SOL = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

beforeEach(() => {
	process.env.OFAC_RUNTIME_REFRESH = '0';
	sanctions.resetSanctionsCacheForTests();
});
afterEach(() => {
	process.env.OFAC_RUNTIME_REFRESH = '0';
	vi.unstubAllGlobals();
});

describe('snapshot', () => {
	it('holds real SDN addresses with provenance', () => {
		expect(snapshot.source).toMatch(/sanctionslistservice\.ofac\.treas\.gov/);
		expect(snapshot.published_at).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(snapshot.count).toBe(snapshot.addresses.length);
		expect(snapshot.count).toBeGreaterThan(100);
		expect(sol).toBeTruthy();
	});
});

describe('isSanctionedAddress', () => {
	it('blocks a Solana address from the SDN snapshot', async () => {
		const hit = await sanctions.isSanctionedAddress(sol.address);
		expect(hit).toMatchObject({ currency: 'SOL', uid: sol.uid });
	});

	it('passes a clean address', async () => {
		expect(await sanctions.isSanctionedAddress(CLEAN_SOL)).toBeNull();
	});

	it('matches EVM addresses case-insensitively', async () => {
		expect(await sanctions.isSanctionedAddress(evm.address.toUpperCase().replace('0X', '0x'))).not.toBeNull();
		const mixed = '0x' + evm.address.slice(2).replace(/[a-f]/g, (c, i) => (i % 2 ? c.toUpperCase() : c));
		expect(await sanctions.isSanctionedAddress(mixed)).not.toBeNull();
	});

	it('keeps base58 case-sensitive', async () => {
		expect(await sanctions.isSanctionedAddress(trx.address)).not.toBeNull();
		expect(await sanctions.isSanctionedAddress(trx.address.toLowerCase())).toBeNull();
	});

	it('ignores empty and non-string input', async () => {
		for (const v of [null, undefined, '', '  ', 42, {}]) expect(await sanctions.isSanctionedAddress(v)).toBeNull();
	});
});

describe('screenAddresses', () => {
	it('returns only the hits, in input order, skipping blanks', async () => {
		const hits = await sanctions.screenAddresses([CLEAN_SOL, null, sol.address, evm.address]);
		expect(hits.map((h) => h.address)).toEqual([sol.address, evm.address]);
	});
	it('returns nothing for a clean list', async () => {
		expect(await sanctions.screenAddresses([CLEAN_SOL])).toEqual([]);
	});
});

describe('runtime refresh', () => {
	const csvRow = (uid, name, remarks) => `${uid},"${name}","individual","TEST",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"${remarks}"\n`;
	const FRESH = '0x1111111111111111111111111111111111111111';
	function bigCsv() {
		let csv = csvRow(1, 'FRESH ENTITY', `Digital Currency Address - ETH ${FRESH}.`);
		// Pad past the sanity floor so a plausible download is accepted.
		for (const a of snapshot.addresses) csv += csvRow(a.uid, a.name, `Digital Currency Address - ${a.currency} ${a.address};`);
		return csv;
	}

	beforeEach(() => {
		delete process.env.OFAC_RUNTIME_REFRESH;
	});

	it('adds addresses Treasury published after the snapshot', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(bigCsv(), { status: 200 })));
		expect(await sanctions.isSanctionedAddress(FRESH)).not.toBeNull();
		expect(fetch).toHaveBeenCalledTimes(1);
		await sanctions.isSanctionedAddress(FRESH);
		expect(fetch).toHaveBeenCalledTimes(1); // cached within the TTL
	});

	it('falls back to the snapshot when Treasury is unreachable', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
		expect(await sanctions.isSanctionedAddress(sol.address)).not.toBeNull();
		expect(await sanctions.isSanctionedAddress(CLEAN_SOL)).toBeNull();
		expect(sanctions.sanctionsListStatus().source).toBe('snapshot');
	});

	it('does not hammer Treasury while it is down', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 503 })));
		await sanctions.isSanctionedAddress(CLEAN_SOL);
		await sanctions.isSanctionedAddress(CLEAN_SOL);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('rejects a truncated or garbled download and keeps screening on the snapshot', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(csvRow(1, 'ONLY ONE', `Digital Currency Address - ETH ${FRESH};`), { status: 200 })));
		expect(await sanctions.isSanctionedAddress(FRESH)).toBeNull();
		expect(await sanctions.isSanctionedAddress(sol.address)).not.toBeNull();
	});
});

describe('parser', () => {
	it('extracts tagged addresses with alt. prefixes and entity name', () => {
		const csv = '99,"ACME, LTD","entity","X",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"Website a.com; Digital Currency Address - XBT 1abcDEF; alt. Digital Currency Address - TRX TXyz123; Linked To: B."\n';
		expect(extractAddresses(csv)).toEqual([
			{ address: '1abcDEF', currency: 'XBT', uid: '99', name: 'ACME, LTD' },
			{ address: 'TXyz123', currency: 'TRX', uid: '99', name: 'ACME, LTD' },
		]);
	});
	it('normalizes EVM and bech32 to lowercase only', () => {
		expect(normalizeAddress('0xABCDEFabcdefABCDEFabcdefABCDEFabcdefABCD')).toBe('0xabcdefabcdefabcdefabcdefabcdefabcdefabcd');
		expect(normalizeAddress('BC1QABC')).toBe('bc1qabc');
		expect(normalizeAddress('AbC')).toBe('AbC');
	});
});
