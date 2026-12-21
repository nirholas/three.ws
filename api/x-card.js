/**
 * The page X plays inside a post
 * ------------------------------
 * GET /embed/card?avatar=<uuid>          a public avatar
 *     /embed/card?agent=<uuid>           a public agent whose body is public
 *     /embed/card?src=<glb>&title=<name> a model on a host we trust
 *
 * Wired via vercel.json: /embed/card -> /api/x-card. Named by the twitter:player
 * tag of every shareable 3D page (api/_lib/player-card.js).
 *
 * It is deliberately small: a body, two moves and a link. There is no chat. An
 * agent's chat can run on our account (embed policy brain.mode "we-pay"), and a
 * post has an unbounded audience nobody signed in for, so talking to an agent
 * happens on its own page. The page is server-rendered with the name, picture
 * and buttons in place, so a slow phone sees a finished card, not a spinner.
 */

import { sql } from './_lib/db.js';
import { cors, method, wrap } from './_lib/http.js';
import { env } from './_lib/env.js';
import { isUuid } from './_lib/validate.js';
import { storedObjectUrl, thumbnailUrl } from './_lib/r2.js';
import { servedStorageKey } from './_lib/avatars.js';
import { xCardAllowed } from './_lib/embed-policy.js';
import { cardModelUrl } from './_lib/player-card.js';
import { renderPosterUrl } from './_lib/creation-jsonld.js';
import { scriptJson, truncateChars } from './_lib/safe-text.js';
import { esc } from './_lib/crawler-page.js';

const NAME_MAX = 60;

// An agent's embed policy was judged for X (xCardAllowed), so X is the only site
// that may frame its card. A public avatar or model has no such policy.
const X_FRAMES = 'frame-ancestors https://x.com https://*.x.com https://twitter.com https://*.twitter.com';

function frameOnlyOnX(res) {
	const csp = String(res.getHeader('content-security-policy') || '');
	res.setHeader('content-security-policy', /frame-ancestors[^;]*/.test(csp) ? csp.replace(/frame-ancestors[^;]*/, X_FRAMES) : X_FRAMES);
	// SAMEORIGIN is the only thing the older header could say, and it is wrong here.
	res.removeHeader('x-frame-options');
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET'])) return;

	const q = new URL(req.url, 'http://x').searchParams;
	const origin = env.APP_ORIGIN || 'https://three.ws';

	let found;
	try {
		if (q.get('avatar')) found = await avatarCard(q.get('avatar'), origin);
		else if (q.get('agent')) found = await agentCard(q.get('agent'), origin);
		else found = modelCard(q, origin);
	} catch {
		// Our read failed, not the link. Never cached, so the next view recovers.
		return notice(res, 503, 'no-store', {
			title: 'Back in a moment',
			text: 'three.ws could not load this one just now.',
			link: { href: `${origin}/gallery`, label: 'Open three.ws' },
		});
	}

	if (!found) {
		return notice(res, 404, 'public, max-age=60', {
			title: 'This one isn’t public',
			text: 'It was removed, or its owner keeps it private.',
			link: { href: `${origin}/gallery`, label: 'See others' },
		});
	}
	if (found.blocked) {
		return notice(res, 403, 'public, max-age=60', {
			title: `${found.name} stays on three.ws`,
			text: 'The owner does not show this agent on other sites.',
			link: { href: found.page, label: `Meet ${found.name}` },
		});
	}

	res.statusCode = 200;
	if (found.kind === 'agent') frameOnlyOnX(res);
	res.setHeader('content-type', 'text/html; charset=utf-8');
	res.setHeader('cache-control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600');
	res.end(renderCard(found));
});

const name = (raw, fallback) => truncateChars(String(raw || '').replace(/\s+/g, ' ').trim(), NAME_MAX) || fallback;

// Every link out says it came from a card, in the same words the share buttons
// use (withShareUtm in src/shared/share-targets.js).
const out = (url) => `${url}${url.includes('?') ? '&' : '?'}utm_source=x&utm_medium=card&utm_campaign=x-card`;

async function avatarCard(id, origin) {
	if (!isUuid(id)) return null;
	const [row] = await sql`
		SELECT id, name, storage_key, thumbnail_key, appearance, appearance_hash, baked_storage_key
		FROM avatars
		WHERE id = ${id} AND deleted_at IS NULL AND visibility = 'public'
		LIMIT 1
	`;
	if (!row?.storage_key) return null;
	return {
		kind: 'avatar',
		name: name(row.name, 'Avatar'),
		model: storedObjectUrl(servedStorageKey(row)),
		poster: thumbnailUrl(row.thumbnail_key),
		page: out(`${origin}/avatars/${id}`),
		make: out(`${origin}/create`),
	};
}

async function agentCard(id, origin) {
	if (!isUuid(id)) return null;
	const [row] = await sql`
		SELECT i.id, i.name, i.embed_policy,
		       a.storage_key, a.thumbnail_key, a.appearance, a.appearance_hash, a.baked_storage_key
		FROM agent_identities i
		JOIN avatars a ON a.id = i.avatar_id AND a.deleted_at IS NULL AND a.visibility = 'public'
		WHERE i.id = ${id} AND i.deleted_at IS NULL AND i.is_public = true
		LIMIT 1
	`;
	if (!row?.storage_key) return null;
	const card = { kind: 'agent', name: name(row.name, 'Agent'), page: out(`${origin}/agents/${id}`) };
	if (!xCardAllowed(row.embed_policy)) return { ...card, blocked: true };
	return {
		...card,
		model: storedObjectUrl(servedStorageKey(row)),
		poster: thumbnailUrl(row.thumbnail_key),
		make: out(`${origin}/create`),
	};
}

