// Regression tests for the 2026-12-14 audit of /arbitrage, /providers and the
// bazaar catalog client. Facilitators are stubbed at `fetch` (and the SSRF
// guard's pinned fetch, which caller-named facilitators go through), so the
// paging, normalization, memo and every handler above them run for real.
//
// Defects these pin, each seen against the live catalog or the live code:
//   - A listing quoting a non-USDC asset as a decimal string ("0.015") was read
//     as 0.015 atomic USDC. Three live opportunities showed a "0 USDC"
//     cheapest row and spreads above 100,000,000%.
//   - Any asset the client could not identify was priced as 6-decimal USDC,
//     including 18-decimal stablecoins and testnet USDC.
//   - "Pay cheapest" sent GET to every listing, POST endpoints included,
//     because the feed never carried the listing's method.
//   - /api/bazaar/context kept an older copy of the capability key, so its
//     "peer listings" were a different set from the arbitrage grouping (for a
//     placeholder URL such as /token-safety/:address, no set at all).
//   - The deterministic context summary hardcoded [2]/[3]/[4] citations that
//     pointed at the wrong anchor whenever an earlier citation was absent.
//   - The caller's response `limit` was the facilitator page size, and every
//     distinct `limit`/`maxItems`/facilitator list minted its own memo entry
//     and evicted the platform's catalogs.

import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';

vi.mock('../../api/_lib/ssrf-guard.js', async (importOriginal) => ({
	...(await importOriginal()),
	fetchSafePublicUrlPinned: (url, init) => globalThis.fetch(url, init),
}));

const FAC_A = 'https://fac-a.test';
const FAC_B = 'https://fac-b.test';

process.env.X402_FACILITATOR_URL_BASE = FAC_A;
process.env.X402_CDP_FACILITATOR_URL = FAC_B;
delete process.env.X402_FACILITATOR_URL_SOLANA;

// The one verified USDC contract the client already knows (it is in the
// client's own asset table); everything else here is synthetic.
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const UNKNOWN_TOKEN = '0x00000000000000000000000000000000000000ff';
const PAY_TO = '0x00000000000000000000000000000000000000a1';

const usdc = (amount) => ({ scheme: 'exact', network: 'base', maxAmountRequired: String(amount), asset: USDC, payTo: PAY_TO });
const other = (amount, network = 'eip155:999999') => ({ scheme: 'exact', network, maxAmountRequired: String(amount), asset: UNKNOWN_TOKEN, payTo: PAY_TO });

function http({ resource, name = '', accepts, method }) {
	return {
		type: 'http',
		resource,
		description: 'A paid endpoint.',
		accepts,
		extensions: { bazaar: { name, info: method ? { input: { type: 'http', method } } : undefined } },
	};
}

const CATALOG = {
	[FAC_A]: [
		// Weather: the real spread is 5,000 → 50,000. gamma only quotes an
		// unknown asset (decimal string and 18-decimal amount), so it must not
		// become the "cheapest" row.
		http({ resource: 'https://alpha.example/api/weather-forecast', name: 'Weather Forecast', accepts: [usdc(5_000), other('0.015'), other('15000000000000000')] }),
		http({ resource: 'https://beta.example/api/weather-forecast', name: 'Weather Forecast', accepts: [usdc(50_000)] }),
		http({ resource: 'https://gamma.example/api/weather-forecast', name: 'Weather Forecast', accepts: [other('0.001'), other(1)] }),
		// Image generation: the cheapest listing is a POST endpoint.
		http({ resource: 'https://alpha.example/api/generate-image', name: 'Generate Image', method: 'POST', accepts: [usdc(10_000)] }),
		http({ resource: 'https://beta.example/api/generate-image', name: 'Generate Image', accepts: [usdc(70_000)] }),
		// Two products that take the same argument, plus a true peer.
		http({ resource: 'https://alpha.example/api/token-safety/:address', accepts: [usdc(15_000)] }),
		http({ resource: 'https://beta.example/api/token-safety/:address', accepts: [usdc(20_000)] }),
		http({ resource: 'https://alpha.example/api/holder-analysis/:address', accepts: [usdc(30_000)] }),
	],
	[FAC_B]: [],
};

let fetchCalls = [];
const realFetch = globalThis.fetch;

globalThis.fetch = async (input) => {
	const raw = typeof input === 'string' ? input : input?.url || String(input);
	const u = new URL(raw);
	const origin = `${u.protocol}//${u.host}`;
	fetchCalls.push(raw);
	// Caller-named facilitators in the memo tests: an empty but healthy catalog.
	if (!(origin in CATALOG)) {
		if (u.pathname.endsWith('/discovery/resources')) {
			return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
		}
		throw new Error(`blocked network call to ${origin}`);
	}
	const type = u.searchParams.get('type') || 'http';
	const limit = Number(u.searchParams.get('limit') || 200);
	const offset = Number(u.searchParams.get('offset') || 0);
	const all = CATALOG[origin].filter((i) => i.type === type);
	return new Response(JSON.stringify({ items: all.slice(offset, offset + limit), pagination: { total: all.length } }), {
		status: 200,
		headers: { 'content-type': 'application/json' },
	});
};

