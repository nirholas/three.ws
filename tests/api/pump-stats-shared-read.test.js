// /launches/<mint> fetches /api/pump/token-stats and /api/pump/launch-receipt
// at the same time. The receipt called buildStats directly, outside the
// token-stats cache, so every page view computed the whole fact sheet twice:
// a day of on-chain trades (one getTransaction per trade), the holder set, the
// mint account and DEX Screener. In production launch-receipt made 9194
// getTransaction calls in 24h, the largest single RPC cost on the platform,
// while every paid lane was exhausted. Both endpoints must share one read.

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

const upstream = { tradePages: 0 };
vi.mock('../../api/_lib/pump-chain-trades.js', () => ({
	fetchChainTradePage: vi.fn(async () => {
		upstream.tradePages++;
		await new Promise((r) => setTimeout(r, 5));
		return { rows: [], cursor: null, hasMore: false };
	}),
}));
vi.mock('../../api/_lib/pump-feed-fetch.js', () => ({
	fetchPumpCoin: vi.fn(async () => ({ ok: false })),
	pumpFetchJson: vi.fn(async () => ({ ok: false })),
}));
vi.mock('../../api/_lib/coin/cohorts-live.js', () => ({
	liveHolderSet: vi.fn(async () => ({ holders: [{ wallet: 'w1', units: 600n }, { wallet: 'w2', units: 400n }] })),
}));
vi.mock('../../api/_lib/pump.js', () => ({
	getConnection: vi.fn(() => ({
		getAccountInfo: vi.fn(async () => null),
		_rpcRequest: vi.fn(async () => ({ result: [] })),
	})),
}));
vi.mock('../../api/_lib/sol-price.js', () => ({ solPriceUsd: vi.fn(async () => 150) }));
vi.mock('../../api/_lib/db.js', () => ({ sql: vi.fn(async () => []) }));
vi.mock('../../api/_lib/coin/holder-signals.js', async (orig) => ({
	...(await orig()),
	readSeeding: vi.fn(async () => null),
	readLaunchVersion: vi.fn(async () => null),
	persistOracleSignals: vi.fn(),
}));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: new Proxy({}, { get: () => async () => ({ success: true }) }),
	clientIp: () => '127.0.0.1',
}));
vi.mock('../../api/pump/[action].js', () => ({ computeFeeInfo: vi.fn(async () => null) }));
vi.mock('../../api/_lib/trade-firewall.js', () => ({
	assessTradeSafety: vi.fn(async () => ({ verdict: 'ok', score: 90, reasons: [], checks: [] })),
}));

const { default: statsHandler } = await import('../../api/pump/token-stats.js');
const { buildReceipt } = await import('../../api/pump/launch-receipt.js');

const MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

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
	upstream.tradePages = 0;
});

describe('token-stats and the launch receipt share one stats read', () => {
	it('computes the fact sheet once when a launch page loads both at the same time', async () => {
		const req = { method: 'GET', url: `/api/pump/token-stats?mint=${MINT}`, headers: { host: 'three.ws' } };
		const res = fakeRes();
		const [, receipt] = await Promise.all([statsHandler(req, res), buildReceipt(MINT, 'mainnet')]);

		expect(res.statusCode).toBe(200);
		expect(JSON.parse(res.body).mint).toBe(MINT);
		expect(receipt.holders).toMatchObject({ available: true, holder_count: 2 });
		expect(upstream.tradePages).toBe(1);
	});

	it('serves the receipt from the stats a prior token-stats read cached', async () => {
		const req = { method: 'GET', url: `/api/pump/token-stats?mint=${MINT}`, headers: { host: 'three.ws' } };
		await statsHandler(req, fakeRes());
		await buildReceipt(MINT, 'mainnet');
		expect(upstream.tradePages).toBe(1);
	});
});
