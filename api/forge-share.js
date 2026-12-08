/**
 * Share page for a Forge creation
 * --------------------------------
 * GET /api/forge-share?id=<creation_id>
 *
 * Wired via vercel.json: /forge/share/:id → /api/forge-share?id=$1
 *
 * One server-rendered page serves both audiences of a shared link:
 *   - a link-preview robot reads the Open Graph, Twitter Card, Farcaster Frame,
 *     oEmbed and JSON-LD tags in the head;
 *   - a person sees the model straight away: the poster is a plain <img> in the
 *     HTML, so it paints before any script runs, and <model-viewer> loads the
 *     light web GLB over it. No account, no app bundle, no redirect.
 *
 * A link that leads nowhere (missing, private, removed or failed) gets a
 * designed 404 page that is byte-identical in every one of those cases, so a
 * private model's link leaks nothing. A database outage gets a 503 that is
 * never cached.
 *
 * Mirrors the pattern in api/app-og.js and api/discover-detail.js.
 */

import { sql } from './_lib/db.js';
import { cors, wrap } from './_lib/http.js';
import { env } from './_lib/env.js';
import { isUuid } from './_lib/validate.js';
import { scriptJson, truncateChars, stripLoneSurrogates } from './_lib/safe-text.js';
import { creationJsonLd, renderableGlb } from './_lib/creation-jsonld.js';
import { normalizeStoredUrl } from './_lib/r2.js';

const MODEL_VIEWER_CDN = 'https://cdn.jsdelivr.net/npm/@google/model-viewer@4.4.0/dist/model-viewer.min.js';
// Same pinned build and integrity as pages/forge-embed.html, so one cached copy
// serves both pages.
const MODEL_VIEWER_SRI = 'sha384-wjsPzEO+lXOf7d9csIDfAQpPt2OKuUU3m0K9qsdKIuzX4N8czSF6hdh23eAbZa3p';

const CACHE_FINISHED = 'public, max-age=60, s-maxage=600, stale-while-revalidate=3600';
// A model still generating changes state within minutes.
const CACHE_PENDING = 'public, max-age=30, s-maxage=30';
// A dead link may come alive (a model made public again); keep it short.
const CACHE_MISSING = 'public, max-age=60, s-maxage=60';

// 'generating' is the only in-progress status the store writes. A row still
// generating after this long was abandoned mid-poll and will never finish by
// itself; the owner library calls it stalled at the same age
// (OWN_GENERATION_STALL_MS in api/_lib/forge-store.js, not imported here so
// this public page does not load the whole store and its storage clients).
const GENERATION_STALL_MS = 30 * 60 * 1000;

