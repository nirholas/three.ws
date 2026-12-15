// GET /api/bazaar/providers
// GET /api/bazaar/providers?host=<host>
//
// Aggregates the merged x402 catalog into per-provider profiles. A "provider"
// is the host of the resource URL (the actual API operator, not the facilitator
// that listed it). Each provider profile carries enough data to drive a
// Hunch-style reputation card: service count, price band, dominant categories,
// networks, facilitators discovered on, and the underlying listings.
//
// `limit` caps the directory (providers) in list mode and the `listings` array
// in host mode; `listingTotal` reports the provider's full listing count.

import { cors, json, error, wrap, serverError } from '../_lib/http.js';
import { allSourcesFailed, Bazaar, sourceErrorText } from '../_lib/x402/bazaar-client.js';
// Same USD reading as /api/bazaar/arbitrage: only verified USDC quotes count,
// so a provider's price band is never built from another asset's units.
import { hostOf, minUsdcAtomic, priceLabel, usdcAccepts } from '../_lib/x402/bazaar-capability.js';

// A listing with no USDC price either charges in something else (a native
// coin, another stablecoin, an asset we have not verified) or publishes no
// price at all. The profile used to show both as a bare dash. Name the first
// non-USDC quote instead, so a reader can tell "not comparable" from "no
// price". The amount is left out on purpose: without verified decimals an
// atomic amount is not a price. Both strings are the publisher's own data and
// the page renders them as text.
function otherAssetOf(it) {
	if (minUsdcAtomic(it) != null) return null;
	const usdc = new Set(usdcAccepts(it.accepts));
	const a = (it.accepts || []).find((x) => {
		if (usdc.has(x)) return false;
		const amt = String(x?.amountAtomic ?? '').trim();
		return amt !== '' && amt !== '0';
	});
	if (!a) return null;
	return { network: String(a.network || '').slice(0, 80), asset: String(a.asset || '').slice(0, 80) };
}

function median(nums) {
	if (!nums.length) return 0;
	const sorted = [...nums].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function summarize(host, items) {
	const prices = items.map(minUsdcAtomic).filter((n) => n != null);
	const otherAssetCount = items.filter((it) => otherAssetOf(it)).length;
	const tagFreq = new Map();
	const netSet = new Set();
	const facSet = new Set();
	const typeFreq = { http: 0, mcp: 0 };
	let icon = null;
	for (const it of items) {
		if (!icon && it.iconUrl) icon = it.iconUrl;
		typeFreq[it.type] = (typeFreq[it.type] || 0) + 1;
		for (const t of it.tags || []) tagFreq.set(t, (tagFreq.get(t) || 0) + 1);
		for (const n of it.networks || []) netSet.add(n);
		const fac = hostOf(it.facilitator);
		if (fac) facSet.add(fac);
	}
	const topTags = [...tagFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t]) => t);

	const minA = prices.length ? Math.min(...prices) : null;
	const maxA = prices.length ? Math.max(...prices) : null;
	const medA = prices.length ? median(prices) : null;

	return {
		host,
		iconUrl: icon,
		serviceCount: items.length,
		httpCount: typeFreq.http || 0,
		mcpCount: typeFreq.mcp || 0,
		networks: [...netSet],
		facilitators: [...facSet],
		topTags,
		minPriceAtomic: minA,
		maxPriceAtomic: maxA,
		medianPriceAtomic: medA,
		minPriceLabel: minA != null ? priceLabel(minA) : null,
		maxPriceLabel: maxA != null ? priceLabel(maxA) : null,
		medianPriceLabel: medA != null ? priceLabel(medA) : null,
		otherAssetCount,
	};
}

async function handler(req, res) {
	if (cors(req, res, { origins: '*', methods: 'GET,OPTIONS' })) return;
	if (req.method !== 'GET') return error(res, 405, 'method_not_allowed', 'GET only');

	const url = new URL(req.url, 'http://x');
	const wantHost = (url.searchParams.get('host') || '').toLowerCase().trim();
	const limit = clampInt(url.searchParams.get('limit'), 200, 1, 1000);

	const baz = new Bazaar();
	let httpRes, mcpRes;
	try {
		[httpRes, mcpRes] = await Promise.all([
			baz.listCached({ type: 'http', maxItems: 3000 }),
			baz.listCached({ type: 'mcp', maxItems: 3000 }),
		]);
	} catch (e) {
		console.error('[bazaar] facilitator error', e?.message || e);
		return serverError(res, 502, 'facilitator_error', e);
	}

	if (allSourcesFailed(httpRes, mcpRes)) {
		return error(res, 502, 'facilitator_error', sourceErrorText(httpRes, mcpRes));
	}

	const items = [...(httpRes.items || []), ...(mcpRes.items || [])];

	const byHost = new Map();
	for (const it of items) {
		const h = hostOf(it.resource);
		if (!h) continue;
		if (!byHost.has(h)) byHost.set(h, []);
		byHost.get(h).push(it);
	}

	if (wantHost) {
		const matched = byHost.get(wantHost);
		if (!matched || matched.length === 0) {
			return error(res, 404, 'not_found', `no listings for host ${wantHost}`);
		}
		const summary = summarize(wantHost, matched);

		// Listings sorted cheap to expensive so the profile reads like a price
		// ladder. Unknown-price items sink to the bottom. The array is capped by
		// `limit`: the largest provider in the live catalog carries ~3k listings,
		// which serialized to a 10 MB response and as many DOM rows.
		const listings = matched
			.map((it) => ({ it, p: minUsdcAtomic(it) }))
			.sort((a, b) => {
				if (a.p == null && b.p == null) return 0;
				if (a.p == null) return 1;
				if (b.p == null) return -1;
				return a.p - b.p;
			})
			.slice(0, limit)
			.map(({ it, p }) => ({
				type: it.type,
				resource: it.resource,
				toolName: it.toolName || null,
				serviceName: it.serviceName || null,
				description: it.description || '',
				iconUrl: it.iconUrl || null,
				tags: it.tags || [],
				networks: it.networks || [],
				method: it.method || null,
				facilitator: hostOf(it.facilitator),
				priceAtomic: p,
				priceLabel: p != null ? priceLabel(p) : null,
				otherAsset: otherAssetOf(it),
				accepts: it.accepts,
				extensions: it.extensions || [],
			}));

		res.setHeader('cache-control', 'public, max-age=30, stale-while-revalidate=120');
		return json(res, 200, { ...summary, listingTotal: matched.length, listings });
	}

	const providers = [...byHost.entries()]
		.map(([h, list]) => summarize(h, list))
		.sort((a, b) => b.serviceCount - a.serviceCount)
		.slice(0, limit);

	res.setHeader('cache-control', 'public, max-age=30, stale-while-revalidate=120');
	return json(res, 200, {
		count: providers.length,
		totalProviders: byHost.size,
		providers,
		updatedAt: new Date().toISOString(),
	});
}

// An absent query param arrives as null, and Number(null) is 0, not NaN: the
// unguarded version returned min instead of the fallback, so every default
// here silently collapsed to 1 (one catalog item per facilitator page).
function clampInt(v, fallback, min, max) {
	if (v == null || v === '') return fallback;
	const n = Number(v);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(min, Math.min(max, Math.floor(n)));
}

export default wrap(handler);
