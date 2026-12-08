// RPC budget for the launch receipt (api/pump/launch-receipt.js,
// api/_lib/coin/creation-tx.js, api/pump/launch-og.js).
//
// Production's rpc_lanes subsystem showed every paid Solana lane exhausted at
// once, with /api/pump/launch-receipt the single largest caller (about 46% of
// all RPC calls in 24h). Two causes:
//   1. findCreation re-walked getSignaturesForAddress (up to 8 pages of 1000)
//      plus a getTransaction on every 60s receipt refresh, although a mint's
//      creation transaction never changes once it exists.
//   2. The `variant=receipt` OG card called buildReceipt with no cache at all,
//      so every crawler fetch of a shared receipt paid the full RPC bill.
// These tests pin both fixes, and pin that a transient RPC failure is never
// cached long enough to hide a recovered creation lookup.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = new Map();
vi.mock('../../api/_lib/cache.js', () => ({
	cacheGet: vi.fn(async (k) => (store.has(k) ? store.get(k) : null)),
	cacheSet: vi.fn(async (k, v) => {
		store.set(k, v);
	}),
	cacheWrapLastGood: vi.fn(async (k, _ttl, fn) => {
		if (store.has(k)) return store.get(k);
		const v = await fn();
		store.set(k, v);
		return v;
	}),
}));

const rpc = { calls: [], sigPages: [], txResult: null };
function fakeConnection() {
	return {
		_rpcRequest: vi.fn(async (method) => {
			rpc.calls.push(method);
			if (method === 'getSignaturesForAddress') return { result: rpc.sigPages.shift() ?? [] };
			if (method === 'getTransaction') {
				if (rpc.txResult === 'error') return { error: { message: 'alchemy lane over quota' } };
				return { result: rpc.txResult };
			}
			throw new Error(`unexpected rpc method ${method}`);
		}),
	};
}

vi.mock('../../api/_lib/pump.js', () => ({ getConnection: vi.fn(() => fakeConnection()) }));

const sources = { stats: 0 };
vi.mock('../../api/pump/token-stats.js', () => ({
	buildStats: vi.fn(async () => {
		sources.stats++;
		return { authorities: { mint_authority: null, freeze_authority: null, decimals: 6, supply: '1000000000000000' }, holders: { count: 3, top10_pct: 0.5 } };
	}),
}));
vi.mock('../../api/pump/[action].js', () => ({ computeFeeInfo: vi.fn(async () => null) }));
vi.mock('../../api/_lib/trade-firewall.js', () => ({
	assessTradeSafety: vi.fn(async () => ({ verdict: 'ok', score: 90, reasons: [], checks: [] })),
}));
vi.mock('../../api/_lib/db.js', () => ({ sql: vi.fn(async () => []) }));
vi.mock('../../api/_lib/pump-feed-fetch.js', () => ({ fetchPumpCoin: vi.fn(async () => null) }));
vi.mock('../../api/_lib/og-avatar.js', () => ({ fetchOgImage: vi.fn(async () => null) }));

const { findCreation } = await import('../../api/_lib/coin/creation-tx.js');
const { default: ogHandler } = await import('../../api/pump/launch-og.js');

const MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

// Minimal legacy wire transaction (same construction as pump-launch-receipt.test.js).
function legacyTxBase64() {
	const header = Buffer.from([1, 1, 0]);
	const keys = Buffer.concat([Buffer.from([2]), Buffer.alloc(32, 2), Buffer.alloc(32, 3)]);
	const message = Buffer.concat([header, keys, Buffer.alloc(32, 4), Buffer.from([0])]);
	return Buffer.concat([Buffer.from([1]), Buffer.alloc(64, 1), message]).toString('base64');
}
const TX = { slot: 100, blockTime: 1_700_000_000, transaction: [legacyTxBase64()] };

