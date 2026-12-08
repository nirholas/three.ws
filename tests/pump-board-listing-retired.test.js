/**
 * pump.fun retired its listing route. By 2026-12-08 GET /coins answers 404
 * "Cannot GET /coins" for every query (sort=market_cap for the board,
 * sort=created_timestamp for new launches), after the per-coin route went on
 * 2026-11-25 (api/_lib/pump-coin-search.js). With the recorder cron switched
 * off under the essentials cron profile and no Birdeye answer, every rung of
 * /api/pump/trending failed and it answered 502 "Trending market data is
 * temporarily unavailable", so /pump-dashboard, the home market card and the
 * visualizer showed an outage. The 2026-12-08 console sweep caught it.
 *
 * What still answers, verified live on 2026-12-08:
 *   GET /coins/currently-live           the live board, Solana rows with market cap
 *   GET /coins/search-unrestricted      every chain and every Solana token, pump.fun
 *                                       launches marked program "pump"; honours
 *                                       sort=last_trade_timestamp and
 *                                       sort=created_timestamp with an empty term
 *
 * The stub is the network boundary only, answering with those shapes. Mints are
 * synthetic; the other-chain rows carry a made-up CAIP-2 id.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../api/_lib/db.js', () => ({ sql: vi.fn(async () => []) }));

const SOLANA = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const OTHER = 'eip155:999999';
const mint = (tag, i) => `THREEsynthetic${tag}${i}`.padEnd(44, '1');

const coin = (tag, i, extra = {}) => ({
	mint: mint(tag, i),
	name: `${tag} coin ${i}`,
	symbol: `${tag}${i}`,
	image_uri: null,
	creator: mint('creator', i),
	chain_id: SOLANA,
	program: 'pump',
	nsfw: false,
	...extra,
});

// The live board: Solana only, not in market-cap order.
const LIVE = [coin('live', 1, { usd_market_cap: 9000 }), coin('live', 2, { usd_market_cap: 45000 }), coin('live', 3, { usd_market_cap: 3000 })];
// Recently traded, every chain and launchpad. One row repeats a live coin.
const RECENT = [
	coin('evm', 1, { mint: '0x' + 'a'.repeat(40), chain_id: OTHER, usd_market_cap: 9e9 }),
	coin('listed', 1, { program: 'non_launchpad', usd_market_cap: 8e9 }),
	coin('recent', 1, { usd_market_cap: 20000 }),
	{ ...LIVE[0], usd_market_cap: 9100 },
	coin('recent', 2, { usd_market_cap: 500, nsfw: true }),
];
// Newest launches, every chain, newest first.
const NEWEST = [
	coin('evm', 2, { mint: '0x' + 'b'.repeat(40), chain_id: OTHER, created_timestamp: 1796734961000 }),
	coin('other', 1, { program: 'other_launchpad', created_timestamp: 1796734960500 }),
	coin('new', 1, { created_timestamp: 1796734960000, usd_market_cap: 2400 }),
	coin('new', 2, { created_timestamp: 1796734959000, usd_market_cap: 2500 }),
];

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function pumpFun() {
	return vi.fn(async (input) => {
		const url = new URL(String(input));
		if (url.pathname === '/coins') return json({ statusCode: 404, message: `Cannot GET /coins${url.search}`, error: 'Not Found' }, 404);
		if (url.pathname === '/coins/currently-live') return json(LIVE);
		if (url.pathname === '/coins/search-unrestricted') {
			const sort = url.searchParams.get('sort');
			if (sort === 'last_trade_timestamp') return json(RECENT);
			if (sort === 'created_timestamp') return json(NEWEST);
		}
		return json({ statusCode: 404, message: `Cannot GET ${url.pathname}` }, 404);
	});
}

async function fresh(path) {
	vi.resetModules();
	delete process.env.BIRDEYE_API_KEY;
	return import(path);
}

beforeEach(() => {
	vi.unstubAllGlobals();
	vi.stubGlobal('fetch', pumpFun());
});

describe('pump.fun board after the listing route retired', () => {
	it('builds the market-cap board from the live board plus recently traded pump.fun coins', async () => {
		const { fetchPumpBoard } = await fresh('../api/_lib/pump-feed-fetch.js');
		const board = await fetchPumpBoard({ limit: 10 });
		expect(board).not.toBeNull();
		expect(board.rows.map((c) => c.symbol)).toEqual(['live2', 'recent1', 'live1', 'live3']);
		expect(board.rows.every((c) => c.chain_id === SOLANA && c.program === 'pump')).toBe(true);
	});

	it('serves /api/pump/trending data instead of an outage', async () => {
		const { getTrendingSlim } = await fresh('../api/_lib/pump-trending.js');
		const { data } = await getTrendingSlim(25);
		expect(data).not.toBeNull();
		expect(data.map((t) => t.symbol)).toEqual(['live2', 'recent1', 'live1', 'live3']);
		expect(data[0]).toMatchObject({ mint: mint('live', 2), usd_market_cap: 45000, rank: 1 });
	});

	it('serves the newest pump.fun launches on Solana, newest first', async () => {
		const { getNewSlim } = await fresh('../api/_lib/pump-trending.js');
		const { data } = await getNewSlim(10);
		expect(data).not.toBeNull();
		expect(data.map((t) => t.symbol)).toEqual(['new1', 'new2']);
		expect(data[0]).toMatchObject({ created_at: 1796734960000, creator: mint('creator', 1) });
	});
});
