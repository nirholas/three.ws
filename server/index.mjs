// three.ws production server — Cloud Run replacement for the Vercel runtime.
// -------------------------------------------------------------------------
// Serves the ENTIRE platform from one Express process:
//
//  1. The 1,000+ route table from vercel.json (`routes`) — security headers,
//     clean-URL rewrites (/3d → /3d.html), redirects, /cdn/* → API rewrites,
//     and the 404 fallback — interpreted with Vercel's legacy-routes
//     semantics (phase-1 rules → filesystem → post-filesystem rules).
//  2. The static frontend from dist/ (Vite build output).
//  3. Every serverless handler under api/** with Vercel filesystem-routing
//     semantics, so handlers run unmodified:
//        /api/foo          → api/foo.js        (or api/foo/index.js)
//        /api/agents/abc   → api/agents/[id].js  (params merged into req.query)
//        /api/v1/x/a/b/c   → api/v1/x/[...slug].js (slug = "a/b/c")
//     Precedence per segment: exact file > exact dir > [param].js > [param]/
//     > [...catchall].js. Names starting with `_` or `.` are never routable.
//
// Request/response parity notes:
//  - req.url is the original path + query, EXCEPT behind a dest rewrite that
//    carries query captures ("/oracle/coin/x" → "/api/oracle-share?mint=$1"):
//    there req.url becomes the rewritten path + merged query, as on Vercel,
//    because handlers parse their params from req.url.
//  - req.query merges URL search params (repeated keys → array), then
//    dest-rewrite query params, then route params — later wins, as on Vercel.
//  - req.body is pre-parsed for JSON / urlencoded / text / octet-stream at
//    an 8 MB limit (Cloud Run's ceiling is 32 MB); multipart and other types
//    stay unconsumed so upload handlers can read the raw stream.
//  - SSE and other live streams work: compression skips text/event-stream and
//    any response marked `x-accel-buffering: no`, and the HTTP server's
//    idle timeouts are lifted (Cloud Run enforces the real deadline).
//
// Run locally:  node server/index.mjs   (PORT defaults to 8080)

