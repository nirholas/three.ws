// Cross-provider price gaps over the merged x402 catalog: the computation
// behind GET /api/bazaar/arbitrage and the bazaar MCP `find_arbitrage` tool.
//
// Listings are grouped by capability key (bazaar-capability.js). A group is an
// opportunity when it (a) has at least two listings, (b) spans `minProviders`
// distinct provider hosts, or at the default floor is one resource quoted at
// two prices by two facilitators, and (c) carries a non-zero USDC spread.

import { capabilityKey, hostOf, minUsdcAtomic, priceLabel } from './bazaar-capability.js';

// Two distinct provider hosts is the floor for calling a price gap arbitrage.
export const DEFAULT_MIN_PROVIDERS = 2;

// The HTTP verb a listing is called with. "Pay cheapest" used to send GET to
// every listing, so a POST endpoint answered 405 or charged for a request it
// could not serve. MCP tools are invoked through a session, never a verb.
export function listingMethod(it) {
	if (it.type === 'mcp') return null;
	const m = String(it.method || '').toUpperCase();
	return /^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(m) ? m : 'GET';
}

// The request body "Pay cheapest" sends to a POST/PUT/PATCH listing: the
// publisher's own example from its bazaar input (`input.body`), which ~99% of
// live POST listings carry (4,107 of 4,144 on 2026-12-14). Without it such a
// listing could only be opened in the catalog. Only a small JSON object
// qualifies: anything else (form bodies, arrays, a JSON Schema in place of an
// example, an oversized blob) returns null and the page keeps sending the
// buyer to the catalog. The body goes only to the listing's own endpoint, and
// the page shows it before paying.
export const MAX_EXAMPLE_BODY_BYTES = 2048;
const SCHEMA_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);

function looksLikeSchema(body) {
	if (body.type === 'object' && body.properties && typeof body.properties === 'object') return true;
	const values = Object.values(body);
	return values.length > 0 && values.every((v) => v && typeof v === 'object' && !Array.isArray(v) && SCHEMA_TYPES.has(v.type));
}

export function listingExampleBody(it) {
	const method = listingMethod(it);
	if (!method || method === 'GET' || method === 'HEAD') return null;
	const input = it.input;
	const body = input?.body;
	const bodyType = String(input?.bodyType || 'json').toLowerCase();
	if (bodyType !== 'json' || !body || typeof body !== 'object' || Array.isArray(body)) return null;
	if (!Object.keys(body).length || looksLikeSchema(body)) return null;
	let text;
	try { text = JSON.stringify(body); } catch { return null; }
	if (new TextEncoder().encode(text).length > MAX_EXAMPLE_BODY_BYTES) return null;
	return JSON.parse(text);
}

// The cross-venue case: one provider host, one resource, two facilitators
// quoting it at different prices. Returns only the listings that are actually
// part of such a gap, so a group that qualifies this way reports the venue
// spread rather than the vendor's unrelated per-endpoint price tiers.
export function venueSpreadListings(group) {
	const byResource = new Map();
	for (const entry of group) {
		const resource = entry.it.resource;
		if (!resource) continue;
		let bucket = byResource.get(resource);
		if (!bucket) {
			bucket = { facilitators: new Set(), min: entry.usdc, max: entry.usdc, entries: [] };
			byResource.set(resource, bucket);
		}
		bucket.facilitators.add(hostOf(entry.it.facilitator));
		bucket.min = Math.min(bucket.min, entry.usdc);
		bucket.max = Math.max(bucket.max, entry.usdc);
		bucket.entries.push(entry);
	}
	const out = [];
	for (const bucket of byResource.values()) {
		if (bucket.facilitators.size >= 2 && bucket.max > bucket.min) out.push(...bucket.entries);
	}
	return out;
}

