// What the "Fresh from the Forge" strip shows for one answer from
// /api/forge-gallery?scope=community. Pure, so the decision is testable
// without a page; src/forge-showcase.js renders it on /forge and Studio.

/** Cards shown at most, after near-duplicate prompts are folded together. */
export const SHOWCASE_MAX = 12;

/**
 * Fold near-identical prompts into one card: people re-roll the same prompt,
 * and a strip of six teapots sells nothing.
 */
export function dedupeCreations(all, max = SHOWCASE_MAX) {
	const list = Array.isArray(all) ? all : [];
	const seen = new Set();
	return list
		.filter((c) => {
			const key = String(c?.prompt || c?.id || '')
				.toLowerCase()
				.replace(/\s+/g, ' ')
				.trim();
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.slice(0, max);
}

/**
 * Decide the strip's state.
 *   { ok, data, sort }  ok is res.ok, data the parsed body, sort 'fresh' | 'top'
 * Returns { kind, creations } where kind is one of:
 *   'error'      the server answered with an error status: show the retryable
 *                error state (an error body has no `enabled`, so treating it
 *                as data would make a failure look like an empty feed)
 *   'hidden'     no durable store, or nothing forged yet: no hollow strip
 *   'empty-top'  Top this week has no votes yet: keep the strip and its
 *                toggle, and point back to Fresh
 *   'cards'      render `creations`
 */
export function showcaseView({ ok = true, data, sort = 'fresh' } = {}) {
	if (!ok) return { kind: 'error', creations: [] };
	if (!data?.enabled) return { kind: 'hidden', creations: [] };
	const creations = dedupeCreations(data.creations);
	if (creations.length === 0) return { kind: sort === 'top' ? 'empty-top' : 'hidden', creations: [] };
	return { kind: 'cards', creations };
}
