// Per-creation <head> for the forge model page (/m/:id).
//
// /m/:id serves one static shell (pages/model.html) for every forge creation,
// and src/model-page.js fills in the model client-side. Anything that reads the
// HTML without running that script saw the same generic "3D Model" title, the
// brand card image, an og:url of /creations, and no structured data at all:
// a link unfurled on X as a stock card, and a model asked "what is this?" about
// a shared link (Grok under a post, an assistant fetching it for a user) had
// nothing to read but a loading skeleton.
//
// This module rewrites the shell's head per request with the creation's own
// title, description, canonical, Open Graph and Twitter tags (a
// summary_large_image card whose image is the PNG render of the model), and a
// schema.org 3DModel node carrying the GLB as its encoding, the render as its
// thumbnail, the creator, the date and the terms (api/_lib/creation-jsonld.js).
//
// It runs for every User-Agent, browsers included. That is deliberate: Grok
// Bot drives a real browser and xAI publishes no fetcher token to match on, so
// a crawler-only branch would miss exactly the reader this exists for. The head
// a crawler gets is therefore byte-for-byte the head a visitor gets.
//
// Safety rules this module holds itself to:
//   - Never fail a page: no creation, a slow or failing lookup, or any error
//     returns null and the caller serves the untouched shell.
//   - Never block on a slow lookup: one short timeout, then fall back.
//   - Bounded memory: a small TTL cache keyed by creation id, oldest evicted.

import { scriptJson, truncateChars } from '../api/_lib/safe-text.js';
import { creationJsonLd, renderPosterUrl, renderableGlb, POSTER_WIDTH, POSTER_HEIGHT } from '../api/_lib/creation-jsonld.js';
import { isIndexableCreation } from '../api/_lib/seo-resources.js';
import { cardFrameUrl, cardModelUrl, playerCardsOn, twitterCardTags } from '../api/_lib/player-card.js';
import { breadcrumbListNode } from '../api/_lib/structured-data.js';
// The page's own pure helpers, so the server head and the hydrated page agree
// on which paths are creations and what a creation is called.
import { modelIdFromPath, creationName, creationPipelineDescription, creationAltText, describedMetaDescription } from '../src/model-lib.js';

const ORIGIN = 'https://three.ws';
const LOOKUP_TIMEOUT_MS = 2500;
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 500;

/** The creation id a request path names, or null when it is not /m/:id. */
export function creationIdFromPath(pathname) {
	const id = modelIdFromPath(pathname);
	return id ? id.toLowerCase() : null;
}

