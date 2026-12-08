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

describe('the rest of the platform off the retired listing route', () => {
	it('lists the newest launches for /api/crypto/launches and the agent runtime', async () => {
		const { fetchRecentPumpCoins } = await fresh('../api/_lib/pump-launch-feed.js');
		const out = await fetchRecentPumpCoins({ limit: 10 });
		expect(out.kind).toBe('ok');
		expect(out.coins.map((c) => c.symbol)).toEqual(['new1', 'new2']);
	});

	it('pages a creator\'s launches through the search route', async () => {
		const CREATOR = mint('creator', 7);
		const total = 67;
		const asked = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input) => {
				const url = new URL(String(input));
				asked.push(url);
				if (url.pathname !== '/coins/search-unrestricted' || url.searchParams.get('creator') !== CREATOR) {
					return json({ statusCode: 404, message: `Cannot GET ${url.pathname}` }, 404);
				}
				const offset = Number(url.searchParams.get('offset'));
				const limit = Number(url.searchParams.get('limit'));
				return json(Array.from({ length: Math.max(0, Math.min(limit, total - offset)) }, (_, i) => coin('made', offset + i, { creator: CREATOR })));
			}),
		);
		const { collectCreatorCoins } = await fresh('../api/_lib/pump-coin-search.js');
		const getJson = async (url) => {
			const r = await fetch(url);
			return r.ok ? r.json() : null;
		};
		const coins = await collectCreatorCoins(getJson, CREATOR);
		expect(coins).toHaveLength(67);
		expect(asked.map((u) => [u.searchParams.get('offset'), u.searchParams.get('limit'), u.searchParams.get('sort')])).toEqual([
			['0', '50', 'created_timestamp'],
			['50', '50', 'created_timestamp'],
		]);
	});

	// Static guard: every server module that listed pump.fun coins asked the
	// retired route directly (the heatmap, the x402 whale and trending-score
	// reports, the legacy /api/pump/trending action, the new-launch feed and the
	// volume-anomaly fallback). None may go back to it.
	it('no server module requests GET /coins', async () => {
		const { readdirSync, readFileSync } = await import('node:fs');
		const { join, relative } = await import('node:path');
		const root = join(import.meta.dirname, '..');
		const hits = [];
		const walk = (dir) => {
			for (const e of readdirSync(dir, { withFileTypes: true })) {
				if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
				const full = join(dir, e.name);
				if (e.isDirectory()) walk(full);
				else if (/\.(m?js)$/.test(e.name)) {
					readFileSync(full, 'utf8').split('\n').forEach((line, i) => {
						if (/^\s*(\/\/|\*)/.test(line)) return;
						if (/\/coins\?|URL\(\s*['"`]\/coins['"`]/.test(line)) hits.push(`${relative(root, full)}:${i + 1}`);
					});
				}
			}
		};
		walk(join(root, 'api'));
		walk(join(root, 'server'));
		expect(hits).toEqual([]);
	});
});