// Every opportunity in `items`, largest absolute spread first.
//   minSpreadPct: drop groups whose (max - min) / min is below this percentage
//   minProviders: distinct provider hosts a group must span (>= 2)
export function findOpportunities(items, { minSpreadPct = 0, minProviders = DEFAULT_MIN_PROVIDERS } = {}) {
	const groups = new Map();
	for (const it of items) {
		const k = capabilityKey(it);
		if (!k) continue;
		const usdc = minUsdcAtomic(it);
		if (usdc == null) continue;
		if (!groups.has(k)) groups.set(k, []);
		groups.get(k).push({ it, usdc });
	}

	const opps = [];
	for (const [key, group] of groups) {
		if (group.length < 2) continue;
		// Internal pricing tiers on a single host aren't arbitrage, so a group
		// needs `minProviders` distinct hosts. At the default floor a single host
		// also qualifies when the same resource is quoted at two prices by two
		// facilitators, because that is a genuine cross-venue gap. A caller who
		// raises the floor is asking for genuinely competing providers, so that
		// escape hatch closes.
		const spansEnoughHosts = new Set(group.map(({ it }) => hostOf(it.resource)).filter(Boolean)).size >= minProviders;
		const list = spansEnoughHosts
			? group
			: (minProviders === DEFAULT_MIN_PROVIDERS ? venueSpreadListings(group) : []);
		if (list.length < 2) continue;

		const hosts = new Set(list.map(({ it }) => hostOf(it.resource)).filter(Boolean));
		const facilitators = new Set(list.map(({ it }) => hostOf(it.facilitator)).filter(Boolean));

		const prices = list.map((x) => x.usdc);
		const minAtomic = Math.min(...prices);
		const maxAtomic = Math.max(...prices);
		if (maxAtomic === minAtomic) continue;
		const spreadAtomic = maxAtomic - minAtomic;
		const spreadPct = (spreadAtomic / minAtomic) * 100;
		if (spreadPct < minSpreadPct) continue;

		const cheapest = list.find((x) => x.usdc === minAtomic);
		const expensive = list.find((x) => x.usdc === maxAtomic);
		const ref = list.find((x) => x.it.serviceName) || list[0];
		const ref_it = ref.it;

		const providers = list
			.slice()
			.sort((a, b) => a.usdc - b.usdc)
			.map(({ it, usdc }) => ({
				host: hostOf(it.resource),
				facilitator: hostOf(it.facilitator),
				resource: it.resource,
				toolName: it.toolName || null,
				method: listingMethod(it),
				exampleBody: listingExampleBody(it),
				serviceName: it.serviceName || null,
				type: it.type,
				priceAtomic: usdc,
				priceLabel: priceLabel(usdc),
				networks: it.networks || [],
				iconUrl: it.iconUrl || null,
			}));

		const tagSet = new Set();
		for (const { it } of list) for (const t of it.tags || []) tagSet.add(t);

		opps.push({
			key,
			type: ref_it.type,
			capability: ref_it.toolName || ref_it.serviceName || key.split(':')[1].replace(/-/g, ' '),
			serviceName: ref_it.serviceName || null,
			description: ref_it.description || '',
			iconUrl: ref_it.iconUrl || null,
			tags: [...tagSet].slice(0, 6),
			providerCount: hosts.size,
			facilitatorCount: facilitators.size,
			listingCount: list.length,
			minPriceAtomic: minAtomic,
			maxPriceAtomic: maxAtomic,
			minPriceLabel: priceLabel(minAtomic),
			maxPriceLabel: priceLabel(maxAtomic),
			spreadAtomic,
			spreadPct,
			cheapest: {
				host: hostOf(cheapest.it.resource),
				facilitator: hostOf(cheapest.it.facilitator),
				resource: cheapest.it.resource,
				toolName: cheapest.it.toolName || null,
				method: listingMethod(cheapest.it),
				exampleBody: listingExampleBody(cheapest.it),
				priceLabel: priceLabel(cheapest.usdc),
			},
			mostExpensive: {
				host: hostOf(expensive.it.resource),
				facilitator: hostOf(expensive.it.facilitator),
				resource: expensive.it.resource,
				toolName: expensive.it.toolName || null,
				method: listingMethod(expensive.it),
				priceLabel: priceLabel(expensive.usdc),
			},
			providers,
		});
	}

	// Largest absolute spread first; spread % is the tiebreaker so
	// micro-priced groups with big ratios don't bury larger-stake ones.
	opps.sort((a, b) => {
		if (b.spreadAtomic !== a.spreadAtomic) return b.spreadAtomic - a.spreadAtomic;
		return b.spreadPct - a.spreadPct;
	});

	return opps;
}
