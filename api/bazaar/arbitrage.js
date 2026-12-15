// GET /api/bazaar/arbitrage
//
// Surfaces cross-venue / cross-provider price disparities across the merged
// x402 facilitator catalog. We group listings by a derived "capability key"
// (MCP tool name, or normalized HTTP service name / URL tail), then keep
// groups that (a) have at least two listings, (b) span more than one
// provider host or facilitator, and (c) carry a non-zero USDC price spread.
// The result is the x402 analog of a cross-venue arbitrage view: same
// thing, different price.
//
// Query params:
//   minSpreadPct: discard groups whose max/min - 1 is below this (default 0)
//   minProviders: require at least this many distinct provider hosts (default 2)
//   limit:        cap returned opportunities (default 100, max 500)
//
// Every listing in the response carries `live`, from an unpaid probe of its
// URL (api/_lib/x402/bazaar-liveness.js), and every opportunity a `payTarget`:
// the cheapest listing not known to be down, which "Pay cheapest" pays.

import { cors, json, error, wrap, serverError } from '../_lib/http.js';
import { allSourcesFailed, Bazaar, sourceErrorText } from '../_lib/x402/bazaar-client.js';
import { capabilityKey, tailFromUrl } from '../_lib/x402/bazaar-capability.js';
import {
	DEFAULT_MIN_PROVIDERS,
	findOpportunities,
	listingMethod,
	venueSpreadListings,
} from '../_lib/x402/bazaar-arbitrage.js';
import { withLiveness } from '../_lib/x402/bazaar-liveness.js';

// The grouping lives in api/_lib/x402/bazaar-arbitrage.js, shared with the
// bazaar MCP `find_arbitrage` tool; the capability key and the USD price live
// in bazaar-capability.js, shared with /context and /providers. Re-exported
// for the grouping tests.
export { capabilityKey, tailFromUrl, listingMethod, venueSpreadListings };

async function handler(req, res) {
	if (cors(req, res, { origins: '*', methods: 'GET,OPTIONS' })) return;
	if (req.method !== 'GET') return error(res, 405, 'method_not_allowed', 'GET only');

	const url = new URL(req.url, 'http://x');
	const minSpreadPct = clampNum(url.searchParams.get('minSpreadPct'), 0, 0, 10000);
	const minProviders = clampInt(url.searchParams.get('minProviders'), DEFAULT_MIN_PROVIDERS, 2, 10);
	const limit = clampInt(url.searchParams.get('limit'), 100, 1, 500);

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

	const opps = findOpportunities(items, { minSpreadPct, minProviders });

	// Each listing carries `live` (true, false, or null while unchecked) and each
	// opportunity a `payTarget`: the cheapest listing not known to be down.
	// Probes run in the background and never delay this response.
	const trimmed = withLiveness(opps.slice(0, limit));

	res.setHeader('cache-control', 'public, max-age=30, stale-while-revalidate=120');
	return json(res, 200, {
		count: trimmed.length,
		totalGroups: opps.length,
		opportunities: trimmed,
		updatedAt: new Date().toISOString(),
		sources: [
			...(httpRes.sources || []).map((s) => ({ ...s, type: 'http' })),
			...(mcpRes.sources || []).map((s) => ({ ...s, type: 'mcp' })),
		],
		// A partial outage leaves `sources` carrying ok:false rows and the
		// opportunity list quietly shorter. Ship the reasons alongside so the
		// page can name which facilitator dropped out instead of presenting a
		// degraded view as the whole market.
		errors: [
			...(httpRes.errors || []).map((e) => ({ ...e, type: 'http' })),
			...(mcpRes.errors || []).map((e) => ({ ...e, type: 'mcp' })),
		],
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
function clampNum(v, fallback, min, max) {
	if (v == null || v === '') return fallback;
	const n = Number(v);
	if (!Number.isFinite(n)) return fallback;
	return Math.max(min, Math.min(max, n));
}

export default wrap(handler);