import '../api/_lib/spend-guard-install.js'; // first: limits what the platform's paid keys can spend
import express from 'express';
import compression from 'compression';
import { shouldCompress } from './compression-filter.mjs';
import { statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { isSsrRoute, renderSsrPage } from './ssr-pages.mjs';
import { hasSeoRoute, renderSeoHead, canonicalUrlFor, CANONICAL_ORIGIN } from './seo-head.mjs';
import { rewriteLocaleHead } from './locale-head.mjs';
import { createCreationHeadRenderer, creationIdFromPath, loadPublicCreation } from './creation-head.mjs';
import { createAnatomyHeadRenderer, anatomyIdFromPath, loadPublicDesign } from './anatomy-head.mjs';
import { isPlayPath, rewritePlayHead } from './play-head.mjs';
import { renderCrawlerBody } from './crawler-body.mjs';
import { isMissingShellPage, shellArticleFile } from './shell-pages.mjs';
import {
	prefersMarkdown,
	varyOnAccept,
	htmlToMarkdown,
	notFoundMarkdown,
	createMarkdownCache,
	MARKDOWN_CONTENT_TYPE,
} from './markdown-negotiation.mjs';
import { isClosedPage } from './closed-pages.mjs';
import { hardenHeaderBag, hardenOnEnd } from './csp-hashes.mjs';
import { cronEdgeAuth, isCronPath } from './cron-edge-auth.mjs';
import { cronProfileGate } from '../api/_lib/cron-profile.js';
import { bodyParseErrorHandler } from './body-parse-errors.mjs';
import { frameOptionsMiddleware } from './security-headers.mjs';
import { mfaGateMiddleware } from './mfa-gate.mjs';
import { guardUpgrades, regionGateMiddleware } from './region-gate.mjs';
import { setBounded, touchBounded } from './bounded-cache.mjs';
import { runWithRequestContext } from '../api/_lib/request-context.js';
import { holdPlatformXaiKey, platformXaiKeyConfigured } from '../api/_lib/xai-key-gate.js';
import { tracingMiddleware, flushSpans } from '../api/_lib/tracing.js';
import { attachSceneCollab, flushSceneCollab } from '../api/_lib/scene-collab-server.js';
import { attachTwinRelay } from '../api/_lib/twin/relay.js';
import { relayTokenHashOf } from '../api/_lib/twin/store.js';
import { rpcCallerTag } from './rpc-caller-tag.mjs';
import { createRateLimitHolder, advertiseRateLimit } from './rate-limit-headers.mjs';
import { acquisitionMiddleware } from '../api/_lib/acquisition.js';
import { assertEmulatorModeAllowed } from '../api/_lib/microsoft-marketplace-emulator.js';
import { guardUnanswered } from './unanswered-guard.mjs';
// Route resolution lives in its own module so the audit scripts
// (scripts/audit-cron-liveness.mjs) exercise the SAME resolver production runs,
// instead of a copy that can silently drift from it.
import {
	loadRouteTable,
	substitute,
	isExternalDest,
	hasMatches,
	isRoutable,
	resolveApi,
} from './route-resolve.mjs';

// Microsoft Marketplace emulator mode accepts unsigned webhooks, so a revision
// that carries the flag in production must crash before it listens.
assertEmulatorModeAllowed();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const API_ROOT = path.join(ROOT, 'api');
// THREE_WS_DIST_ROOT exists for tests that need known pages; production never sets it.
const DIST_ROOT = process.env.THREE_WS_DIST_ROOT
	? path.resolve(process.env.THREE_WS_DIST_ROOT)
	: path.join(ROOT, 'dist');
// Per-creation head for /m/:id, reading the creation straight from the
// database with the same visibility rules as GET /api/forge-creation.
const renderCreationHead = createCreationHeadRenderer({
	loadCreation: loadPublicCreation,
	origin: CANONICAL_ORIGIN,
	onView: () => {
		import('../api/_lib/share-funnel.js').then((m) => m.recordShareEvent('creation_page', 'view'));
	},
});
// Per-design head for /anatomy/:id: the machine's own title, description and
// a large image card of its line drawing (server/anatomy-head.mjs).
const renderAnatomyHead = createAnatomyHeadRenderer({ loadDesign: loadPublicDesign, origin: CANONICAL_ORIGIN });
const PORT = Number(process.env.PORT) || 8080;

// Every xAI key name leaves process.env before any handler loads, so only the
// gate hands a key out (api/_lib/xai-key-gate.js). It keeps only the internal
// test key (XAI_INTERNAL_KEY) and opens it only for an admin's request made on
// this machine; GROK_API_KEY and XAI_API_KEY are ignored, so an env line added
// by accident turns nothing on. The per-request check loads on first use.
holdPlatformXaiKey();
let xaiAccessModule = null;
function xaiAccess() {
	xaiAccessModule ||= import('../api/_lib/xai-access.js');
	return xaiAccessModule;
}
// 8 MB fits the 6 M-char base64 token image build-metadata's schema accepts
// (base64 inflates raw bytes by 4/3, so the old Vercel-era 4.5 MB limit
// rejected images the schema allowed). Cloud Run's own ceiling is 32 MB.
const BODY_LIMIT = '8mb';

// ---------------------------------------------------------------------------
// vercel.json route table, split at the {handle: "filesystem"} marker.
// ---------------------------------------------------------------------------

const { config: vercelConfig, phase1Routes, postFsRoutes } = loadRouteTable(
	path.join(ROOT, 'vercel.json'),
);

// ---------------------------------------------------------------------------
// External-URL dests (reverse proxy), e.g. /ingest/* → PostHog.
// ---------------------------------------------------------------------------
// Vercel proxies any route whose dest is an absolute URL. This middleware
// replicates that, and MUST run before the body parsers so POST bodies stream
// through unconsumed. It walks the same phase-1 rules with the same first-match
// semantics: only when the first non-continue dest for a path is external does
// it proxy; otherwise it falls through untouched.

// Hop-by-hop headers (RFC 9110 §7.6.1) plus fields the proxied hop recomputes,
// plus `authorization` — this app's bearer/session credential must never leak to
// an external analytics upstream (PostHog). Node lowercases header keys.
const PROXY_SKIP_REQ = new Set([
	'host', 'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
	'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length', 'accept-encoding',
	'authorization',
]);
const PROXY_SKIP_RES = new Set([
	'connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length',
]);

async function proxyExternal(req, res, dest) {
	const headers = {};
	for (const [k, v] of Object.entries(req.headers)) {
		if (!PROXY_SKIP_REQ.has(k)) headers[k] = v;
	}
	// Forward only PostHog's own cookies to the analytics upstream; the app's
	// session (`__Host-sid`) and CSRF cookies must never reach an external host.
	const safeCookie = (req.headers.cookie || '')
		.split(';').map((c) => c.trim()).filter(Boolean)
		.filter((c) => c.startsWith('ph_') || /^__ph/i.test(c))
		.join('; ');
	if (safeCookie) headers.cookie = safeCookie;
	else delete headers.cookie;
	const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
	try {
		const upstream = await fetch(dest, {
			method: req.method,
			headers,
			body: hasBody ? req : undefined,
			duplex: hasBody ? 'half' : undefined,
			redirect: 'manual',
			signal: AbortSignal.timeout(30_000),
		});
		res.status(upstream.status);
		for (const [k, v] of upstream.headers) {
			if (!PROXY_SKIP_RES.has(k)) res.setHeader(k, v);
		}
		if (upstream.body) {
			const { Readable } = await import('node:stream');
			const { pipeline } = await import('node:stream/promises');
			// `.pipe()` does not propagate source errors — an upstream reset
			// mid-body would emit an unhandled 'error' and crash the instance.
			// `pipeline` forwards errors and tears both sides down cleanly.
			await pipeline(Readable.fromWeb(upstream.body), res);
		} else {
			res.end();
		}
	} catch (err) {
		// Client aborts and mid-stream upstream resets land here once the body
		// has begun streaming; the status/headers are already sent, so just end
		// the response. Only a pre-stream failure can still emit a 502.
		if (!res.headersSent) {
			console.error(`[proxy] ${req.method} ${req.url} → ${new URL(dest).host} failed:`, err.message);
			res.status(502).json({ error: 'bad_gateway', message: 'Upstream request failed.' });
		} else if (!res.writableEnded) {
			res.end();
		}
	}
}

// ---------------------------------------------------------------------------
// API route resolution (Vercel filesystem semantics) with caches.
// ---------------------------------------------------------------------------

/** @type {Map<string, {file: string, params: Record<string, string>} | null>} */
const routeCache = new Map();
// Keyed by request path, misses included, so it is capped (LRU) rather than
// letting unique junk paths grow it for the life of the instance.
const ROUTE_CACHE_MAX = 5000;
/** @type {Map<string, Promise<any>>} */
const moduleCache = new Map();

async function dispatchApi(req, res, pathname, extraQuery) {
	// Route-table dests may target the file directly ("/api/x402/service.js").
	const apiPath = pathname.endsWith('.js') ? pathname.slice(0, -3) : pathname;
	let segments;
	try {
		segments = apiPath.slice(5).split('/').filter(Boolean).map(decodeURIComponent);
	} catch {
		res.status(400).json({ error: 'bad_request', message: 'Malformed URL encoding.' });
		return true;
	}
	// Reject empty, non-routable ("_"/"."-prefixed), and traversal segments.
	// decodeURIComponent runs per-segment, so a legit segment can never hold a
	// raw "/" or "\" — an embedded separator means an encoded "%2f"/"%5c" was
	// used to smuggle a compound path past the split. Rejecting it here (and the
	// containment check below) stops "%2f..%2f..%2fvite.config" from escaping
	// API_ROOT to import() an arbitrary server-side .js.
	if (
		segments.length === 0 ||
		segments.some(
			(s) => !isRoutable(s) || s === '..' || s.includes('/') || s.includes('\\'),
		)
	)
		return false;

	const cacheKey = segments.join('/');
	let route = touchBounded(routeCache, cacheKey);
	if (route === undefined) {
		route = resolveApi(API_ROOT, segments, {});
		// Defense in depth: never route to a file that resolved outside API_ROOT.
		if (route && !route.file.startsWith(API_ROOT + path.sep)) route = null;
		setBounded(routeCache, cacheKey, route, ROUTE_CACHE_MAX);
	}
	if (!route) return false;

	// req.query: search params (repeated keys → array), then dest-rewrite
	// query, then route params — later wins, matching Vercel. Express 5
	// defines `query` as a prototype getter, so shadow it.
	const url = new URL(req.url, 'http://internal');
	const query = {};
	for (const key of new Set(url.searchParams.keys())) {
		const all = url.searchParams.getAll(key);
		query[key] = all.length > 1 ? all : all[0];
	}
	Object.assign(query, extraQuery, route.params);
	Object.defineProperty(req, 'query', { value: query, writable: true, configurable: true });

	try {
		let mod = moduleCache.get(route.file);
		if (!mod) {
			mod = import(pathToFileURL(route.file).href);
			moduleCache.set(route.file, mod);
		}
		const handler = (await mod).default;
		if (typeof handler !== 'function') {
			console.error(`[api] ${route.file} has no default-export handler`);
			res.status(500).json({ error: 'internal_error', message: 'Handler misconfigured.' });
			return true;
		}
		// A handler that renders HTML or SVG gets the same inline-script CSP
		// hardening a static page gets (server/csp-hashes.mjs).
		hardenOnEnd(res);
		// Every helper under the handler can read the caller's address from the
		// request context (api/_lib/request-context.js): a key's IP allowlist is
		// enforced inside authenticateBearer, whatever route called it.
		// rpcCaller attributes every Solana RPC call under this handler to its
		// route (api/_lib/solana/rpc-spend.js), so a quota event names who spent it.
		// rateLimit collects every limiter the handler checks, and its budget
		// goes out as RateLimit-* headers on the response (server/rate-limit-headers.mjs).
		// xaiHost opens the internal xAI key for this request only when an admin
		// made it on this machine (api/_lib/xai-key-gate.js, owner rule 2026-12-19).
		// It starts closed and is decided inside the context, because a bearer
		// check reads the caller's address from it; with no key set there is
		// nothing to decide.
		const rateLimit = createRateLimitHolder();
		advertiseRateLimit(res, rateLimit);
		const ctx = { req, rpcCaller: rpcCallerTag(API_ROOT, route.file, apiPath, query), rateLimit, xaiHost: false };
		await runWithRequestContext(ctx, async () => {
			if (platformXaiKeyConfigured()) ctx.xaiHost = await (await xaiAccess()).xaiHostForRequest(req);
			return handler(req, res);
		});
		// A handler that returned without responding would otherwise hold the
		// socket open forever (server/unanswered-guard.mjs).
		guardUnanswered(res, { label: `${req.method} ${pathname}` });
	} catch (err) {
		console.error(`[api] ${req.method} ${pathname} failed:`, err);
		if (!res.headersSent) {
			res.status(500).json({
				error: 'internal_error',
				message: 'The request failed unexpectedly.',
			});
		} else if (!res.writableEnded) {
			res.end();
		}
	}
	return true;
}

// ---------------------------------------------------------------------------
// Static file serving from dist/ (the filesystem phase).
// ---------------------------------------------------------------------------

function resolveStatic(pathname) {
	let rel;
	try {
		rel = decodeURIComponent(pathname);
	} catch {
		return null;
	}
	const abs = path.normalize(path.join(DIST_ROOT, rel));
	if (!abs.startsWith(DIST_ROOT + path.sep) && abs !== DIST_ROOT) return null; // traversal guard
	let target = abs;
	try {
		let st = statSync(target);
		if (st.isDirectory()) {
			target = path.join(target, 'index.html');
			st = statSync(target);
		}
		return st.isFile() ? target : null;
	} catch {
		return null;
	}
}

// Static HTML gets its CSP tightened to the inline scripts it actually
// contains (see server/csp-hashes.mjs). In production dist/ is immutable for
// the lifetime of a deploy, so each file is read and hashed at most once; the
// response itself still streams from res.sendFile.
//
// The cache is keyed by the file's size and mtime rather than its path alone,
// because "immutable" is only true of the container. Run this server against a
// working tree and a rebuild rewrites dist/ underneath it: sendFile then
// streams the new bytes while the header still carries the old file's hashes,
// and every inline script on that page is blocked. That is a page-blanking
// failure produced entirely by a stale cache, and one statSync per HTML
// response is a cheap way to never see it again.
const staticCspCache = new Map();

function cspForStaticHtml(file) {
	let stamp = '';
	try {
		const st = statSync(file);
		stamp = `${st.size}:${st.mtimeMs}`;
	} catch {
		// Unreadable stat: fall through to a read, which reports its own failure.
	}
	const hit = staticCspCache.get(file);
	if (hit && hit.stamp === stamp) return hit.html;
	let html = null;
	try {
		html = readFileSync(file, 'utf8');
	} catch (err) {
		console.error(`[csp] could not read ${file} for hashing:`, err.message);
	}
	staticCspCache.set(file, { stamp, html });
	return html;
}

// Every HTML response carries this, static or rewritten. HTML names hashed
// chunks, so it must never outlive the deploy that built it. send() would
// otherwise stamp `public, max-age=0`, which Cloud CDN stores, and the backend's
// serve-while-stale window then answers with that expired copy for up to a day;
// a short s-maxage only delays the same thing. On 2026-11-06 one deploy that
// skipped its purge left 254 pages pointing at deleted chunks, and reloading
// could not help. `private` keeps HTML off the edge, so a missed purge can no
// longer do that, and `no-cache` has browsers revalidate by ETag for a cheap 304.
// The 404 page goes through serveFile too, which stops the edge keeping a miss.
const HTML_CACHE_CONTROL = 'private, no-cache';

// Unhashed public files with no route policy (/locales/manifest.json, /brand.js,
// /sw.js) otherwise get send()'s `public, max-age=0`: the CDN stores them but
// revalidates every request at the origin, which on 2026-12-05 made them 41% of
// all requests to the billed service, almost all 304s. A short shared TTL lets
// the edge answer; browsers still revalidate every time, and every deploy purges
// the CDN. The nav and footer fragments name no hashed chunk (a test pins that),
// so they take the same policy instead of the HTML one.
const EDGE_CACHE_CONTROL = 'public, max-age=0, s-maxage=300';
const EDGE_CACHEABLE_FRAGMENTS = new Set(['nav.html', 'footer.html']);

// Markdown representation of a page, for a request that asked for
// `Accept: text/markdown` (server/markdown-negotiation.mjs). The HTML it
// converts is the HTML this server would have sent for the same URL: the SSR
// first view for directory pages, the catalogued head plus crawler body for
// shared-shell pages, the file itself otherwise. A /docs/* or /tutorials/*
// page answers with its Markdown article, which is the source of that page.
// Conversions of files are memoized per file stamp; SSR renders are live data
// and are converted per request.
const pageMarkdownCache = createMarkdownCache();

function fileStamp(file) {
	try {
		const st = statSync(file);
		return `${st.size}:${st.mtimeMs}`;
	} catch {
		return '';
	}
}

async function markdownForPage(currentPath, url, file) {
	const article = shellArticleFile(DIST_ROOT, currentPath, url.pathname);
	if (article) return readFileSync(article, 'utf8');

	const page = { url: canonicalUrlFor(url.pathname), origin: CANONICAL_ORIGIN };
	if (isSsrRoute(currentPath) && !url.search) {
		try {
			const html = await renderSsrPage(currentPath, readFileSync(file, 'utf8'), `http://127.0.0.1:${PORT}`);
			if (html) return htmlToMarkdown(html, page);
		} catch (err) {
			console.error(`[markdown] ${currentPath} SSR render failed, converting the static shell:`, err.message);
		}
	}
	const key = `${url.pathname}\0${file}\0${fileStamp(file)}`;
	const hit = pageMarkdownCache.get(key);
	if (hit !== undefined) return hit;
	let html = null;
	if (hasSeoRoute(url.pathname)) {
		const head = renderSeoHead(url.pathname, file);
		html = (head && renderCrawlerBody(url.pathname, head)) || head;
	}
	if (!html) html = cspForStaticHtml(file);
	if (html === null) return null;
	return pageMarkdownCache.set(key, htmlToMarkdown(html, page));
}

function sendMarkdown(res, headers, status, body) {
	res.set(headers);
	res.status(status);
	res.set('content-type', MARKDOWN_CONTENT_TYPE);
	res.set('cache-control', HTML_CACHE_CONTROL);
	res.send(body);
}

function serveFile(req, res, file, headers, status) {
	const hasPolicy = Object.keys(headers).some((key) => key.toLowerCase() === 'cache-control');
	const isFragment = EDGE_CACHEABLE_FRAGMENTS.has(path.relative(DIST_ROOT, file));
	const isWellKnown = file.includes(`${path.sep}.well-known${path.sep}`);
	if (file.endsWith('.html')) {
		const html = cspForStaticHtml(file);
		if (html !== null) hardenHeaderBag(headers, html);
		if (!hasPolicy && !isFragment) headers['cache-control'] = HTML_CACHE_CONTROL;
	}
	if (!hasPolicy && !isWellKnown && (!status || status < 400) && (isFragment || !file.endsWith('.html'))) {
		headers['cache-control'] = EDGE_CACHE_CONTROL;
	}
	res.set(headers);
	if (status) res.status(status);
	// The mime table maps .cjs to application/node, and with nosniff a browser
	// refuses to execute that from a <script> tag, so the documented UMD embed
	// (/agent-3d/<v>/agent-3d.umd.cjs) silently never ran. send() keeps a
	// content-type that is already set.
	if (file.endsWith('.cjs')) res.type('text/javascript');
	// Android Digital Asset Links (and the other RFC 8615 discovery files) are
	// re-fetched by Google and by devices on a schedule; a day-long edge TTL
	// means a rotated release key stays unverified for up to 24 hours after a
	// deploy. Google's own guidance caps the TTL at an hour.
	if (isWellKnown && !res.get('cache-control')) {
		res.set('cache-control', 'public, max-age=3600');
	}
	// RFC 8615 discovery files (agent-card.json, ai-plugin.json, security.txt)
	// live under the `.well-known` dot-directory, which Express's dotfiles guard
	// would reject as Forbidden — allow exactly that directory and keep every
	// other dot-segment denied. resolveStatic() already confined `file` to
	// DIST_ROOT, so this loosens nothing else.
	const dotfiles = isWellKnown ? 'allow' : 'deny';
	// Send a path RELATIVE to DIST_ROOT. Given an absolute path and no root,
	// Express applies the dotfiles policy to EVERY segment, including the ones
	// above dist/ that no request can influence. Served from a checkout under a
	// dot-directory (every deploy worktree here is named `.deploy-wt*`), that
	// denied every static file as Forbidden and answered 500, 404.html included,
	// so a whole site read as broken for a reason nothing in the URL explained.
	// The policy is about the URL; a root is what scopes it there.
	const rel = path.relative(DIST_ROOT, file);
	return new Promise((resolvePromise) => {
		res.sendFile(rel, { dotfiles, root: DIST_ROOT }, (err) => {
			if (err && !res.headersSent) {
				// send() reports a request it cannot honour with that request's own
				// 4xx: 412 when an If-Match / If-Unmodified-Since precondition fails
				// (Cloud CDN revalidating a fill after a deploy changed the file), 416
				// for an unsatisfiable range. Those are answers, not server faults;
				// flattening them to 500 put /robots.txt and /hdri/studio.hdr in the
				// 5xx log 14 times in a week and handed the edge an error to cache.
				const status = Number(err.status || err.statusCode);
				if (status >= 400 && status < 500) {
					res.status(status).end();
				} else {
					console.error(`[static] ${req.method} ${req.url} → ${file} failed:`, err.message);
					res.status(500).end();
				}
			}
			resolvePromise();
		});
	});
}

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------

const app = express();
app.set('trust proxy', true); // Cloud Run sits behind Google front ends
app.disable('x-powered-by');

// X-Frame-Options has to agree with the CSP's frame-ancestors on every
// response, embeds included: server/security-headers.mjs.
app.use(frameOptionsMiddleware());

// Nothing is served to the sanctioned places the terms exclude, pages, API and
// paid endpoints alike: server/region-gate.mjs.
app.use(regionGateMiddleware());

// A page load carrying a half-finished sign-in (two-step verification still
// owed) goes to /login/verify first: server/mfa-gate.mjs.
app.use(mfaGateMiddleware());

// The default filter skips non-compressible types (text/event-stream, images,
// GLB); shouldCompress also passes through any response that marked itself
// `x-accel-buffering: no`, so a live text stream is not held until it ends.
app.use(compression({ filter: shouldCompress }));

// One SERVER span per /api/* request, exported to Cloud Trace when sampled
// (api/_lib/tracing.js). Sampled-out requests cost two random ids and no I/O.
app.use(tracingMiddleware());

// Canonical host. `www.three.ws` resolves to the same load balancer as the apex
// and serves the identical app, but the apex is the only origin the platform
// declares: seo-head.mjs pins every canonical URL to it, and the media bucket's
// CORS read rule allowlists it alone. So a visitor on the www host got a page
// that looked right and then failed every cross-origin media read, because the
// browser sent `Origin: https://www.three.ws` and the bucket answered with no
// Access-Control-Allow-Origin. Measured 2026-09-09 against the live bucket: the
// apex gets its origin echoed on the same object, www gets nothing, so every
// GLB load (fetch/XHR, unlike an <img>) is blocked there and 3D silently dies.
// Collapsing the duplicate host fixes that without widening a bucket policy we
// cannot reach, and removes the duplicate-content host at the same time.
// 308 rather than 301 off the safe methods, so a POST keeps its method and body.
const CANONICAL_HOST = new URL(CANONICAL_ORIGIN).host;
const WWW_HOST = `www.${CANONICAL_HOST}`;

app.use((req, res, next) => {
	const host = String(req.headers.host || '').toLowerCase().split(':')[0];
	if (host !== WWW_HOST) return next();
	// Re-parse rather than concatenating req.url: absolute-form request targets
	// are legal on the wire, and only the path and query may cross over.
	const target = new URL(req.url, CANONICAL_ORIGIN);
	const safeMethod = req.method === 'GET' || req.method === 'HEAD';
	res.redirect(safeMethod ? 301 : 308, `${CANONICAL_ORIGIN}${target.pathname}${target.search}`);
});

// Cloud Run's service URL (*.run.app) is the origin behind the load balancer,
// not a second public site. Left open, it served every page to whoever found
// it: on 2026-12-08 all 3,000 page requests there in six hours came from Meta's
// crawlers, which rendered the site in full with no Cloud CDN in front and
// indexed a duplicate of every canonical page, each /launches/<mint> render
// rebuilding the launch receipt from chain. Only page navigations (GET or HEAD
// asking for HTML, outside /api/) move to the apex. The API, asset and media
// reads, writes, and tagged revision URLs (`tag---service-...run.app`, used to
// check a revision before it takes traffic) still answer on the service URL.
app.use((req, res, next) => {
	const host = String(req.headers.host || '').toLowerCase().split(':')[0];
	if (!host.endsWith('.run.app') || host.includes('---')) return next();
	if (req.method !== 'GET' && req.method !== 'HEAD') return next();
	res.vary('Accept');
	if (!String(req.headers.accept || '').includes('text/html')) return next();
	const target = new URL(req.url, CANONICAL_ORIGIN);
	if (target.pathname === '/api' || target.pathname.startsWith('/api/')) return next();
	res.redirect(301, `${CANONICAL_ORIGIN}${target.pathname}${target.search}`);
});

// Custom domains. A host a user registered and connected here
// (api/_lib/domain-connect.js, table web_domain_hosts) serves that agent's
// public page at its root. Everything else on the host (assets, /api, the
// agent page's own subpaths) resolves as on the apex, so the page works as it
// does on three.ws. Only the root document is rewritten.
app.use(async (req, res, next) => {
	const host = String(req.headers.host || '').toLowerCase().split(':')[0];
	if (!host || host === CANONICAL_HOST || host === WWW_HOST || host.endsWith('.run.app') || host === 'localhost') return next();
	if (req.method !== 'GET' && req.method !== 'HEAD') return next();
	try {
		const { agentForHost } = await import('../api/_lib/domain-connect.js');
		const agentId = await agentForHost(host);
		if (agentId && (req.path === '/' || req.path === '')) {
			const q = req.url.indexOf('?');
			req.url = `/agents/${agentId}${q === -1 ? '' : req.url.slice(q)}`;
		}
	} catch (err) {
		console.error('[server] custom-domain lookup failed:', err?.message || err);
	}
	next();
});

// First-touch attribution for visitors from X, and the claim that turns it
// into a counted signup (api/_lib/acquisition.js). Page loads only, and it
// never fails a request.
app.use(acquisitionMiddleware());

// External-dest proxy: before the body parsers (see proxyExternal above).
app.use((req, res, next) => {
	const url = new URL(req.url, 'http://internal');
	const pathname = url.pathname;
	for (const route of phase1Routes) {
		const m = route.re.exec(pathname);
		if (!m) continue;
		if (!hasMatches(route, req, url)) continue;
		if (route.continue) continue;
		if (!route.dest || !isExternalDest(route.dest)) break; // a local rule wins — fall through
		const search = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
		proxyExternal(req, res, substitute(route.dest, m) + search);
		return;
	}
	next();
});

// Vercel-parity body parsing. Types not listed (multipart, image/*, …) are
// left unparsed so handlers can consume the raw request stream.
//
// `verify` stashes the exact raw bytes on req.rawBody before they're parsed —
// a handful of handlers (webhook signature verification: api/webhooks/*.js)
// need the byte-for-byte body, which a re-serialized req.body can't
// reconstruct (whitespace/key-order differ). Every other handler reads the
// body via api/_lib/http.js readJson()/readBody(), which prefers req.rawBody
// (falling back to reconstructing from req.body) instead of re-reading the
// stream — reading the stream here already fully drains it, so a second read
// downstream would hang forever waiting for 'data'/'end' events that already
// fired.
const captureRawBody = (req, _res, buf) => { req.rawBody = buf; };
app.use(express.json({ limit: BODY_LIMIT, verify: captureRawBody }));
app.use(express.urlencoded({ extended: true, limit: BODY_LIMIT, verify: captureRawBody }));
app.use(express.text({ type: 'text/*', limit: BODY_LIMIT }));
app.use(express.raw({ type: 'application/octet-stream', limit: BODY_LIMIT }));

// Second lock on /api/cron/*, ahead of the route table so no rewritten dest can
// carry an unauthenticated caller past it. Every handler there still runs its
// own requireCron; this exists so that ONE handler forgetting the line is not
// the same thing as publishing a money-moving sweep to the internet. It accepts
// the CRON_SECRET the handlers already validate and, when
// CRON_OIDC_AUDIENCE + CRON_OIDC_SERVICE_ACCOUNT are set, a Cloud Scheduler
// OIDC token. See server/cron-edge-auth.mjs.
app.use(cronEdgeAuth());
// Essentials-only cron profile (api/_lib/cron-profile.js): an authenticated hit
// on a cron the profile holds off answers 200 skipped without loading the
// handler. CRON_PROFILE=all restores every cron.
app.use(cronProfileGate({ isCronPath }));

app.use(async (req, res) => {
	const url = new URL(req.url, 'http://internal');
	let currentPath = url.pathname;
	const collected = {};
	const extraQuery = {};
	let fileStatus = null;

	// The route table serves /x and /x/ identically via duplicated entries, so
	// every page exists at two URLs and crawlers see duplicate content held
	// together only by canonical tags. Collapse the slash variant permanently.
	// API paths keep their exact form and the root is already bare.
	if (
		(req.method === 'GET' || req.method === 'HEAD') &&
		currentPath.length > 1 &&
		currentPath.endsWith('/') &&
		!currentPath.startsWith('/api/')
	) {
		// Leading slashes collapse too: dot segments (`/.//evil.com/`) parse to a
		// pathname of `//evil.com/`, and a Location of `//evil.com` is a
		// protocol-relative redirect off this origin.
		const bare = currentPath.replace(/\/+$/, '').replace(/^\/+/, '/') || '/';
		res.redirect(301, bare + url.search);
		return;
	}

	// Phase 1: rules before {handle: "filesystem"}.
	for (const route of phase1Routes) {
		const m = route.re.exec(currentPath);
		if (!m) continue;
		if (!hasMatches(route, req, url)) continue;
		if (route.headers) {
			for (const [k, v] of Object.entries(route.headers)) collected[k] = substitute(v, m);
		}
		if (route.continue) continue;
		if (route.status && !route.dest) {
			res.status(route.status).set(collected).end();
			return;
		}
		if (route.dest) {
			const dest = substitute(route.dest, m);
			const qIdx = dest.indexOf('?');
			currentPath = qIdx === -1 ? dest : dest.slice(0, qIdx);
			if (qIdx !== -1) {
				for (const [k, v] of new URLSearchParams(dest.slice(qIdx + 1))) extraQuery[k] = v;
			}
			if (route.status) fileStatus = route.status;
			break; // non-continue dest ends phase-1 matching
		}
	}

	// CORS preflight for the static media routes. Those rules advertise
	// `access-control-allow-methods: GET, HEAD, OPTIONS`, but the filesystem
	// phase below only serves GET/HEAD, so an OPTIONS request fell through to
	// the 404 and every cross-origin fetch carrying a non-safelisted header
	// (a GLTFLoader with setRequestHeader, a fetch with an auth or tracing
	// header) was blocked by the browser even though the GET itself is
	// world-open. Answer the preflight from the headers the route already
	// collected. /api/ paths are excluded: their handlers own their own CORS.
	if (
		req.method === 'OPTIONS' &&
		!currentPath.startsWith('/api/') &&
		collected['access-control-allow-methods']
	) {
		const requested = req.headers['access-control-request-headers'];
		res
			.status(204)
			.set(collected)
			.set({
				'access-control-allow-headers': requested || '*',
				'access-control-max-age': '86400',
				// The route's own long cache-control belongs to the asset, not to
				// this negotiation: a shared cache holding one preflight would
				// answer it for a different requested-header set.
				'cache-control': 'no-store',
				vary: 'Origin, Access-Control-Request-Headers',
			})
			.end();
		return;
	}

	// Functions phase: anything routed under /api/ is a serverless handler.
	if (currentPath.startsWith('/api/')) {
		// Vercel parity: a handler behind a dest rewrite sees the dest's query
		// params on req.url (many handlers — api/oracle-share.js,
		// api/agent-share.js — parse new URL(req.url) rather than req.query), but
		// keeps the ORIGINAL request pathname. Using the dest path here breaks
		// every handler behind a "[param].js"-style dest that routes by path
		// segment: /api/marketplace/categories → dest
		// /api/marketplace/[action]?action=categories made api/marketplace/[action].js
		// parse the literal segment "[action]" as its action and 404
		// (/marketplace, /skills, /economy all lost their category/theme/list
		// calls). Merge the dest query onto the original pathname instead —
		// both handler styles read what they expect.
		if (Object.keys(extraQuery).length > 0) {
			const merged = new URLSearchParams(url.search);
			for (const [k, v] of Object.entries(extraQuery)) merged.set(k, v);
			req.url = `${url.pathname}?${merged.toString()}`;
		}
		res.set(collected);
		if (await dispatchApi(req, res, currentPath, extraQuery)) return;
		res.status(404).json({
			error: 'not_found',
			message: `No API route matches ${currentPath}.`,
		});
		return;
	}

	// A page navigation that asked for Markdown by name gets the page as Markdown
	// (server/markdown-negotiation.mjs); browsers never do, so they get HTML.
	const isRead = req.method === 'GET' || req.method === 'HEAD';
	const wantsMarkdown = isRead && prefersMarkdown(req.headers.accept);

	// Filesystem phase (GET/HEAD only, like a static host).
	if (isRead) {
		// /docs/* and /tutorials/* rewrite every slug to one shell, so a typo used
		// to answer 200 with an empty shell instead of a 404. When the article the
		// shell would fetch does not exist, this is not a page: serve whatever the
		// raw path names on disk (/docs/<dir>/index.html), and otherwise skip the
		// filesystem phase so the request lands on the designed 404 below.
		const shellMiss = isMissingShellPage(DIST_ROOT, currentPath, url.pathname);
		const file = shellMiss ? resolveStatic(url.pathname) : resolveStatic(currentPath);
		if (file && !isClosedPage(DIST_ROOT, file)) {
			// Every page has an HTML and a Markdown representation, so every page
			// response names Accept in Vary. Assets have one representation and
			// keep their edge cache unsplit.
			if (file.endsWith('.html')) {
				varyOnAccept(collected);
				if (wantsMarkdown) {
					const markdown = await markdownForPage(currentPath, url, file);
					if (markdown !== null) {
						sendMarkdown(res, collected, fileStatus || 200, markdown);
						return;
					}
				}
			}
			// A few directory pages render their whole body from client JS, which
			// leaves crawlers and no-JS visitors an empty shell. For those routes we
			// inject the page's own first view before sending it. Any failure inside
			// falls through to the untouched file, so this can never break a page.
			if (req.method === 'GET' && isSsrRoute(currentPath) && !url.search) {
				try {
					const shell = readFileSync(file, 'utf8');
					const html = await renderSsrPage(currentPath, shell, `http://127.0.0.1:${PORT}`);
					if (html) {
						// Hash the body we are actually sending, not the shell on disk:
						// the injected block carries its own JSON-LD.
						res.set(hardenHeaderBag(collected, html));
						if (fileStatus) res.status(fileStatus);
						res.set('content-type', 'text/html; charset=utf-8');
						res.set('cache-control', HTML_CACHE_CONTROL);
						res.send(html);
						return;
					}
				} catch (err) {
					console.error(`[ssr] ${currentPath} fell back to the static shell:`, err.message);
				}
			}
			// /m/:id is one shell for every forge creation. Give each its own
			// title, canonical, summary_large_image card (the PNG render of the
			// model) and 3DModel JSON-LD, for every User-Agent: see the header
			// of server/creation-head.mjs. Any miss serves the plain shell.
			if (req.method === 'GET' && file.endsWith('.html') && creationIdFromPath(url.pathname)) {
				const html = await renderCreationHead(url.pathname, readFileSync(file, 'utf8'), url);
				if (html) {
					res.set(hardenHeaderBag(collected, html));
					if (fileStatus) res.status(fileStatus);
					res.set('content-type', 'text/html; charset=utf-8');
					res.set('cache-control', HTML_CACHE_CONTROL);
					res.send(html);
					return;
				}
			}
			// /anatomy/:id is one shell for every machine. Give each its own title,
			// canonical, summary_large_image card (/api/anatomy-og, the design's
			// line drawing) and LearningResource JSON-LD, for every User-Agent:
			// see server/anatomy-head.mjs. Any miss serves the plain shell.
			if (req.method === 'GET' && file.endsWith('.html') && anatomyIdFromPath(url.pathname)) {
				const html = await renderAnatomyHead(url.pathname, readFileSync(file, 'utf8'));
				if (html) {
					res.set(hardenHeaderBag(collected, html));
					if (fileStatus) res.status(fileStatus);
					res.set('content-type', 'text/html; charset=utf-8');
					res.set('cache-control', HTML_CACHE_CONTROL);
					res.send(html);
					return;
				}
			}
			// /play?coin=<mint> is one shell for every coin world. Name the coin in
			// the title and social card (an /api/play-og image of its art, ticker
			// and biome) so a pasted invite link unfurls as that world, not the
			// lobby: see server/play-head.mjs. No coin, or any miss, serves the shell.
			if (req.method === 'GET' && file.endsWith('.html') && isPlayPath(url.pathname) && url.searchParams.has('coin')) {
				const html = rewritePlayHead(readFileSync(file, 'utf8'), url.searchParams, CANONICAL_ORIGIN);
				if (html) {
					res.set(hardenHeaderBag(collected, html));
					if (fileStatus) res.status(fileStatus);
					res.set('content-type', 'text/html; charset=utf-8');
					res.set('cache-control', HTML_CACHE_CONTROL);
					res.send(html);
					return;
				}
			}
			// Shared-shell routes (/docs/*, /tutorials/*) all resolve to one HTML
			// file whose static head names the shell's own route. Rewrite the head
			// for the page actually requested so each route presents its own
			// canonical, title, social card and JSON-LD. Uses the ORIGINAL request
			// path: currentPath is already the dest rewrite (/docs/index.html).
			// A page that owns its meta only gains the JSON-LD it lacks (a
			// BreadcrumbList, and a WebApplication on tool pages).
			if (req.method === 'GET' && file.endsWith('.html') && hasSeoRoute(url.pathname)) {
				const head = renderSeoHead(url.pathname, file);
				// /tutorials/* and /walkthroughs/* fetch their content client-side,
				// so the shell alone carries no text for a crawler to read. Render
				// the body too; the player replaces it on load.
				let html = renderCrawlerBody(url.pathname, head) || head;
				// Every catalogued page now passes through here (owned pages gain
				// their missing structured data), so a ?lang= request still gets
				// its translated head declared on top of the rewrite.
				if (html && url.searchParams.has('lang')) {
					html = rewriteLocaleHead(html, url.pathname, url.searchParams.get('lang')) || html;
				}
				if (html) {
					// The rewritten head swaps in this route's own JSON-LD block, so
					// the policy has to describe the rewritten bytes.
					res.set(hardenHeaderBag(collected, html));
					if (fileStatus) res.status(fileStatus);
					res.set('content-type', 'text/html; charset=utf-8');
					res.set('cache-control', HTML_CACHE_CONTROL);
					res.send(html);
					return;
				}
			}
			// A localized page requested with a supported ?lang= declares that language
			// in its head so crawlers index the translation: see server/locale-head.mjs.
			if (req.method === 'GET' && file.endsWith('.html') && url.searchParams.has('lang')) {
				const src = cspForStaticHtml(file);
				const html = src === null ? null : rewriteLocaleHead(src, url.pathname, url.searchParams.get('lang'));
				if (html) {
					res.set(hardenHeaderBag(collected, html));
					if (fileStatus) res.status(fileStatus);
					res.set('content-type', 'text/html; charset=utf-8');
					res.set('cache-control', HTML_CACHE_CONTROL);
					res.send(html);
					return;
				}
			}
			await serveFile(req, res, file, collected, fileStatus);
			return;
		}
	}

	// Post-filesystem rules (the 404.html fallback). A cache policy collected in
	// phase 1 described the file that rule expected to find, not this miss:
	// /agent-3d/<unreleased version>/ inherited `max-age=31536000, immutable`,
	// and the CDN then held that 404 for a year after the version was cut.
	for (const key of Object.keys(collected)) {
		if (key.toLowerCase() === 'cache-control') delete collected[key];
	}
	for (const route of postFsRoutes) {
		const m = route.re.exec(currentPath);
		if (!m) continue;
		if (!hasMatches(route, req, url)) continue;
		if (route.headers) {
			for (const [k, v] of Object.entries(route.headers)) collected[k] = substitute(v, m);
		}
		if (route.dest) {
			const file = resolveStatic(substitute(route.dest, m));
			if (file) {
				if (file.endsWith('.html')) varyOnAccept(collected);
				if (wantsMarkdown) {
					sendMarkdown(res, collected, route.status || 404, notFoundMarkdown(url.pathname, CANONICAL_ORIGIN));
					return;
				}
				await serveFile(req, res, file, collected, route.status || 404);
				return;
			}
		}
		if (route.status) {
			res.status(route.status).set(collected).end();
			return;
		}
	}

	res.status(404).set(collected).type('text/plain').send('Not found');
});

// Body-parser failures (malformed JSON, over-limit payloads) → clean 4xx.
app.use(bodyParseErrorHandler({ bodyLimit: BODY_LIMIT }));

process.on('unhandledRejection', (reason) => {
	console.error('[server] unhandled rejection:', reason);
});

// Last-resort backstop: a stray synchronous throw or an un-listened stream
// 'error' (e.g. an upstream socket reset outside the proxy's own await path)
// must not terminate the container — it would drop every other in-flight
// request. Log and keep serving; Cloud Run recycles unhealthy instances.
process.on('uncaughtException', (err) => {
	console.error('[server] uncaught exception:', err);
});

const server = app.listen(PORT, (bindError) => {
	// Express 5 passes a failed bind to this callback as well. The 'error'
	// handler below reports it; logging "listening" here would let a harness
	// that trusts that line accept whatever else owns the port.
	if (bindError) return;
	console.log(
		`[server] three-ws listening on :${PORT} (api: ${API_ROOT}, static: ${DIST_ROOT}, routes: ${phase1Routes.length}+${postFsRoutes.length})`,
	);
});
// A failed bind (EADDRINUSE, EACCES) leaves nothing holding the event loop, so
// without this the process ended with code 0 and looked like a clean exit.
// Fail loudly so the supervisor (Cloud Run, a test harness) sees a crash.
server.on('error', (err) => {
	console.error(`[server] cannot listen on :${PORT}: ${err?.code || ''} ${err?.message || err}`);
	process.exit(1);
});
// SSE endpoints hold connections open; keep Node's idle timeouts out of the way
// (Cloud Run enforces the real request deadline).
// Scene Studio co-editing websocket (api/_lib/scene-collab-server.js).
attachSceneCollab(server);
attachTwinRelay(server, relayTokenHashOf);
// The same region block for websockets, which never reach Express.
guardUpgrades(server);
server.requestTimeout = 0;
server.headersTimeout = 65_000;
server.keepAliveTimeout = 620_000;

// Cloud Run sends SIGTERM before scale-down; finish in-flight work, then exit.
process.on('SIGTERM', () => {
	console.log('[server] SIGTERM received, draining…');
	void Promise.allSettled([flushSceneCollab(), flushSpans()]).finally(() => server.close(() => process.exit(0)));
	setTimeout(() => process.exit(0), 10_000).unref();
});
