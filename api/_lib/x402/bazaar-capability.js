// Shared catalog math for the aggregate bazaar views: /api/bazaar/arbitrage,
// /api/bazaar/context and /api/bazaar/providers.
//
// Two things live here, and every view has to agree on both:
//
//   1. The capability key: which listings count as "the same thing". The
//      arbitrage page and the context panel used to carry their own copies of
//      this logic. The context copy kept the old URL-tail rules, so the
//      "N peer listings" it cited was a different set from the opportunity the
//      user had just clicked through from.
//
//   2. The USD price of a listing. A listing quotes one atomic amount per
//      accepted asset. Only an asset we can identify as USDC is a dollar
//      price; anything else (a native coin priced in its own units, a euro or
//      yen stablecoin, an 18-decimal stablecoin, testnet USDC) is not, and
//      reading its atomic amount as 6-decimal USDC put fake "cheapest" rows on
//      the arbitrage tape and fake bands on provider profiles.

const STOP_WORDS = new Set([
	'api', 'apis', 'service', 'endpoint', 'endpoints', 'paid', 'free',
	'the', 'a', 'an', 'and', 'or', 'of', 'for', 'to', 'on', 'in', 'by',
	'tool', 'tools', 'mcp', 'http',
]);

function normalizeWord(s) {
	return String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').trim();
}

function tokenize(s) {
	return String(s || '')
		.toLowerCase()
		.split(/[^a-z0-9]+/g)
		.map((w) => w.trim())
		.filter((w) => w && !STOP_WORDS.has(w) && w.length >= 2);
}

// A trailing segment that is a route placeholder names the ARGUMENT, not the
// capability: `/api/token-safety/:solana_address` and
// `/api/holder-analysis/:solana_address` are different products that happen to
// take the same input. Treating the placeholder as the capability collapsed
// ten unrelated endpoints into one bogus "solana address" opportunity with a
// 1400% spread. Recognize the common placeholder spellings and walk back to the
// last literal segment instead.
const PLACEHOLDER_SEGMENT = /^(?::.+|\{.+\}|<.+>|\[.+\])$/;

// URL percent-encodes brace and angle placeholders inside a pathname, so a
// `{mint}` segment arrives as `%7Bmint%7D` and never matches the pattern above.
function decodeSegment(segment) {
	try { return decodeURIComponent(segment); } catch { return segment; }
}

// Many facilitators ship an empty serviceName and put the capability in the
// URL path with a random suffix:
//   /proxy/who-to-contact-api-97ccc0  →  "who-to-contact-api"
// Strip a single trailing hash-like segment so the same logical capability
// hosted by different providers collapses to the same key. The suffix has to
// carry a digit to count as a hash: an all-letter tail is the second half of
// the capability's own name, and eating it turned "token-safety" into "token",
// which then had too few tokens to key on at all.
const HASH_SUFFIX = /-(?![a-z]+$)[a-z0-9]{4,12}$/i;

export function tailFromUrl(url) {
	try {
		const u = new URL(url);
		const segments = u.pathname.replace(/\/+$/, '').split('/').filter(Boolean).map(decodeSegment);
		while (segments.length && PLACEHOLDER_SEGMENT.test(segments[segments.length - 1])) segments.pop();
		const tail = segments.pop() || '';
		return tail.replace(HASH_SUFFIX, '');
	} catch {
		return '';
	}
}

export function capabilityKey(it) {
	if (it.type === 'mcp' && it.toolName) {
		const k = normalizeWord(it.toolName);
		return k ? `mcp:${k}` : null;
	}
	// Prefer serviceName; single-token names are fine because the facilitator
	// chose them deliberately. URL-derived keys are noisier: a single short
	// path like /buy collides across totally unrelated services, so require
	// at least two informative tokens before treating them as a capability.
	const nameTokens = tokenize(it.serviceName).slice(0, 3);
	if (nameTokens.length && nameTokens.join('-').length >= 3) return `http:${nameTokens.join('-')}`;
	const urlTokens = tokenize(tailFromUrl(it.resource)).slice(0, 3);
	if (urlTokens.length >= 2 && urlTokens.join('-').length >= 6) return `http:${urlTokens.join('-')}`;
	return null;
}

export function hostOf(url) {
	try { return new URL(url).host; } catch { return ''; }
}

// The accepts that quote a real dollar price. `assetInfo` comes from the
// client's table of verified USDC contracts, keyed by address, so a symbol is
// only ever set for an asset we identified ourselves. A listing's own
// `extra.name` is never consulted: it is whatever the publisher typed.
export function usdcAccepts(accepts) {
	return (accepts || []).filter((a) => {
		const info = a?.assetInfo;
		return String(info?.symbol || '').toUpperCase() === 'USDC' && Number(info?.decimals ?? 6) === 6;
	});
}

// An atomic amount is a whole number of the asset's smallest unit. Some
// listings put a decimal string there ("0.015"); read as atomic USDC that is
// 0.000000015 USDC, which showed on the live tape as a "0 USDC" cheapest row
// with a 133,000,000% spread.
const ATOMIC = /^\d{1,30}$/;

// Cheapest positive USDC quote on a listing, in 6-decimal atomic units, or
// null when the listing has no USDC price we can trust.
export function minUsdcAtomic(item) {
	let min = null;
	for (const a of usdcAccepts(item?.accepts)) {
		const raw = String(a.amountAtomic ?? '').trim();
		if (!ATOMIC.test(raw)) continue;
		const n = Number(raw);
		if (Number.isSafeInteger(n) && n > 0 && (min == null || n < min)) min = n;
	}
	return min;
}

export function priceLabel(atomic) {
	if (atomic == null) return 'no USDC price';
	const n = atomic / 1_000_000;
	if (n === 0) return '0 USDC';
	if (n < 0.01) return `${n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')} USDC`;
	if (n < 1) return `${n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')} USDC`;
	return `${n.toFixed(2)} USDC`;
}
