// The pump.fun leg of /api/crypto/trending must rank board coins from one batched
// DexScreener snapshot and only read per-coin trades from chain for coins the
// snapshot does not cover. Reading 100 trades per coin from chain on every poll
// spent ~320 Solana RPC calls per trending request and exhausted every RPC lane
// (2026-12-09).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const boardRows = [];
const fetchPumpTrades = vi.fn();

vi.mock('../api/_lib/pump-feed-fetch.js', () => ({
	fetchPumpBoard: vi.fn(async () => ({ rows: boardRows })),
	fetchPumpTrades: (...args) => fetchPumpTrades(...args),
}));

vi.mock('../api/_lib/cache.js', () => ({
	cacheWrap: async (_key, _ttl, fn) => fn(),
}));

const { fetchPumpfunTrending } = await import('../api/_lib/crypto-trending.js');

// Synthetic mints only (CLAUDE.md): $THREE plus clearly synthetic placeholders.
const THREE = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';
const S1 = 'THREEsynthetic1111111111111111111111111111A';
const S2 = 'THREEsynthetic2222222222222222222222222222B';

function pair(mint, { m5 = 0, h1 = 0, h24 = 0, buys = 0, sells = 0, chg = 0 } = {}) {
	return {
		chainId: 'solana',
		baseToken: { address: mint, symbol: mint.slice(0, 4), name: mint.slice(0, 6) },
		volume: { m5, h1, h6: h1, h24 },
		txns: {
			m5: { buys: Math.round(buys / 12), sells: Math.round(sells / 12) },
			h1: { buys, sells },
			h24: { buys: buys * 24, sells: sells * 24 },
		},
		priceChange: { m5: chg / 4, h1: chg, h6: chg, h24: chg * 2 },
		marketCap: 100000,
		liquidity: { usd: 20000 },
	};
}

let dexPairs = [];
let dexCalls = [];

beforeEach(() => {
	boardRows.length = 0;
	fetchPumpTrades.mockReset();
	dexPairs = [];
	dexCalls = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url) => {
			dexCalls.push(String(url));
			return new Response(JSON.stringify(dexPairs), { status: 200, headers: { 'content-type': 'application/json' } });
		}),
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('fetchPumpfunTrending: DexScreener-first volume', () => {
	it('reads no chain trades when the snapshot covers every board coin', async () => {
		boardRows.push(
			{ mint: THREE, symbol: 'THREE', name: 'three.ws', usd_market_cap: 500000 },
			{ mint: S1, symbol: 'S1', name: 'Synthetic one', usd_market_cap: 90000 },
		);
		dexPairs = [pair(THREE, { h1: 50000, buys: 300, sells: 100, chg: 12 }), pair(S1, { h1: 4000, buys: 40, sells: 60, chg: -3 })];

		const out = await fetchPumpfunTrending({ windowSec: 3600, limit: 20 });

		expect(fetchPumpTrades).not.toHaveBeenCalled();
		expect(dexCalls).toHaveLength(1);
		expect(dexCalls[0]).toContain('/tokens/v1/solana/');
		expect(out.map((t) => t.mint)).toEqual([THREE, S1]);
		expect(out[0].volumeUsd).toBe(50000);
		expect(out[0].buyPressure).toBeCloseTo(0.75);
		expect(out[0].changePct).toBe(12);
		expect(out[0]._source).toBe('pumpfun');
		expect(out[0].url).toBe(`https://pump.fun/coin/${THREE}`);
	});

	it('uses the volume figure for the requested window', async () => {
		boardRows.push({ mint: THREE, symbol: 'THREE', usd_market_cap: 500000 });
		dexPairs = [pair(THREE, { m5: 700, h1: 9000, h24: 120000, buys: 120, sells: 120 })];

		const five = await fetchPumpfunTrending({ windowSec: 300, limit: 20 });
		const day = await fetchPumpfunTrending({ windowSec: 86400, limit: 20 });

		expect(five[0].volumeUsd).toBe(700);
		expect(day[0].volumeUsd).toBe(120000);
		expect(fetchPumpTrades).not.toHaveBeenCalled();
	});

	it('falls back to chain trades only for a coin the snapshot misses', async () => {
		const nowMs = 1_765_000_000_000;
		boardRows.push(
			{ mint: THREE, symbol: 'THREE', usd_market_cap: 500000 },
			{ mint: S2, symbol: 'S2', usd_market_cap: 70000 },
		);
		dexPairs = [pair(THREE, { h1: 50000, buys: 300, sells: 100 })];
		fetchPumpTrades.mockImplementation(async (mint) => ({
			rows: [
				{ mint, is_buy: true, sol_amount: 2e9, usd_amount: 400, timestamp: Math.floor(nowMs / 1000) - 60 },
				{ mint, is_buy: false, sol_amount: 1e9, usd_amount: 200, timestamp: Math.floor(nowMs / 1000) - 120 },
			],
		}));

		const out = await fetchPumpfunTrending({ windowSec: 3600, limit: 20, nowMs });

		expect(fetchPumpTrades).toHaveBeenCalledTimes(1);
		expect(fetchPumpTrades.mock.calls[0][0]).toBe(S2);
		expect(out.map((t) => t.mint).sort()).toEqual([S2, THREE].sort());
	});

	it('falls back to chain trades for every coin when the snapshot is unavailable', async () => {
		boardRows.push({ mint: THREE, symbol: 'THREE', usd_market_cap: 500000 });
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('upstream down', { status: 503 })),
		);
		fetchPumpTrades.mockResolvedValue({ rows: [] });

		const out = await fetchPumpfunTrending({ windowSec: 3600, limit: 20 });

		expect(fetchPumpTrades).toHaveBeenCalledTimes(1);
		expect(out).toEqual([]);
	});
});