afterAll(() => {
	globalThis.fetch = realFetch;
});

const { default: arbitrageHandler, listingMethod } = await import('../../api/bazaar/arbitrage.js');
const { default: providersHandler } = await import('../../api/bazaar/providers.js');
const { default: contextHandler, buildCitations, deterministicSummary } = await import('../../api/bazaar/context.js');
const { default: listHandler } = await import('../../api/bazaar/list.js');
const { Bazaar, clearCatalogCache, sweepSize, MAX_CUSTOM_FACILITATORS } = await import('../../api/_lib/x402/bazaar-client.js');
const { minUsdcAtomic } = await import('../../api/_lib/x402/bazaar-capability.js');

let ip = 0;
async function invoke(handler, url, method = 'GET') {
	ip++;
	const res = {
		statusCode: 200,
		headers: {},
		body: '',
		writableEnded: false,
		headersSent: false,
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(chunk) { if (chunk !== undefined) this.body += chunk; this.writableEnded = true; this.headersSent = true; },
	};
	const addr = `203.0.113.${ip % 250}`;
	await handler({ method, url, headers: { 'x-forwarded-for': addr }, socket: { remoteAddress: addr } }, res);
	return { status: res.statusCode, payload: res.body ? JSON.parse(res.body) : null };
}

beforeEach(() => {
	fetchCalls = [];
	clearCatalogCache();
});

describe('USD pricing of a listing', () => {
	it('reads only verified 6-decimal USDC quotes, never another asset or a decimal string', () => {
		const accept = (symbol, decimals, amountAtomic) => ({ assetInfo: { symbol, decimals }, amountAtomic });
		expect(minUsdcAtomic({ accepts: [accept('USDC', 6, '15000'), accept('', 6, '0.015'), accept('', 6, '15000000000000000')] })).toBe(15_000);
		expect(minUsdcAtomic({ accepts: [accept('', 6, '1')] })).toBe(null);
		expect(minUsdcAtomic({ accepts: [accept('USDC', 18, '1000')] })).toBe(null);
		expect(minUsdcAtomic({ accepts: [accept('USDC', 6, '0.015')] })).toBe(null);
		expect(minUsdcAtomic({ accepts: [accept('USDC', 6, '0')] })).toBe(null);
	});
});

describe('GET /api/bazaar/arbitrage pricing', () => {
	it('never lets an unknown-asset quote become the cheapest row', async () => {
		const { status, payload } = await invoke(arbitrageHandler, '/api/bazaar/arbitrage');
		expect(status).toBe(200);
		const weather = payload.opportunities.find((o) => o.key === 'http:weather-forecast');
		expect(weather.minPriceAtomic).toBe(5_000);
		expect(weather.maxPriceAtomic).toBe(50_000);
		expect(weather.spreadPct).toBe(900);
		expect(weather.cheapest.host).toBe('alpha.example');
		expect(weather.providers.map((p) => p.host)).not.toContain('gamma.example');
		for (const o of payload.opportunities) expect(o.minPriceLabel).not.toBe('0 USDC');
	});

	it('carries the listing method so a POST endpoint is never paid with GET', async () => {
		const { payload } = await invoke(arbitrageHandler, '/api/bazaar/arbitrage');
		const image = payload.opportunities.find((o) => o.key === 'http:generate-image');
		expect(image.cheapest.method).toBe('POST');
		expect(image.mostExpensive.method).toBe('GET');
		expect(image.providers[0].method).toBe('POST');
	});

	it('normalizes a listing method and gives MCP tools none', () => {
		expect(listingMethod({ type: 'http', method: 'post' })).toBe('POST');
		expect(listingMethod({ type: 'http', method: '<script>' })).toBe('GET');
		expect(listingMethod({ type: 'http' })).toBe('GET');
		expect(listingMethod({ type: 'mcp', method: 'MCP' })).toBe(null);
	});
});