function htmlEscape(s) {
	return String(s ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

// Refined and image-to-3D prompts run to hundreds of characters of structured
// spec; a description quotes the opening of it and cuts on a word boundary.
function promptExcerpt(prompt, max = 160) {
	const p = String(prompt || '').trim().replace(/\s+/g, ' ');
	if (p.length <= max) return p;
	const cut = truncateChars(p, max);
	const space = cut.lastIndexOf(' ');
	return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`;
}

// A <title> past ~60 characters is cut in results. The name (up to 90 chars)
// keeps its full length in the H1 and JSON-LD; the title takes its opening on a
// word boundary, leaving room for the " · 3D Model · three.ws" suffix.
const TITLE_NAME_MAX = 44;
function titleName(name) {
	const n = String(name || '').trim();
	if (n.length <= TITLE_NAME_MAX) return n;
	const cut = truncateChars(n, TITLE_NAME_MAX);
	const space = cut.lastIndexOf(' ');
	return `${(space > TITLE_NAME_MAX * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '')}…`;
}

/**
 * Everything the head needs, derived from one public creation record (the
 * shape both getPublicCreation and GET /api/forge-creation return).
 */
export function creationMeta(creation, origin = ORIGIN) {
	const id = String(creation.id).toLowerCase();
	const pageUrl = `${origin}/m/${id}`;
	const name = creationName(creation);
	const by = creation.creatorUsername ? ` by @${creation.creatorUsername}` : '';
	// What the poster shows (Florence-2's detailed caption, else its caption)
	// leads when the creation was described; the prompt sentence otherwise.
	const described = describedMetaDescription(creation);
	const description =
		described ||
		creationPipelineDescription(creation) ||
		`3D model${by} on three.ws, generated from the prompt "${promptExcerpt(creation.prompt)}". View it in 3D and AR, download the GLB, or remix it.`;
	const imageAlt = described ? creationAltText(creation) : `${name}, a 3D model on three.ws`;
	// The renderer gets the light delivery variant when it exists, the original
	// otherwise, and neither when both are past its size cap.
	const posterGlb = renderableGlb([
		{ url: creation.web_glb_url, sizeBytes: creation.web_size_bytes },
		{ url: creation.glb_url, sizeBytes: creation.size_bytes },
	]);
	const poster = posterGlb ? renderPosterUrl(origin, posterGlb) : null;
	const image = poster || creation.preview_image_url || `${origin}/og-image.png`;
	const jsonLd = creationJsonLd({
		origin,
		pageUrl,
		name,
		description,
		glbUrl: creation.glb_url,
		glbSizeBytes: creation.size_bytes,
		thumbnailUrl: poster || creation.preview_image_url || null,
		image,
		creator: creation.creatorUsername
			? { username: creation.creatorUsername, displayName: creation.creatorDisplayName }
			: null,
		dateCreated: creation.created_at,
		keywords: [
			...(creation.model_category && creation.model_category !== 'other' ? [creation.model_category] : []),
			...(Array.isArray(creation.described?.tags) ? creation.described.tags : []),
		],
	});
	// Home > Creations > this model: the same trail the page's back link walks.
	const breadcrumb = breadcrumbListNode(
		[
			{ name: 'Home', path: '/' },
			{ name: 'Creations', path: '/creations' },
			{ name, path: `/m/${id}` },
		],
		origin,
	);
	return { pageUrl, title: `${titleName(name)} · 3D Model · three.ws`, name, description, imageAlt, image, imageIsPoster: Boolean(poster), jsonLd, breadcrumb };
}

// Replace a whole tag matched by `re`, or queue it for insertion before
// </head>. Rebuilding the whole tag also drops the shell's data-i18n-attr, so
// the runtime locale swap cannot put the generic string back over this one.
function setTag(head, re, tag, missing) {
	if (re.test(head)) return head.replace(re, () => tag);
	missing.push(tag);
	return head;
}

const metaRe = (attr, key) => new RegExp(`<meta\\b[^>]*\\b${attr}=["']${key}["'][^>]*>`, 'i');

/**
 * Rewrite the model shell's head for one creation. Pure.
 *
 * @param {string} html      the model.html shell
 * @param {object} creation  public creation record
 * @param {string} [origin]
 * @param {{player?: boolean}} [o]  play the model inside an X post
 * @returns {string|null}    null when the shell has no <head>
 */
export function rewriteCreationHead(html, creation, origin = ORIGIN, { player = false } = {}) {
	const headMatch = /<head[^>]*>[\s\S]*?<\/head>/i.exec(html);
	if (!headMatch) return null;
	const m = creationMeta(creation, origin);
	const t = htmlEscape(m.title);
	const d = htmlEscape(m.description);
	const img = htmlEscape(m.image);
	const alt = htmlEscape(m.imageAlt);
	const missing = [];
	let head = headMatch[0];

	head = setTag(head, /<title[^>]*>[\s\S]*?<\/title>/i, `<title>${t}</title>`, missing);
	head = setTag(head, metaRe('name', 'description'), `<meta name="description" content="${d}" />`, missing);
	head = setTag(head, /<link\b[^>]*rel=["']canonical["'][^>]*>/i, `<link rel="canonical" href="${htmlEscape(m.pageUrl)}" />`, missing);
	head = setTag(head, metaRe('property', 'og:type'), '<meta property="og:type" content="website" />', missing);
	head = setTag(head, metaRe('property', 'og:url'), `<meta property="og:url" content="${htmlEscape(m.pageUrl)}" />`, missing);
	head = setTag(head, metaRe('property', 'og:title'), `<meta property="og:title" content="${t}" />`, missing);
	head = setTag(head, metaRe('property', 'og:description'), `<meta property="og:description" content="${d}" />`, missing);
	head = setTag(head, metaRe('property', 'og:image'), `<meta property="og:image" content="${img}" />`, missing);
	head = setTag(head, metaRe('property', 'og:image:alt'), `<meta property="og:image:alt" content="${alt}" />`, missing);
	if (m.imageIsPoster) {
		head = setTag(head, metaRe('property', 'og:image:width'), `<meta property="og:image:width" content="${POSTER_WIDTH}" />`, missing);
		head = setTag(head, metaRe('property', 'og:image:height'), `<meta property="og:image:height" content="${POSTER_HEIGHT}" />`, missing);
	} else {
		// A fallback image has its own proportions; claiming 1200x630 for it
		// would make an unfurler crop it wrong.
		head = head.replace(metaRe('property', 'og:image:width'), '').replace(metaRe('property', 'og:image:height'), '');
	}
	const model = player ? cardModelUrl(creation.web_glb_url || creation.glb_url, origin) : null;
	head = setTag(head, metaRe('name', 'twitter:card'), twitterCardTags(model && cardFrameUrl(origin, { src: model, title: m.name })), missing);
	head = setTag(head, metaRe('name', 'twitter:title'), `<meta name="twitter:title" content="${t}" />`, missing);
	head = setTag(head, metaRe('name', 'twitter:description'), `<meta name="twitter:description" content="${d}" />`, missing);
	head = setTag(head, metaRe('name', 'twitter:image'), `<meta name="twitter:image" content="${img}" />`, missing);
	head = setTag(head, metaRe('name', 'twitter:image:alt'), `<meta name="twitter:image:alt" content="${alt}" />`, missing);
	// Unlisted models resolve for anyone with the link and rejected ones stay
	// reachable for their maker, but neither is in the gallery or the creations
	// sitemap, so neither should be indexed from a stray link. Public models
	// keep whatever the shell says (it says nothing, which means index).
	if (!isIndexableCreation(creation)) {
		head = setTag(head, metaRe('name', 'robots'), '<meta name="robots" content="noindex, follow" />', missing);
	}

	// The shell carries no JSON-LD of its own today; drop any that a build
	// step adds for the shell route so the page never describes two things.
	head = head.replace(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>\s*/gi, '');
	missing.push(
		`<script type="application/ld+json">${scriptJson({ '@context': 'https://schema.org', '@graph': [m.jsonLd, m.breadcrumb] })}</script>`,
	);
	head = head.replace(/<\/head>/i, () => `\t${missing.join('\n\t')}\n</head>`);

	let out = html.slice(0, headMatch.index) + head + html.slice(headMatch.index + headMatch[0].length);
	// The info column is drawn by src/model-page.js, so the raw HTML had no
	// heading and no prose for a crawler that does not run scripts (most AI
	// fetchers). Seed it with the model's H1 and description; the page script
	// replaces the section's contents on hydrate, so nothing renders twice.
	out = out.replace(
		/(<section\b[^>]*\bid=["']mp-info["'][^>]*>)(\s*)(<\/section>)/i,
		(_m, open, _ws, close) => `${open}<h1 class="mp-title">${htmlEscape(m.name)}</h1><p class="mp-kicker">${d}</p>${close}`,
	);
	return out;
}

/**
 * Build a cached renderer around a creation lookup. Production passes a direct
 * read of the public creation (api/_lib/forge-store.js getPublicCreation); the
 * Vite dev server passes a fetch of GET /api/forge-creation on its API upstream.
 *
 * @param {object} o
 * @param {(id:string)=>Promise<object|null>} o.loadCreation
 * @param {string} [o.origin]
 * @param {number} [o.ttlMs]
 * @param {number} [o.max]
 * @param {number} [o.timeoutMs]
 * @param {() => void} [o.onView] called once per creation page served
 * @returns {(pathname:string, html:string, url?:URL)=>Promise<string|null>}
 */
export function createCreationHeadRenderer({
	loadCreation,
	origin = ORIGIN,
	ttlMs = CACHE_TTL_MS,
	max = CACHE_MAX,
	timeoutMs = LOOKUP_TIMEOUT_MS,
	onView = null,
}) {
	const cache = new Map();

	async function lookup(id) {
		const hit = cache.get(id);
		if (hit && hit.expires > Date.now()) return hit.creation;
		let timer;
		const timeout = new Promise((resolve) => {
			timer = setTimeout(() => resolve(undefined), timeoutMs);
		});
		let creation;
		try {
			creation = await Promise.race([loadCreation(id), timeout]);
		} finally {
			clearTimeout(timer);
		}
		// undefined is a timeout: do not cache it, the next request retries.
		if (creation === undefined) return null;
		const value = creation && creation.glb_url ? creation : null;
		cache.delete(id);
		cache.set(id, { creation: value, expires: Date.now() + ttlMs });
		while (cache.size > max) cache.delete(cache.keys().next().value);
		return value;
	}

	return async function renderCreationHead(pathname, html, url = null) {
		const id = creationIdFromPath(pathname);
		if (!id) return null;
		try {
			const creation = await lookup(id);
			if (!creation) return null;
			// Aggregate share-funnel hook: a creation page was served. Crawlers and
			// unfurl bots land here too, so reports label it "page loads".
			if (typeof onView === 'function') {
				try { onView(); } catch { /* a counter must never break a page */ }
			}
			return rewriteCreationHead(html, creation, origin, { player: playerCardsOn(url) });
		} catch (err) {
			console.error(`[creation-head] ${pathname} fell back to the static shell:`, err?.message);
			return null;
		}
	};
}

/** Lookup for a server that holds the database: the same visibility rules as the API. */
export async function loadPublicCreation(id) {
	const { getPublicCreation } = await import('../api/_lib/forge-store.js');
	return getPublicCreation({ id });
}

/** Lookup through the public JSON API, for the dev server that proxies /api upstream. */
export function apiCreationLoader(apiBase) {
	return async (id) => {
		const r = await fetch(`${apiBase}/api/forge-creation?id=${encodeURIComponent(id)}`, {
			headers: { accept: 'application/json' },
		});
		if (r.status === 404) return null;
		if (!r.ok) throw new Error(`forge-creation answered ${r.status}`);
		const body = await r.json();
		return body && body.creation ? body.creation : null;
	};
}
