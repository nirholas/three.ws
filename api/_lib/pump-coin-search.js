// pump.fun's coin search, the one listing route that still answers per query.
//
// On 2026-11-25 pump.fun retired GET /coins/<mint> (404 "Cannot GET" for every
// mint) and started ignoring `searchTerm` on GET /coins, which then returned the
// market-cap board whatever the query; by 2026-12-08 GET /coins answers 404. GET /coins/search-unrestricted is what
// its own site uses: keyed by `searchTerm`, it returns full coin records (name,
// symbol, image, creator, complete, usd_market_cap, supply, pools). It searches
// several chains and fuzzy-matches, so callers keep Solana rows only and, for
// a single coin, an exact mint match only. Listings no longer carry the
// bonding-curve virtual reserves; read those on-chain when needed.
//
// No imports on purpose: services/pump-claims ships api/_lib in its image and
// reaches this through api/_lib/pump-search.js.

export const PUMP_SEARCH_BASE = process.env.PUMP_FRONTEND_BASE || 'https://frontend-api-v3.pump.fun';

// CAIP-2 id pump.fun stamps on Solana mainnet rows.
export const SOLANA_MAINNET_CHAIN_ID = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';

/** The search URL for a name, symbol or mint. */
export function pumpSearchUrl(term, limit = 30) {
	const url = new URL('/coins/search-unrestricted', PUMP_SEARCH_BASE);
	url.searchParams.set('searchTerm', String(term));
	url.searchParams.set('limit', String(Math.max(1, Math.floor(limit))));
	url.searchParams.set('offset', '0');
	return url.toString();
}

/**
 * The listing pump.fun's search route serves with an empty term, in `sort`
 * order (newest first). GET /coins, the old listing route, answers 404 "Cannot
 * GET /coins" since 2026-12-08. With no term the route honours
 * sort=created_timestamp (newest launches) and sort=last_trade_timestamp
 * (recently traded) but not a market-cap sort, and it lists every chain, so
 * callers keep solanaSearchRows() of it.
 */
export function pumpListingUrl({ sort, limit = 50 }) {
	const url = new URL(pumpSearchUrl('', Math.min(100, limit)));
	url.searchParams.set('sort', String(sort));
	url.searchParams.set('order', 'DESC');
	url.searchParams.set('includeNsfw', 'false');
	return url.toString();
}

/**
 * pump.fun's live board: the Solana coins being traded and streamed right now,
 * with market cap, price and 24h volume. It holds a few dozen rows at most and
 * ignores `sort`; callers rank it themselves.
 */
export function pumpLiveBoardUrl() {
	const url = new URL('/coins/currently-live', PUMP_SEARCH_BASE);
	url.searchParams.set('offset', '0');
	url.searchParams.set('limit', '50');
	url.searchParams.set('includeNsfw', 'false');
	return url.toString();
}

/**
 * The pump.fun launches among solanaSearchRows(): the search route indexes every
 * Solana token (other launchpads, listed assets), and stamps a pump.fun launch
 * `program: "pump"`. A row without the field is the legacy pump.fun-only shape
 * and kept. Returns null when the body is not a coin list.
 */
export function pumpLaunchRows(body) {
	return solanaSearchRows(body)?.filter((c) => c.program === undefined || c.program === 'pump') ?? null;
}

/** The search URL that returns the coin record for `mint`. */
export function pumpCoinSearchUrl(mint) {
	return pumpSearchUrl(mint, 5);
}

// Page size for the creator listing. Pages of 50 are exact; a larger `limit`
// returns an arbitrary subset (limit=100 gave 70 of a creator's 117 coins).
export const PUMP_CREATOR_PAGE = 50;

/**
 * One page of the coins a creator launched, newest first. Replaces
 * GET /coins/user-created-coins/<creator>, retired on 2026-11-25, and then
 * GET /coins?creator=, retired on 2026-12-08 with the rest of that route. The
 * search route honours the same `creator` filter with an empty term (verified
 * 2026-12-08: every row matches and pages of 50 do not overlap).
 */
export function pumpCreatorCoinsUrl(creator, offset = 0) {
	const url = new URL('/coins/search-unrestricted', PUMP_SEARCH_BASE);
	url.searchParams.set('searchTerm', '');
	url.searchParams.set('creator', String(creator));
	url.searchParams.set('offset', String(Math.max(0, Math.floor(offset))));
	url.searchParams.set('limit', String(PUMP_CREATOR_PAGE));
	url.searchParams.set('sort', 'created_timestamp');
	url.searchParams.set('order', 'DESC');
	url.searchParams.set('includeNsfw', 'true');
	return url.toString();
}

/**
 * Every coin a creator launched, up to `max`, paging the listing route.
 * `getJson(url)` is the caller's own fetcher (parsed body, or null on
 * failure), so this module stays import-free. Returns null when any page
 * fails: a partial list would under-count the creator's launches.
 *
 * @param {(url: string) => Promise<any>} getJson
 * @param {string} creator
 * @param {{ max?: number }} [opts]
 * @returns {Promise<Array<object>|null>}
 */
export async function collectCreatorCoins(getJson, creator, { max = 200 } = {}) {
	const out = [];
	for (let offset = 0; offset < max; offset += PUMP_CREATOR_PAGE) {
		const rows = rowsFrom(await getJson(pumpCreatorCoinsUrl(creator, offset)));
		if (!rows) return null;
		out.push(...rows.filter((c) => c && c.creator === creator));
		if (rows.length < PUMP_CREATOR_PAGE) break;
	}
	return out.slice(0, max);
}

/** Pull the coin array out of either accepted search envelope. */
function rowsFrom(body) {
	if (Array.isArray(body)) return body;
	if (Array.isArray(body?.coins)) return body.coins;
	return null;
}

/** The exact-mint coin record from a search response, or null. */
export function pickPumpCoin(body, mint) {
	const rows = rowsFrom(body);
	if (!rows) return null;
	return rows.find((c) => c && c.mint === mint) || null;
}

/**
 * Solana, non-NSFW rows from a search response, in pump.fun's order. Rows from
 * other chains are dropped; a row without a chain id is the Solana-only legacy
 * shape and kept. Returns null when the body is not a coin list.
 */
export function solanaSearchRows(body, { includeNsfw = false } = {}) {
	const rows = rowsFrom(body);
	if (!rows) return null;
	return rows.filter((c) => {
		if (!c || typeof c.mint !== 'string' || c.mint.length < 32) return false;
		if (c.chain_id && c.chain_id !== SOLANA_MAINNET_CHAIN_ID) return false;
		if (!includeNsfw && c.nsfw === true) return false;
		return true;
	});
}