function fakeRes() {
	return {
		statusCode: 0,
		headers: {},
		body: '',
		setHeader(k, v) {
			this.headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[k.toLowerCase()];
		},
		end(b) {
			this.body = b ?? '';
		},
	};
}

beforeEach(() => {
	store.clear();
	rpc.calls = [];
	rpc.sigPages = [[{ signature: 'CREATE_SIG' }]];
	rpc.txResult = TX;
	sources.stats = 0;
});

describe('findCreation caches the immutable creation transaction', () => {
	it('walks the chain once per mint, then serves every later read from cache', async () => {
		const first = await findCreation(fakeConnection(), MINT, { network: 'mainnet' });
		const rpcAfterFirst = rpc.calls.length;
		rpc.sigPages = [[{ signature: 'CREATE_SIG' }]];
		const second = await findCreation(fakeConnection(), MINT, { network: 'mainnet' });

		expect(first).toMatchObject({ available: true, signature: 'CREATE_SIG' });
		expect(second).toEqual(first);
		expect(rpcAfterFirst).toBe(2);
		expect(rpc.calls.length).toBe(rpcAfterFirst);
	});

	it('does not cache a transient RPC failure, so the next read retries the walk', async () => {
		rpc.txResult = 'error';
		const failed = await findCreation(fakeConnection(), MINT, { network: 'mainnet' });
		expect(failed.available).toBe(false);
		expect(failed.reason).toMatch(/over quota/);

		rpc.txResult = TX;
		rpc.sigPages = [[{ signature: 'CREATE_SIG' }]];
		const recovered = await findCreation(fakeConnection(), MINT, { network: 'mainnet' });
		expect(recovered).toMatchObject({ available: true, signature: 'CREATE_SIG' });
	});

	it('does not cache a mint with no history yet (a brand-new coin the RPC has not indexed)', async () => {
		rpc.sigPages = [[]];
		const empty = await findCreation(fakeConnection(), MINT, { network: 'mainnet' });
		expect(empty.available).toBe(false);

		rpc.sigPages = [[{ signature: 'CREATE_SIG' }]];
		const later = await findCreation(fakeConnection(), MINT, { network: 'mainnet' });
		expect(later.available).toBe(true);
	});

	it('caches the over-budget verdict for a heavily traded coin instead of re-walking 8 pages', async () => {
		const full = Array.from({ length: 1000 }, (_, i) => ({ signature: `S${i}` }));
		rpc.sigPages = Array.from({ length: 8 }, () => full);
		const a = await findCreation(fakeConnection(), MINT, { network: 'mainnet' });
		expect(a.available).toBe(false);
		expect(a.reason).toMatch(/too much trade history/);
		const walked = rpc.calls.length;

		const b = await findCreation(fakeConnection(), MINT, { network: 'mainnet' });
		expect(b).toEqual(a);
		expect(rpc.calls.length).toBe(walked);
	});

	it('keeps mainnet and devnet lookups apart', async () => {
		await findCreation(fakeConnection(), MINT, { network: 'mainnet' });
		rpc.sigPages = [[]];
		const dev = await findCreation(fakeConnection(), MINT, { network: 'devnet' });
		expect(dev.available).toBe(false);
	});
});

describe('the receipt OG card shares the cached receipt', () => {
	it('builds the receipt once across repeated crawler fetches', async () => {
		const req = { method: 'GET', url: `/api/pump/launch-og?mint=${MINT}&variant=receipt`, headers: { host: 'three.ws' } };
		const r1 = fakeRes();
		await ogHandler(req, r1);
		rpc.sigPages = [[{ signature: 'CREATE_SIG' }]];
		const r2 = fakeRes();
		await ogHandler(req, r2);

		expect(r1.statusCode).toBe(200);
		expect(r1.body).toContain('LAUNCH RECEIPT');
		expect(r2.body).toContain('LAUNCH RECEIPT');
		expect(sources.stats).toBe(1);
	});
});
