// The playable X card, in one place.
//
// X draws a page inside a post when the shared page says
// `twitter:card = player` and names an HTTPS frame in `twitter:player`. Every
// shareable 3D page (avatars, agents, models, on-chain agents) points at the
// same small frame, /embed/card (api/x-card.js), and asks this module for its
// tags, so there is one switch and one set of dimensions.
//
// The switch: X has documented player cards as needing its approval, and a card
// it refuses may show nothing at all, which would be worse than the still
// picture. So the tags stay off until X_PLAYER_CARD_APPROVED=1. Adding
// ?card=player to one link turns them on for that link only, which is how to
// try a real post without touching any link already shared.

import { normalizeStoredUrl } from './r2.js';

export const PLAYER_SIZE = 480;

const esc = (s) =>
	String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * Whether this request's page should ask X for a player card.
 * @param {URL} [url] the request URL
 */
export function playerCardsOn(url) {
	return process.env.X_PLAYER_CARD_APPROVED === '1' || url?.searchParams.get('card') === 'player';
}

/**
 * The frame X loads: one of `avatar` or `agent` (a uuid) or `src` (a GLB URL).
 * @param {string} origin
 * @param {{avatar?: string, agent?: string, src?: string, title?: string}} what
 */
export function cardFrameUrl(origin, what) {
	const q = new URLSearchParams();
	for (const key of ['avatar', 'agent', 'src', 'title']) if (what[key]) q.set(key, what[key]);
	return `${origin}/embed/card?${q}`;
}

/** `twitter:card` and, for a player, its frame. Pass a falsy URL for the still picture. */
export function twitterCardTags(playerUrl) {
	if (!playerUrl) return '<meta name="twitter:card" content="summary_large_image">';
	return [
		'<meta name="twitter:card" content="player">',
		`<meta name="twitter:player" content="${esc(playerUrl)}">`,
		`<meta name="twitter:player:width" content="${PLAYER_SIZE}">`,
		`<meta name="twitter:player:height" content="${PLAYER_SIZE}">`,
	].join('\n\t');
}

// The hosts a model may come from when it is shown under our name. The server
// twin of TRUSTED_ASSET_HOST_RE in src/shared/safe-model-url.js; keep in step.
const TRUSTED_MODEL_HOST_RE =
	/(^|\.)(three\.ws|r2\.dev|storage\.googleapis\.com|mypinata\.cloud|pinata\.cloud|ipfs\.io|dweb\.link|arweave\.net)$/i;

/**
 * The absolute https URL of a model a card may show, or null for anything we do
 * not host or trust. Links to our bucket's raw domain become /cdn/ links.
 * @param {unknown} raw
 * @param {string} origin
 * @returns {string|null}
 */
export function cardModelUrl(raw, origin) {
	if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return null;
	let u;
	try {
		// Resolved by the parser the browser uses, never judged by a prefix:
		// "/\evil.com" starts with one slash and still leaves the site.
		u = new URL(raw.trim(), origin);
	} catch {
		return null;
	}
	const ours = u.origin === new URL(origin).origin;
	if (!ours && (u.protocol !== 'https:' || !TRUSTED_MODEL_HOST_RE.test(u.hostname))) return null;
	try {
		return normalizeStoredUrl(u.href) || u.href;
	} catch {
		return u.href; // object storage unconfigured: the URL is already usable
	}
}