function stillGenerating(row) {
	if (row.status !== 'generating') return false;
	const started = Date.parse(row.created_at);
	return Number.isFinite(started) && Date.now() - started <= GENERATION_STALL_MS;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS' })) return;

	const url = new URL(req.url, 'http://x');
	const id = url.searchParams.get('id');
	const origin = env.APP_ORIGIN || 'https://three.ws';

	if (!id || !isUuid(id)) return sendMissing(res, origin);

	let row;
	try {
		// Private creations stay private: the same visibility rule as the
		// public read (getPublicCreation in api/_lib/forge-store.js).
		[row] = await sql`
			SELECT fc.id, fc.prompt, fc.title, fc.preview_image_url, fc.status,
			       fc.glb_url, fc.web_glb_url, fc.web_size_bytes, fc.size_bytes,
			       fc.model_category, fc.created_at,
			       u.username AS creator_username, u.display_name AS creator_display_name
			FROM forge_creations fc
			LEFT JOIN users u ON u.id = fc.user_id AND u.deleted_at IS NULL
			WHERE fc.id = ${id}
			  AND (fc.visibility IS NULL OR fc.visibility IN ('public', 'unlisted'))
			LIMIT 1
		`;
	} catch (err) {
		console.error('[forge-share] creation read failed:', err?.message);
		return sendUnavailable(res, origin, id);
	}

	const finished = Boolean(row) && row.status === 'done' && Boolean(row.glb_url);
	const pending = Boolean(row) && !finished && stillGenerating(row);
	if (!finished && !pending) return sendMissing(res, origin);

	const prompt = stripLoneSurrogates(String(row.prompt || '').trim());
	// The owner's rename names the page; otherwise the prompt does.
	const renamed = stripLoneSurrogates(String(row.title || '').trim());
	const title = renamed ? clip(renamed, 80) : prompt ? clip(prompt, 80) : 'Forged creation';
	const desc = `3D model forged on three.ws: "${title}"`;
	const pageUrl = `${origin}/forge/share/${id}`;
	const forgeUrl = `${origin}/forge?share=${id}`;
	const remixUrl = prompt ? `${origin}/forge?prompt=${encodeURIComponent(truncateChars(prompt, 1000))}` : `${origin}/forge`;
	const viewGlb = finished
		? renderableGlb([
				{ url: row.web_glb_url, sizeBytes: row.web_size_bytes },
				{ url: row.glb_url, sizeBytes: row.size_bytes },
			])
		: null;
	const previewImageUrl = normalizeStoredUrl(row.preview_image_url) || null;
	// The card image is /api/forge-og: a 1200x630 render of the finished model
	// as a JPEG of tens of KB, else the reference image letterboxed, else a text
	// card. It never answers an error, so the declared dimensions below are
	// always honest and the card is never blank (the raw /api/render/glb PNG it
	// replaces was hundreds of KB and answered JSON when a render failed).
	const ogImage = `${origin}/api/forge-og?id=${id}`;
	// What a person sees first: that same cached card for a finished model, so
	// the poster paints from one small image; the reference image while forging.
	const pageImage = viewGlb ? ogImage : previewImageUrl;
	// X player card: interactive embed when the GLB is ready, degrading to the
	// summary_large_image tags below for crawlers (Discord, Slack) that never
	// fetch twitter:player. X shows a player card only for an approved domain,
	// and an unapproved one renders nothing at all, so it is served only once
	// order 931's approval is recorded as X_PLAYER_CARD_APPROVED=1. Reuses
	// /forge/embed (pages/forge-embed.html), the model-viewer runtime the Forge
	// UI already serves, so there is no second embed implementation.
	const playerApproved = process.env.X_PLAYER_CARD_APPROVED === '1';
	const embedUrl = playerApproved && viewGlb
		? `${origin}/forge/embed?src=${encodeURIComponent(viewGlb)}&poster=${encodeURIComponent(ogImage)}&title=${encodeURIComponent(title)}`
		: null;
	const creator = row.creator_username
		? { username: row.creator_username, displayName: row.creator_display_name }
		: null;
	// Machine-readable description of the creation: the GLB, its render, the
	// creator when signed in, the date and the terms (api/_lib/creation-jsonld.js).
	const jsonLd = creationJsonLd({
		origin,
		pageUrl,
		name: title,
		description: desc,
		glbUrl: finished ? row.glb_url : null,
		glbSizeBytes: row.size_bytes,
		thumbnailUrl: pageImage || null,
		image: ogImage,
		creator,
		dateCreated: row.created_at,
		extra: { sameAs: `${origin}/m/${id}` },
	});
	// oEmbed discovery: /api/oembed resolves this exact shareUrl (extractForgeId
	// in api/agent-oembed.js) so Notion/Webflow/Discord auto-embed a live 3D
	// viewer when this URL is pasted, no manual snippet needed.
	const oembedJsonUrl = `${origin}/api/oembed?url=${encodeURIComponent(pageUrl)}&format=json`;

	res.statusCode = 200;
	res.setHeader('content-type', 'text/html; charset=utf-8');
	res.setHeader('cache-control', finished ? CACHE_FINISHED : CACHE_PENDING);
	res.end(
		renderPage({
			id,
			title,
			prompt,
			desc,
			pageUrl,
			forgeUrl,
			remixUrl,
			ogImage,
			pageImage,
			embedUrl,
			origin,
			oembedJsonUrl,
			jsonLd,
			creator,
			viewGlb,
			downloadUrl: finished ? row.glb_url : null,
		}),
	);
});

function sendMissing(res, origin) {
	res.statusCode = 404;
	res.setHeader('content-type', 'text/html; charset=utf-8');
	res.setHeader('cache-control', CACHE_MISSING);
	res.end(
		renderNotice({
			origin,
			heading: 'This model isn’t available',
			body: 'The link may be mistyped, or the model was made private or removed by its creator. You can make your own in about a minute.',
			actions: [
				{ href: `${origin}/forge`, label: 'Make your own', primary: true },
				{ href: `${origin}/gallery#forge-section`, label: 'Browse community models' },
			],
		}),
	);
}