describe('GET /api/bazaar/providers pricing', () => {
	it('builds a price band from USDC quotes only', async () => {
		const { status, payload } = await invoke(providersHandler, '/api/bazaar/providers?host=gamma.example');
		expect(status).toBe(200);
		expect(payload.minPriceAtomic).toBe(null);
		expect(payload.listings[0].priceAtomic).toBe(null);

		const alpha = await invoke(providersHandler, '/api/bazaar/providers?host=alpha.example');
		expect(alpha.payload.minPriceAtomic).toBe(5_000);
	});

	// A listing priced only in another asset used to look the same as one with
	// no price at all (a dash). It now names what it charges in, without an
	// amount, and the profile counts such listings.
	it('names the asset of a listing that charges in something other than USDC', async () => {
		const gamma = await invoke(providersHandler, '/api/bazaar/providers?host=gamma.example');
		expect(gamma.payload.otherAssetCount).toBe(1);
		expect(gamma.payload.listings[0].otherAsset).toEqual({ network: 'eip155:999999', asset: UNKNOWN_TOKEN });

		// alpha's listings all have a USDC price, so none is "other asset", even
		// the one that also accepts an unknown token.
		const alpha = await invoke(providersHandler, '/api/bazaar/providers?host=alpha.example');
		expect(alpha.payload.otherAssetCount).toBe(0);
		expect(alpha.payload.listings.every((l) => l.otherAsset === null)).toBe(true);
	});
});

describe('GET /api/bazaar/context', () => {
	it('finds peers with the same capability key the arbitrage view groups by', async () => {
		const resource = encodeURIComponent('https://alpha.example/api/token-safety/:address');
		const { status, payload } = await invoke(contextHandler, `/api/bazaar/context?resource=${resource}`);
		expect(status).toBe(200);
		// beta's token-safety is a peer; holder-analysis takes the same argument
		// but is a different product. The old copy of the key could not see past
		// the `:address` placeholder at all, so it reported zero peers here.
		expect(payload.stats.peerCount).toBe(1);
		expect(payload.stats.peerPriceMinAtomic).toBe(20_000);
	});

	it('cites by kind, so every [n] lands on the anchor it describes', () => {
		const target = { resource: 'https://solo.example/api/thing', facilitator: FAC_A, serviceName: 'Thing' };
		const citations = buildCitations({ target, peers: [], providerSiblings: [{}] });
		expect(citations.map((c) => c.kind)).toEqual(['provider', 'facilitator', 'siblings']);
		const out = deterministicSummary({ target, targetPrice: 1000, peerPrices: [], providerSiblings: [{}], citations });
		const refs = [...out.summary.matchAll(/(\S+) \[(\d+)\]/g)].map((m) => citations[Number(m[2]) - 1]?.kind);
		expect(refs).toEqual(['provider', 'siblings', 'facilitator']);
		expect(out.summary).toContain('solo.example [1]');
	});
});

describe('bazaar-client sweep bounds', () => {
	it('pages facilitators at 200 whatever response limit the caller asked for', async () => {
		const { status } = await invoke(listHandler, '/api/bazaar/list?limit=1&maxItems=5000');
		expect(status).toBe(200);
		const pages = fetchCalls.filter((u) => u.includes('/discovery/resources'));
		expect(pages.length).toBeGreaterThan(0);
		for (const u of pages) expect(new URL(u).searchParams.get('limit')).toBe('200');
	});

	it('rounds maxItems up to a few sweep sizes so arbitrary values share one sweep', async () => {
		expect([1, 7, 500].map(sweepSize)).toEqual([500, 500, 500]);
		expect([501, 2999, 3000, 4000, 99999, 'x'].map(sweepSize)).toEqual([1000, 3000, 3000, 5000, 5000, 500]);

		const baz = new Bazaar();
		await baz.listCached({ type: 'http', maxItems: 7 });
		const afterFirst = fetchCalls.length;
		await baz.listCached({ type: 'http', maxItems: 123 });
		await baz.listCached({ type: 'http', maxItems: 499 });
		expect(fetchCalls).toHaveLength(afterFirst);
	});

	it('keeps caller-named facilitator sweeps from evicting the platform catalog', async () => {
		const platform = new Bazaar();
		await platform.listCached({ type: 'http', maxItems: 3000 });
		const afterPlatform = fetchCalls.length;

		for (let i = 0; i < 20; i++) {
			await new Bazaar({ facilitators: [`https://custom-${i}.test`], untrusted: true }).listCached({ type: 'http' });
		}
		const afterCustom = fetchCalls.length;
		expect(afterCustom).toBeGreaterThan(afterPlatform);

		await platform.listCached({ type: 'http', maxItems: 3000 });
		expect(fetchCalls).toHaveLength(afterCustom);
	});

	it('caps how many facilitators one request may name', () => {
		const urls = Array.from({ length: 12 }, (_, i) => `https://f${i}.test`);
		expect(new Bazaar({ facilitators: urls, untrusted: true }).facilitators).toHaveLength(MAX_CUSTOM_FACILITATORS);
		// Configured lists are trusted and kept whole.
		expect(new Bazaar({ facilitators: urls }).facilitators).toHaveLength(12);
	});
});
