// The wall of real creations on the Hub's Home view. This module turns the
// public gallery feed (GET /api/forge-gallery?scope=community) into the tiles
// the wall paints. Pure, so tests/hub.test.js can pin it.
//
// A prompt and a preview URL are written by whoever made the model, so both are
// treated as untrusted: the id must be a UUID (it becomes a path), the image
// must be https or a same-origin path, and the text is only ever shortened here
// (src/hub/main.js escapes it when it paints).

export const WALL_SIZE = 9;
/** Ask for more than the wall holds, so creations without a usable preview can be skipped. */
export const WALL_FETCH = 24;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TITLE_MAX = 72;
const TAB_MAX = 30;
const PROMPT_MAX = 1000;

function imageUrl(raw) {
	if (typeof raw !== 'string' || /[\u0000- \\"'<>]/.test(raw)) return '';
	if (/^\/(?!\/)/.test(raw)) return raw;
	return /^https:\/\/[^/]+\//i.test(raw) ? raw : '';
}

/** Cut at a word boundary, so a title never ends mid-word. */
export function shorten(text, max) {
	const t = String(text || '').replace(/\s+/g, ' ').trim();
	if (t.length <= max) return t;
	const cut = t.slice(0, max - 3);
	const at = cut.lastIndexOf(' ');
	return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.]+$/, '')}...`;
}

const sentence = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** [{ id, href, img, title, tab, prompt }] for the creations that can be shown, newest first as served. */
export function wallTiles(payload, limit = WALL_SIZE) {
	const list = Array.isArray(payload?.creations) ? payload.creations : [];
	const out = [];
	const seen = new Set();
	for (const c of list) {
		if (out.length >= limit) break;
		const id = typeof c?.id === 'string' ? c.id.toLowerCase() : '';
		const img = imageUrl(c?.preview_image_url);
		const prompt = String(c?.prompt || '').replace(/\s+/g, ' ').trim().slice(0, PROMPT_MAX);
		if (!UUID.test(id) || seen.has(id) || !img || !prompt) continue;
		seen.add(id);
		out.push({ id, href: `/m/${id}`, img, title: sentence(shorten(prompt, TITLE_MAX)), tab: sentence(shorten(prompt, TAB_MAX)), prompt });
	}
	return out;
}