function modelCard(q, origin) {
	const model = cardModelUrl(q.get('src'), origin);
	if (!model) return null;
	const title = name(q.get('title'), '3D model');
	return {
		kind: 'model',
		name: title,
		model,
		poster: renderPosterUrl(origin, model, { width: 640, height: 640 }),
		page: out(`${origin}/viewer?${new URLSearchParams({ src: model, title })}`),
		make: out(`${origin}/forge`),
	};
}

const STYLES = `
	:root{color-scheme:dark}
	*,*::before,*::after{box-sizing:border-box}
	html,body{margin:0;height:100%;overflow:hidden;color:#fff;
		background:radial-gradient(120% 100% at 50% 20%,#1b1f2b 0%,#07080c 75%);
		font:600 15px/1.3 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
	[hidden]{display:none!important}
	#stage,#poster{position:fixed;inset:0;width:100%;height:100%}
	#stage canvas{display:block;width:100%;height:100%;cursor:grab;opacity:0;transition:opacity .35s}
	#stage canvas:active{cursor:grabbing}
	[data-state="ready"] #stage canvas{opacity:1}
	#poster{object-fit:contain;padding:56px 24px 84px;transition:opacity .35s;pointer-events:none}
	[data-state="loading"] #poster{animation:breathe 1.6s ease-in-out infinite alternate}
	[data-state="ready"] #poster{opacity:0}
	@keyframes breathe{from{opacity:.55}to{opacity:.9}}
	a{color:inherit;text-decoration:none}
	.who{position:fixed;left:12px;top:12px;max-width:calc(100% - 24px);display:flex;gap:8px;align-items:center;min-height:36px;
		padding:7px 13px;border-radius:999px;background:rgba(8,9,14,.62);border:1px solid rgba(255,255,255,.14)}
	.who b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
	.who span{flex:none;font-weight:500;font-size:13px;color:rgba(255,255,255,.68)}
	.bar{position:fixed;left:12px;right:12px;bottom:14px;display:flex;gap:8px;justify-content:center}
	.btn{flex:1 1 0;max-width:150px;min-height:46px;padding:0 12px;display:inline-flex;align-items:center;justify-content:center;
		border-radius:999px;border:1px solid rgba(255,255,255,.2);background:rgba(20,22,31,.82);color:#fff;font:inherit;cursor:pointer;
		white-space:nowrap;transition:background .15s,transform .1s,border-color .15s,opacity .2s}
	.btn:hover{background:rgba(48,52,68,.92);border-color:rgba(255,255,255,.36)}
	.btn:active{transform:scale(.96)}
	.btn[aria-pressed="true"]{background:rgba(255,255,255,.24);border-color:rgba(255,255,255,.6)}
	.btn:disabled{opacity:.45;cursor:default;transform:none}
	.btn.main{background:#fff;color:#07080c;border-color:#fff}
	.btn.main:hover{background:#dfe3ee}
	.btn:focus-visible,.who:focus-visible{outline:2px solid #9fd0ff;outline-offset:2px}
	#failed{display:none;position:fixed;left:16px;right:16px;bottom:74px;text-align:center;font-weight:500;color:rgba(255,255,255,.85)}
	#failed button{font:inherit;font-weight:600;color:#9fd0ff;background:none;border:0;padding:8px;min-height:40px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
	[data-state="error"] #failed{display:block}
	[data-state="still"] [data-move],[data-state="still"] #spin,[data-state="error"] [data-move],[data-state="error"] #spin{display:none}
	.notice{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;text-align:center}
	.notice h1{margin:0;font-size:20px}
	.notice p{margin:0 0 10px;font-weight:500;color:rgba(255,255,255,.7);max-width:32ch}
	.notice .btn{flex:none;max-width:none;padding:0 22px}
	@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

const head = (title) => `<!doctype html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<title>${esc(title)} · three.ws</title>
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<meta name="robots" content="noindex">
	<style>${STYLES}</style>
</head>`;

function renderCard(c) {
	const n = esc(c.name);
	const moves = ['Wave', 'Dance']
		.map((label) => `<button class="btn" type="button" data-move="${label.toLowerCase()}" aria-pressed="false" disabled${c.kind === 'model' ? ' hidden' : ''}>${label}</button>`)
		.join('\n\t\t');
	return `${head(c.name)}
<body data-state="loading">
	${c.poster ? `<img id="poster" src="${esc(c.poster)}" alt="${n}">` : ''}
	<div id="stage" role="img" aria-label="${n}, in 3D. Drag to turn."></div>
	<a class="who" href="${esc(c.page)}" target="_blank" rel="noopener"><b>${n}</b><span>three.ws ↗</span></a>
	<div id="failed" role="alert">The 3D view didn’t load. <button id="retry" type="button">Try again</button></div>
	<div class="bar">
		${moves}
		<button id="spin" type="button" class="btn" aria-pressed="false" hidden>Spin</button>
		<a class="btn main" href="${esc(c.make)}" target="_blank" rel="noopener">Make yours</a>
	</div>
	<script type="application/json" id="card-data">${scriptJson({ kind: c.kind, model: c.model })}</script>
	<script type="module" src="/x-card.js"></script>
</body>
</html>`;
}

function notice(res, status, cache, { title, text, link }) {
	res.statusCode = status;
	res.setHeader('content-type', 'text/html; charset=utf-8');
	res.setHeader('cache-control', cache);
	res.end(`${head(title)}
<body>
	<main class="notice">
		<h1>${esc(title)}</h1>
		<p>${esc(text)}</p>
		<a class="btn main" href="${esc(link.href)}" target="_blank" rel="noopener">${esc(link.label)}</a>
	</main>
</body>
</html>`);
}