function sendUnavailable(res, origin, id) {
	res.statusCode = 503;
	res.setHeader('content-type', 'text/html; charset=utf-8');
	res.setHeader('cache-control', 'no-store');
	res.setHeader('retry-after', '30');
	res.end(
		renderNotice({
			origin,
			heading: 'This model could not be loaded just now',
			body: 'Forge could not reach its model library for a moment. Nothing is wrong with the link. Try again in half a minute.',
			actions: [
				{ href: `${origin}/forge/share/${id}`, label: 'Try again', primary: true },
				{ href: `${origin}/forge`, label: 'Go to Forge' },
			],
		}),
	);
}

// The longest whole-character prefix that, with an ellipsis, fits `n` units.
function clip(s, n) {
	return s.length <= n ? s : `${truncateChars(s, n - 1).trimEnd()}…`;
}

function esc(s) {
	return String(s ?? '').replace(/[&<>"']/g, (c) =>
		({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);
}

function forgeCardUrl(origin) {
	const q = new URLSearchParams({
		s: 'build',
		t: 'Forge: AI 3D Model Generator',
		d: 'Type a prompt, or drop in a photo or a sketch, and get a downloadable textured 3D model.',
		p: '/forge',
	});
	return `${origin}/api/page-og?${q.toString()}`;
}

const BASE_CSS = `
:root{color-scheme:dark;--bg:#0b0d10;--ink:#ececf1;--dim:rgba(236,236,241,.62);--line:rgba(255,255,255,.1);--accent:#6ee7b7}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--ink);font-family:Inter,ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
a{color:inherit}
.bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px clamp(16px,4vw,32px);border-bottom:1px solid var(--line)}
.brand{display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:15px;text-decoration:none;border-radius:8px;padding:4px 6px;margin:-4px -6px}
.brand:hover{color:#fff}
.brand:focus-visible,.btn:focus-visible,.link:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 18px;border-radius:10px;border:1px solid var(--line);background:rgba(255,255,255,.04);color:var(--ink);font:600 14px/1 inherit;text-decoration:none;cursor:pointer;transition:background .14s,border-color .14s,transform .1s}
.btn:hover{background:rgba(255,255,255,.09);border-color:rgba(255,255,255,.22)}
.btn:active{transform:translateY(1px)}
.btn.primary{background:var(--accent);border-color:transparent;color:#06140e}
.btn.primary:hover{background:#8af0c6}
.link{color:var(--dim);text-decoration:underline;text-underline-offset:3px;border-radius:4px}
.link:hover{color:var(--ink)}
`;

function renderNotice({ origin, heading, body, actions }) {
	const card = forgeCardUrl(origin);
	return `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<title>${esc(heading)} · Forge · three.ws</title>
	<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
	<meta name="robots" content="noindex">
	<meta name="description" content="${esc(body)}">
	<meta name="theme-color" content="#0b0d10">
	<meta property="og:type" content="website">
	<meta property="og:site_name" content="three.ws">
	<meta property="og:title" content="Forge: AI 3D Model Generator · three.ws">
	<meta property="og:description" content="Type a prompt, or drop in a photo or a sketch, and get a downloadable textured 3D model.">
	<meta property="og:image" content="${esc(card)}">
	<meta property="og:image:width" content="1200">
	<meta property="og:image:height" content="630">
	<meta name="twitter:card" content="summary_large_image">
	<meta name="twitter:image" content="${esc(card)}">
	<link rel="shortcut icon" href="/favicon.ico">
	<style>${BASE_CSS}
.notice{min-height:calc(100vh - 64px);display:grid;place-items:center;padding:32px clamp(16px,5vw,48px)}
.notice-card{max-width:460px;text-align:center}
.glyph{width:56px;height:56px;margin:0 auto 20px;border-radius:16px;display:grid;place-items:center;border:1px solid var(--line);background:rgba(255,255,255,.03);color:var(--dim)}
h1{margin:0 0 10px;font-size:clamp(20px,4vw,26px);font-weight:600;letter-spacing:-.01em}
p{margin:0 0 24px;color:var(--dim);font-size:15px;line-height:1.55}
.actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}
	</style>
</head>
<body>
	<header class="bar"><a class="brand" href="${esc(origin)}/">three.ws</a></header>
	<main class="notice">
		<div class="notice-card">
			<div class="glyph" aria-hidden="true"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 3 7v10l9 5 9-5V7l-9-5Z"/><path d="m3 7 9 5 9-5"/><path d="M12 12v10"/></svg></div>
			<h1>${esc(heading)}</h1>
			<p>${esc(body)}</p>
			<div class="actions">
				${actions.map((a) => `<a class="btn${a.primary ? ' primary' : ''}" href="${esc(a.href)}">${esc(a.label)}</a>`).join('\n\t\t\t\t')}
			</div>
		</div>
	</main>
</body>
</html>`;
}

function renderPage(p) {
	const t = esc(p.title);
	const d = esc(p.desc);
	const creatorLine = p.creator
		? `<p class="by">by <a class="link" href="${esc(p.origin)}/u/${encodeURIComponent(p.creator.username)}">${esc(p.creator.displayName || p.creator.username)}</a></p>`
		: '';
	const img = p.pageImage
		? `<img class="share-poster" src="${esc(p.pageImage)}" alt="${t}" width="1200" height="630" fetchpriority="high" decoding="async">`
		: '';
	const viewer = p.viewGlb
		? `<model-viewer id="mv" src="${esc(p.viewGlb)}"${p.pageImage ? ` poster="${esc(p.pageImage)}"` : ''} alt="${t}, an interactive 3D model forged on three.ws" camera-controls auto-rotate auto-rotate-delay="800" rotation-per-second="16deg" interaction-prompt="none" shadow-intensity="1" shadow-softness="0.9" exposure="1.05" tone-mapping="aces" environment-image="/environments/gallery/env.hdr" ar ar-modes="webxr scene-viewer quick-look"></model-viewer>`
		: '';
	const stageNote = p.viewGlb
		? `<p class="stage-note" id="stage-note" role="status" hidden>The 3D view could not load here. <a class="link" href="${esc(p.forgeUrl)}">Open it in Forge</a> or download the file.</p>`
		: `<p class="stage-note pending" role="status"><span class="pulse" aria-hidden="true"></span>Still being forged. This usually takes a few minutes. <a class="link" href="${esc(p.forgeUrl)}">Watch it finish in Forge</a></p>`;
	const download = p.downloadUrl
		? `<a class="btn" href="${esc(p.downloadUrl)}" download>Download GLB</a>`
		: '';
	return `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<title>${t} · Forge · three.ws</title>
	<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
	<meta name="description" content="${d}">
	<meta name="theme-color" content="#0b0d10">

	<meta property="og:type" content="website">
	<meta property="og:site_name" content="three.ws">
	<meta property="og:title" content="${t} · Forge · three.ws">
	<meta property="og:description" content="${d}">
	<meta property="og:url" content="${esc(p.pageUrl)}">
	<meta property="og:image" content="${esc(p.ogImage)}">
	<meta property="og:image:width" content="1200">
	<meta property="og:image:height" content="630">
	<meta property="og:image:alt" content="${t} forged on three.ws">

	<meta name="twitter:card" content="${p.embedUrl ? 'player' : 'summary_large_image'}">
	<meta name="twitter:title" content="${t} · Forge · three.ws">
	<meta name="twitter:description" content="${d}">
	<meta name="twitter:image" content="${esc(p.ogImage)}">
	<meta name="twitter:creator" content="@trythreews">
	<meta name="twitter:site" content="@trythreews">
${p.embedUrl ? `\t<meta name="twitter:player" content="${esc(p.embedUrl)}">\n\t<meta name="twitter:player:width" content="480">\n\t<meta name="twitter:player:height" content="480">\n` : ''}
	<meta property="fc:frame" content="vNext">
	<meta property="fc:frame:image" content="${esc(p.ogImage)}">
	<meta property="fc:frame:image:aspect_ratio" content="1.91:1">
	<meta property="fc:frame:button:1" content="Forge your own →">
	<meta property="fc:frame:button:1:action" content="link">
	<meta property="fc:frame:button:1:target" content="${esc(p.remixUrl)}">

	<link rel="canonical" href="${esc(p.pageUrl)}">
	<link rel="alternate" type="application/json+oembed" href="${esc(p.oembedJsonUrl)}" title="${t} oEmbed">
	<link rel="shortcut icon" href="/favicon.ico">
	<script type="application/ld+json">${scriptJson({ '@context': 'https://schema.org', '@graph': [p.jsonLd] })}</script>
${p.viewGlb ? `\t<script src="/model-viewer-meshopt.js"></script>\n\t<script type="module" src="${MODEL_VIEWER_CDN}" integrity="${MODEL_VIEWER_SRI}" crossorigin="anonymous"></script>\n` : ''}
	<style>${BASE_CSS}
.wrap{max-width:1080px;margin:0 auto;padding:clamp(16px,3vw,28px) clamp(16px,4vw,32px) 48px}
.stage{position:relative;aspect-ratio:1200/630;width:100%;border-radius:16px;overflow:hidden;border:1px solid var(--line);background:radial-gradient(120% 120% at 50% 0%,#161a20 0%,#0b0d10 70%)}
.stage::before{content:"";position:absolute;inset:0;background:linear-gradient(100deg,transparent 30%,rgba(255,255,255,.05) 50%,transparent 70%);background-size:200% 100%;animation:sheen 1.6s ease-in-out infinite}
.stage.has-image::before,.stage.is-loaded::before{display:none}
@keyframes sheen{from{background-position:120% 0}to{background-position:-80% 0}}
.share-poster{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;transition:opacity .3s ease}
model-viewer{position:absolute;inset:0;width:100%;height:100%;--poster-color:transparent;background:transparent;outline:none}
.stage.is-loaded .share-poster{opacity:0}
.stage-note{margin:12px 0 0;color:var(--dim);font-size:14px;line-height:1.5}
.stage-note.pending{display:flex;align-items:center;gap:10px}
.pulse{flex:none;width:8px;height:8px;border-radius:50%;background:var(--accent);animation:pulse 1.4s ease-in-out infinite}
@keyframes pulse{50%{opacity:.3}}
@media (max-width:640px){.stage{aspect-ratio:1/1}}
@media (prefers-reduced-motion:reduce){.stage::before,.pulse{animation:none}}
.meta{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:20px;margin-top:20px}
.meta-text{flex:1 1 360px;min-width:0}
h1{margin:0;font-size:clamp(18px,2.6vw,24px);font-weight:600;line-height:1.35;letter-spacing:-.01em;overflow-wrap:anywhere}
.by{margin:6px 0 0;color:var(--dim);font-size:14px}
.prompt{margin:10px 0 0;color:var(--dim);font-size:14px;line-height:1.55;overflow-wrap:anywhere}
.actions{display:flex;flex-wrap:wrap;gap:10px}
@media (max-width:640px){.actions{width:100%}.actions .btn{flex:1 1 auto}}
.foot{margin-top:28px;padding-top:18px;border-top:1px solid var(--line);color:var(--dim);font-size:13.5px;line-height:1.6}
	</style>
</head>
<body>
	<header class="bar">
		<a class="brand" href="${esc(p.origin)}/forge">three.ws <span style="color:var(--dim);font-weight:500">Forge</span></a>
		<a class="btn primary" href="${esc(p.remixUrl)}">Make your own</a>
	</header>
	<main class="wrap">
		<div class="stage${p.pageImage ? ' has-image' : ''}" id="stage">
			${img}
			${viewer}
		</div>
		${stageNote}
		<div class="meta">
			<div class="meta-text">
				<h1>${t}</h1>
				${creatorLine}
				${p.prompt && p.prompt !== p.title ? `<p class="prompt">${esc(p.prompt)}</p>` : ''}
			</div>
			<div class="actions">
				<a class="btn primary" href="${esc(p.remixUrl)}">Make your own</a>
				<a class="btn" href="${esc(p.forgeUrl)}">Open in Forge</a>
				${download}
			</div>
		</div>
		<p class="foot">Forge turns a sentence, a photo or a sketch into a textured 3D model you can download, embed or drop into a world. <a class="link" href="${esc(p.origin)}/m/${esc(p.id)}/use">More ways to use this model</a></p>
	</main>
${p.viewGlb || p.pageImage ? `\t<script>(function(){var s=document.getElementById('stage'),mv=document.getElementById('mv'),img=s&&s.querySelector('.share-poster'),note=document.getElementById('stage-note');function noPoster(){img.remove();s.classList.remove('has-image');if(mv)mv.removeAttribute('poster');}if(img){if(img.complete&&!img.naturalWidth)noPoster();else img.addEventListener('error',noPoster);}if(!mv)return;mv.addEventListener('load',function(){s.classList.add('is-loaded');});mv.addEventListener('error',function(){if(note)note.hidden=false;mv.remove();s.classList.add('has-image');});})();</script>\n` : ''}</body>
</html>`;
}
