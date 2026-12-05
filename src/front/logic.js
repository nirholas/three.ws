// Pure logic for the model archive (pages/front.html, served at /archive): URL state, the
// masonry column count and placement, and card text. No DOM, so every rule
// here is unit tested in tests/front-page.test.js.

/** The category chips, in display order. `id` is the API's model_category. */
export const CATEGORIES = Object.freeze([
	{ id: '', label: 'All' },
	{ id: 'avatar', label: 'Avatars', noun: 'avatar' },
	{ id: 'item', label: 'Items', noun: 'item' },
	{ id: 'accessory', label: 'Accessories', noun: 'accessory' },
	{ id: 'creature', label: 'Creatures', noun: 'creature' },
	{ id: 'vehicle', label: 'Vehicles', noun: 'vehicle' },
	{ id: 'scene', label: 'Scenes', noun: 'scene' },
]);

export const SORTS = Object.freeze([
	{ id: 'fresh', label: 'Latest' },
	{ id: 'top', label: 'Most liked' },
]);

const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id).filter(Boolean));

/** Read `?category=&sort=` into a valid state; anything unknown falls back to All / Latest. */
export function parseState(search) {
	const q = new URLSearchParams(search || '');
	const category = q.get('category') || '';
	return {
		category: CATEGORY_IDS.has(category) ? category : '',
		sort: q.get('sort') === 'top' ? 'top' : 'fresh',
	};
}

/** Where the archive is served (vercel.json `/archive/?`). The homepage at `/` forwards old `/?category=` links here. */
export const ARCHIVE_PATH = '/archive';

/** The query string for a state, omitting defaults so the plain archive stays `/archive`. */
export function stateToSearch({ category, sort }) {
	const q = new URLSearchParams();
	if (category && CATEGORY_IDS.has(category)) q.set('category', category);
	if (sort === 'top') q.set('sort', 'top');
	const s = q.toString();
	return s ? `?${s}` : '';
}

/** The archive URL for a state. */
export function archiveHref(state) {
	return `${ARCHIVE_PATH}${stateToSearch(state)}`;
}

/** The feed request for a state and an optional cursor. */
export function feedUrl({ category, sort }, cursor = null, limit = 24) {
	const q = new URLSearchParams({ scope: 'archive', limit: String(limit) });
	if (sort === 'top') q.set('sort', 'top');
	if (category) q.set('category', category);
	if (cursor) q.set('cursor', cursor);
	return `/api/forge-gallery?${q}`;
}

// Column breakpoints, by the width of the feed itself.
const BREAKPOINTS = [
	[1120, 4],
	[760, 3],
	[460, 2],
];

export function columnCount(width) {
	for (const [min, n] of BREAKPOINTS) if (width >= min) return n;
	return 1;
}

/**
 * Masonry placement: each card goes to the currently shortest column. Columns
 * share one width, so a card's height is proportional to its height/width
 * ratio and a column's height to the sum of its ratios plus one gap per card.
 * `gapRatio` is the gap divided by the column width. Returns the column index
 * for every card, in order. Deterministic, so a resize re-flows identically.
 */
export function placeCards(ratios, cols, gapRatio = 0) {
	const n = Math.max(1, cols | 0);
	const heights = new Array(n).fill(0);
	return ratios.map((r) => {
		let best = 0;
		for (let i = 1; i < n; i += 1) if (heights[i] < heights[best] - 1e-9) best = i;
		heights[best] += (Number.isFinite(r) && r > 0 ? r : 1) + gapRatio;
		return best;
	});
}

/** Height over width, clamped so a freak panorama or sliver cannot wreck a column. */
export function cardRatio(width, height) {
	if (!(width > 0) || !(height > 0)) return 1;
	return Math.min(Math.max(height / width, 0.4), 2.2);
}

/** The text a card shows and screen readers announce: the prompt, tidied and capped. */
export function cardTitle(item) {
	const raw = String(item?.prompt || '').replace(/\s+/g, ' ').trim();
	if (!raw) return 'Untitled model';
	return raw.length > 140 ? `${raw.slice(0, 137).trimEnd()}...` : raw;
}

/** Alt text: the vision caption describes the picture; fall back to the prompt. */
export function cardAlt(item) {
	const caption = String(item?.caption || '').trim();
	return caption || cardTitle(item);
}

/** "Make one like it": the Forge pre-filled with this card's prompt. */
export function remixHref(item) {
	const prompt = String(item?.prompt || '').trim().slice(0, 1000);
	return prompt ? `/forge?${new URLSearchParams({ prompt })}` : '/forge';
}

/** The empty state copy for a category with nothing in it yet. */
export function emptyCopy(category) {
	const c = CATEGORIES.find((x) => x.id === category && x.noun);
	if (!c) return { title: 'Nothing here yet', body: 'Be the first: describe something and the Forge makes it in 3D.' };
	return {
		title: `No ${c.label.toLowerCase()} yet`,
		body: `Be the first to make a 3D ${c.noun}. Describe it and the Forge builds it.`,
	};
}

/** Compact count for the intro line: 57667 -> "57,667". */
export function formatCount(n) {
	return Number.isFinite(n) && n > 0 ? Math.round(n).toLocaleString('en-US') : '';
}
