// @ts-check
// One check for "does this listing still show three.ws", shared by the
// listings CLI (scripts/listings.mjs --verify, which writes the verdict back to
// data/listings.json) and the daily sameAs cron (api/cron/same-as-health.js,
// which pages ops when an official profile disappears).

/** What a page has to mention to count as still ours. */
export const LISTING_MATCH = /three\.ws|threews|three-ws|nirholas|FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump/i;

/**
 * Fetch one listing and report what it shows.
 *   ok: true    the page renders three.ws
 *   ok: false   the page is gone (404 or 410)
 *   ok: null    could not tell: blocked, errored, or rendered client side
 *
 * @param {{ url?: string|null, verify_url?: string, match?: string }} entry
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: boolean|null, note?: string }>}
 */
export async function verifyListing(entry, { timeoutMs = 20000 } = {}) {
	const target = entry.verify_url || entry.url;
	if (!target) return { ok: null, note: 'no url to fetch' };
	try {
		const res = await fetch(target, {
			redirect: 'follow',
			signal: AbortSignal.timeout(timeoutMs),
			headers: { 'user-agent': 'Mozilla/5.0 (compatible; three.ws-listings-check)' },
		});
		const body = await res.text();
		if (res.status === 404 || res.status === 410) return { ok: false, note: `HTTP ${res.status}, the page is gone` };
		if (res.status >= 400) return { ok: null, note: `HTTP ${res.status}` };
		const re = entry.match ? new RegExp(entry.match, 'i') : LISTING_MATCH;
		// Many directories render client side, so a missing name in the raw HTML is not proof of removal.
		return re.test(body) ? { ok: true } : { ok: null, note: 'name not in the server-rendered HTML, check by hand' };
	} catch (err) {
		return { ok: null, note: `fetch failed: ${err instanceof Error ? err.message : String(err)}` };
	}
}

/**
 * The entries published in the Organization sameAs: live and flagged same_as.
 * @template {{ same_as?: boolean|string, status?: string }} E
 * @param {{ entries: E[] }} db
 * @returns {E[]}
 */
export function sameAsEntries(db) {
	return db.entries.filter((e) => e.same_as && e.status === 'live');
}
