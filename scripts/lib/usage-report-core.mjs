// Pure logic behind `npm run usage:report` (scripts/usage-report.mjs): which
// requests count as a human page view, how a URL path collapses to a product
// surface, the BigQuery SQL that counts them, and the ranking that turns the
// counts into "fix this first" and "invest here" lists. No I/O lives here, so
// every rule is covered by tests/usage-report.test.js.
//
// Privacy: visitor counts are APPROX_COUNT_DISTINCT over a fingerprint of IP
// and user agent computed inside BigQuery. No IP, user agent or visitor key
// ever leaves the query; the report only holds counts.

/**
 * User agents that are not a person in a browser: crawlers, link unfurlers,
 * monitors, HTTP libraries, our own scheduler and CDN revalidation. RE2 and
 * JavaScript both accept this pattern, so BigQuery and the tests share it.
 * Matched against the lower-cased user agent; an empty one is a bot too.
 */
export const BOT_UA_PATTERN = [
	'^$', 'bot', 'crawl', 'spider', 'slurp', 'scrape', 'facebookexternalhit', 'meta-externalagent',
	'embedly', 'preview', 'headless', 'lighthouse', 'pingdom', 'uptime', 'monitor', 'curl', 'wget',
	'python', 'go-http', 'java/', 'okhttp', 'axios', 'node-fetch', 'undici', 'node/', 'httpclient',
	'feedfetcher', 'mediapartners', 'whatsapp', 'telegram', 'discord', 'slack', 'linkedin',
	'perplexity', 'bytespider', 'semrush', 'ahrefs', 'yandex', 'baidu', 'sogou', 'applebot',
	'google-cloud-scheduler', 'cloud-cdn-google', 'google-extended', 'googleother', 'gptbot',
	'claude', 'anthropic', 'openai', 'chatgpt', 'cohere', 'ccbot', 'dataforseo', 'postman',
	'insomnia', 'puppeteer', 'playwright', 'phantomjs', 'electron/',
].join('|');

const BOT_UA_RE = new RegExp(BOT_UA_PATTERN);

/** True when the user agent is not a person in a browser. */
export function isBotUserAgent(ua) {
	return BOT_UA_RE.test(String(ua || '').toLowerCase());
}

/**
 * Collapse the high-cardinality parts of a path to a fixed representative that
 * still matches the vercel.json route regexes, so `/m/<uuid>` and
 * `/m/<another uuid>` group together and still resolve to /model.html.
 * Order matters: the news story shape runs before the bare hex rule. Every
 * representative holds a letter, so the digit rule never re-collapses it and a
 * second pass leaves the result unchanged.
 * Each `re` is valid in both RE2 (BigQuery) and JavaScript.
 */
export const PATH_COLLAPSE_RULES = [
	{ re: '/markets/news/20[0-9]{2}-[0-9]{2}/[a-f0-9]{16}[^/]*', rep: '/markets/news/2000-01/f000000000000000' },
	{ re: '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', rep: '00000000-0000-0000-0000-000000000000' },
	{ re: '0x[0-9a-fA-F]{40,64}', rep: '0x0000000000000000000000000000000000000000' },
	{ re: '/[1-9A-HJ-NP-Za-km-z]{32,44}(/|$)', rep: '/z1111111111111111111111111111111$1' },
	{ re: '/[0-9a-fA-F]{16,}(/|$)', rep: '/f000000000000000$1' },
	{ re: '/[0-9]{2,}(/|$)', rep: '/0$1' },
];

/** The same collapse as the SQL, in JavaScript. */
export function collapsePath(path) {
	let p = String(path || '/');
	for (const { re, rep } of PATH_COLLAPSE_RULES) p = p.replace(new RegExp(re, 'g'), rep);
	// The two trailing rules can overlap on adjacent segments (/1234/5678), so
	// run them once more; a third pass never changes anything.
	for (const { re, rep } of PATH_COLLAPSE_RULES.slice(3)) p = p.replace(new RegExp(re, 'g'), rep);
	return p;
}

/** BigQuery expression applying PATH_COLLAPSE_RULES to the SQL value `expr`. */
export function collapsePathSql(expr) {
	const once = (inner, rules) =>
		rules.reduce((acc, { re, rep }) => `REGEXP_REPLACE(${acc}, r'${re}', r'${rep.replace(/\$1/g, '\\1')}')`, inner);
	return once(once(expr, PATH_COLLAPSE_RULES), PATH_COLLAPSE_RULES.slice(3));
}

/** Representative tokens shown as `:id` when a collapsed path is printed. */
export function displayPath(collapsed) {
	return String(collapsed)
		.replace(/\/2000-01\/f0{15}/g, '/:month/:story')
		.replace(/00000000-0000-0000-0000-000000000000/g, ':id')
		.replace(/0x0{40}/g, ':address')
		.replace(/\/z1{31}(?=\/|$)/g, '/:address')
		.replace(/\/f0{15}(?=\/|$)/g, '/:hash')
		.replace(/\/0(?=\/|$)/g, '/:n');
}

/**
 * The phase-1 vercel.json routes (before the `{ handle: "filesystem" }`
 * marker) that rewrite a page, in the order server/index.mjs tries them.
 * Header-only (`continue`), redirect (`status`) and conditional (`has`,
 * `missing`) rules never decide which page served a 200, so they are left out.
 */
export function pageRoutes(routes) {
	const out = [];
	for (const r of routes || []) {
		if (r?.handle === 'filesystem') break;
		if (!r || r.handle || !r.src || !r.dest || r.continue || r.status || r.has || r.missing) continue;
		let re;
		try {
			re = new RegExp(`^${r.src}$`);
		} catch {
			continue;
		}
		out.push({ re, dest: String(r.dest) });
	}
	return out;
}

/**
 * Resolve a collapsed request path to the surface that served it: the HTML
 * page a route rewrites to, the API renderer for server-rendered pages, or
 * the path itself when only the filesystem serves it.
 */
export function resolveSurface(path, compiledRoutes) {
	const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
	for (const { re, dest } of compiledRoutes) {
		const m = re.exec(path) || re.exec(clean);
		if (!m) continue;
		if (/^https?:/.test(dest)) return { key: `redirect:${dest}`, kind: 'redirect' };
		const target = dest.replace(/\$(\d+)/g, (_, n) => m[Number(n)] ?? '').split('?')[0];
		if (target === path || target === clean) break; // identity rewrite: the filesystem serves it
		return { key: target, kind: target.startsWith('/api/') ? 'rendered' : 'page' };
	}
	return { key: clean === '' ? '/' : clean, kind: 'filesystem' };
}

/**
 * Label every surface key with the friendliest name we have: the pages.json
 * title of a registered path that resolves to the same surface.
 * Returns `{ labelFor(key), registered: [{ path, title, section, key }] }`.
 */
export function buildSurfaceIndex(routes, pagesJson) {
	const compiled = pageRoutes(routes);
	const registered = [];
	for (const section of pagesJson?.sections || []) {
		for (const page of section.pages || []) {
			if (!page?.path || !page.path.startsWith('/')) continue;
			registered.push({
				path: page.path,
				title: page.title || page.path,
				section: section.title || section.id || '',
				key: resolveSurface(collapsePath(page.path), compiled).key,
			});
		}
	}
	const byKey = new Map();
	for (const r of registered) if (!byKey.has(r.key)) byKey.set(r.key, r);
	return {
		compiled,
		registered,
		resolve: (collapsed) => resolveSurface(collapsed, compiled),
		labelFor(key, samplePath) {
			const hit = byKey.get(key);
			if (hit) return { title: hit.title, path: hit.path, section: hit.section };
			return { title: displayPath(samplePath || key), path: displayPath(samplePath || key), section: '' };
		},
	};
}

/** `/api/agents/:id/wallet` style family name: the first three segments. */
export function apiFamily(collapsed) {
	const segs = displayPath(collapsed).split('/').filter(Boolean).slice(0, 3);
	return `/${segs.join('/')}`;
}

const DOC_PATH_SQL = (p) =>
	`(NOT STARTS_WITH(${p}, '/api/') AND NOT STARTS_WITH(${p}, '/cdn/') AND NOT STARTS_WITH(${p}, '/@') AND NOT STARTS_WITH(${p}, '/.well-known/') AND NOT REGEXP_CONTAINS(${p}, r'\\.[A-Za-z0-9]{1,12}$'))`;

/**
 * A crawler fleet: one exact user agent that, on one day, loaded pages from
 * at least FLEET.minIps addresses and FLEET.minViews times, where almost
 * every load came with no referrer or almost every load was a path nobody
 * else in that fleet had loaded. People on the same browser version repeat
 * the popular pages and arrive from links; residential-proxy crawlers that
 * run JavaScript behind a current Chrome string do neither.
 */
export const FLEET = { minIps: 50, minViews: 100, noReferrerShare: 0.85, uniquePathShare: 0.9 };

/**
 * The shared CTE: one row per Cloud Run request to the public service inside
 * [now - 2*days, now), tagged with its window (cur or prev), its collapsed
 * path, and whether a person sent it. Internal traffic (the run.app host our
 * scheduler and workers use) is dropped here.
 *
 * A page view is `human` only when all three hold:
 * - `NOT bot`: the user agent is not a known crawler, unfurler, monitor or library;
 * - `ran_js`: the same visitor also fetched an API route or an HTML partial
 *   (nav.html, footer.html), which every page's own JavaScript does, so a
 *   scraper that only downloads documents is excluded;
 * - `NOT fleet`: the user agent was not a crawler fleet that day (see FLEET).
 */
export function baseCte({ table, service, days }) {
	const d = Math.max(1, Math.trunc(days));
	const path = `REGEXP_EXTRACT(http_request.request_url, r'^https?://[^/]+(/[^?#]*)')`;
	return `WITH req AS (
  SELECT
    IF(timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${d} DAY), 'cur', 'prev') AS win,
    ${collapsePathSql(`IFNULL(${path}, '/')`)} AS p,
    FARM_FINGERPRINT(IFNULL(${path}, '/')) AS rk,
    http_request.request_method AS method,
    http_request.status AS status,
    IFNULL(http_request.latency.seconds, 0) * 1000 + IFNULL(http_request.latency.nanos, 0) / 1e6 AS ms,
    REGEXP_CONTAINS(LOWER(IFNULL(http_request.user_agent, '')), r'${BOT_UA_PATTERN}') AS bot,
    FARM_FINGERPRINT(CONCAT(IFNULL(http_request.remote_ip, ''), '|', IFNULL(http_request.user_agent, ''))) AS vk,
    FARM_FINGERPRINT(IFNULL(http_request.user_agent, '')) AS uk,
    FARM_FINGERPRINT(IFNULL(http_request.remote_ip, '')) AS ik,
    http_request.referer IS NULL AS noref,
    DATE(timestamp) AS day,
    timestamp AS ts
  FROM \`${table}\`
  WHERE timestamp >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL ${d * 2} DAY)
    AND log_id = 'run.googleapis.com/requests'
    AND JSON_VALUE(resource.labels.service_name) = '${service}'
    AND NOT ENDS_WITH(NET.HOST(http_request.request_url), '.run.app')
),
js AS (SELECT DISTINCT vk FROM req WHERE STARTS_WITH(p, '/api/') OR ENDS_WITH(p, '.html')),
fleet AS (
  SELECT day, uk FROM req
  WHERE method = 'GET' AND ${DOC_PATH_SQL('p')} AND status IN (200, 304) AND NOT bot
  GROUP BY day, uk
  HAVING COUNT(DISTINCT ik) >= ${FLEET.minIps} AND COUNT(*) >= ${FLEET.minViews}
    AND (COUNTIF(noref) / COUNT(*) >= ${FLEET.noReferrerShare} OR COUNT(DISTINCT rk) / COUNT(*) >= ${FLEET.uniquePathShare})
),
r AS (
  SELECT req.*, js.vk IS NOT NULL AS ran_js, fleet.uk IS NOT NULL AS in_fleet,
    (NOT req.bot AND js.vk IS NOT NULL AND fleet.uk IS NULL) AS human,
    (req.method = 'GET' AND ${DOC_PATH_SQL('req.p')} AND req.status IN (200, 304)) AS page_view
  FROM req
  LEFT JOIN js ON req.vk = js.vk
  LEFT JOIN fleet ON req.day = fleet.day AND req.uk = fleet.uk
)`;
}

/** How much history the window really has (Log Analytics backfills slowly). */
export function coverageSql(opts) {
	return `${baseCte(opts)}
SELECT win, MIN(ts) AS first_ts, MAX(ts) AS last_ts, COUNT(*) AS requests,
  COUNTIF(page_view AND human) AS human_views,
  COUNTIF(page_view AND bot) AS bot_views,
  COUNTIF(page_view AND NOT bot AND NOT ran_js) AS scraper_views,
  COUNTIF(page_view AND NOT bot AND ran_js AND in_fleet) AS fleet_views
FROM r GROUP BY win`;
}

/** Pass 1: every collapsed document path that got a human view or a 404. */
export function pagePathsSql(opts) {
	return `${baseCte(opts)}
SELECT p, COUNT(*) AS n
FROM r
WHERE method = 'GET' AND ${DOC_PATH_SQL('p')} AND human AND (status IN (200, 304) OR status = 404)
GROUP BY p`;
}

/**
 * Pass 2: per surface, joining the request rows to the path→surface map that
 * Node built from vercel.json (passed as the @map array parameter), so
 * visitors are counted once per surface rather than summed across its paths.
 */
export function surfaceStatsSql(opts) {
	return `${baseCte(opts)},
m AS (SELECT e.p AS p, e.s AS s FROM UNNEST(@map) AS e)
SELECT m.s AS surface,
  COUNTIF(r.win = 'cur' AND r.status IN (200, 304)) AS views,
  COUNTIF(r.win = 'prev' AND r.status IN (200, 304)) AS prev_views,
  APPROX_COUNT_DISTINCT(IF(r.win = 'cur' AND r.status IN (200, 304), r.vk, NULL)) AS visitors,
  APPROX_COUNT_DISTINCT(IF(r.win = 'prev' AND r.status IN (200, 304), r.vk, NULL)) AS prev_visitors,
  COUNTIF(r.win = 'cur' AND r.status = 404) AS not_found,
  COUNTIF(r.win = 'cur' AND r.status >= 500) AS server_errors,
  APPROX_QUANTILES(IF(r.win = 'cur', r.ms, NULL), 100)[OFFSET(95)] AS p95_ms
FROM r JOIN m ON r.p = m.p
WHERE r.method = 'GET' AND r.human
GROUP BY surface`;
}

/** Site-wide distinct visitors, once, for the headline. */
export function totalsSql(opts) {
	return `${baseCte(opts)}
SELECT win,
  COUNTIF(page_view AND human) AS views,
  APPROX_COUNT_DISTINCT(IF(page_view AND human, vk, NULL)) AS visitors,
  APPROX_COUNT_DISTINCT(IF(STARTS_WITH(p, '/api/') AND human, vk, NULL)) AS api_clients
FROM r GROUP BY win`;
}

/** API families: volume, callers, errors and latency, people and machines apart. */
export function apiStatsSql(opts) {
	return `${baseCte(opts)}
SELECT REGEXP_EXTRACT(p, r'^(/api(?:/[^/]+){0,2})') AS fam,
  COUNTIF(win = 'cur') AS calls,
  COUNTIF(win = 'prev') AS prev_calls,
  COUNTIF(win = 'cur' AND NOT human) AS machine_calls,
  APPROX_COUNT_DISTINCT(IF(win = 'cur', vk, NULL)) AS callers,
  COUNTIF(win = 'cur' AND status >= 500) AS server_errors,
  COUNTIF(win = 'cur' AND status = 429) AS rate_limited,
  COUNTIF(win = 'cur' AND status >= 400 AND status < 500 AND status != 429) AS client_errors,
  APPROX_QUANTILES(IF(win = 'cur', ms, NULL), 100)[OFFSET(50)] AS p50_ms,
  APPROX_QUANTILES(IF(win = 'cur', ms, NULL), 100)[OFFSET(95)] AS p95_ms
FROM r
WHERE STARTS_WITH(p, '/api/') AND method != 'OPTIONS'
GROUP BY fam
HAVING calls > 0
ORDER BY calls DESC
LIMIT 400`;
}

/** Map pass-1 rows to `[{ p, s }]` for the @map parameter, plus labels. */
export function buildPathMap(pathRows, index) {
	const map = [];
	const samples = new Map();
	for (const row of pathRows) {
		const { key, kind } = index.resolve(row.p);
		if (kind === 'redirect') continue;
		map.push({ p: row.p, s: key });
		const prev = samples.get(key);
		if (!prev || Number(row.n) > prev.n) samples.set(key, { p: row.p, n: Number(row.n) });
	}
	return { map, samples };
}

const num = (v) => (v == null || v === '' ? 0 : Number(v));

/** Percent change, or null when there is no prior period to compare with. */
export function trend(cur, prev) {
	if (!prev) return null;
	return Math.round(((cur - prev) / prev) * 1000) / 10;
}

/**
 * Turn the BigQuery rows into ranked surfaces and API families plus the
 * opportunity lists. `hasPriorWindow` says whether the prior period has real
 * data; without it, growth and decline are not claimed.
 * `fullCoverage` says whether the window spans its whole length; without it,
 * "nobody opened this page" is not claimed either.
 */
export function rankUsage({ surfaceRows, apiRows, index, samples, hasPriorWindow, fullCoverage, minVolume = 50 }) {
	const surfaces = surfaceRows.map((r) => {
		const label = index.labelFor(r.surface, samples.get(r.surface)?.p);
		const views = num(r.views);
		const served = views + num(r.not_found) + num(r.server_errors);
		return {
			surface: r.surface,
			title: label.title,
			path: label.path,
			section: label.section,
			views,
			visitors: num(r.visitors),
			viewsTrendPct: hasPriorWindow ? trend(views, num(r.prev_views)) : null,
			visitorsTrendPct: hasPriorWindow ? trend(num(r.visitors), num(r.prev_visitors)) : null,
			notFound: num(r.not_found),
			serverErrors: num(r.server_errors),
			errorRatePct: served ? Math.round((num(r.server_errors) / served) * 1000) / 10 : 0,
			p95Ms: Math.round(num(r.p95_ms)),
		};
	}).filter((s) => s.views > 0 || s.notFound > 0).sort((a, b) => b.visitors - a.visitors || b.views - a.views);

	const apis = apiRows.map((r) => {
		const calls = num(r.calls);
		return {
			family: apiFamily(r.fam || '/api'),
			calls,
			machineSharePct: calls ? Math.round((num(r.machine_calls) / calls) * 1000) / 10 : 0,
			callers: num(r.callers),
			callsTrendPct: hasPriorWindow ? trend(calls, num(r.prev_calls)) : null,
			serverErrors: num(r.server_errors),
			rateLimited: num(r.rate_limited),
			clientErrors: num(r.client_errors),
			errorRatePct: calls ? Math.round((num(r.server_errors) / calls) * 1000) / 10 : 0,
			p50Ms: Math.round(num(r.p50_ms)),
			p95Ms: Math.round(num(r.p95_ms)),
		};
	}).sort((a, b) => b.calls - a.calls);

	const fixFirst = [
		...surfaces.filter((s) => s.views >= minVolume && s.errorRatePct >= 1).map((s) => ({ what: s.title, path: s.path, why: `${s.errorRatePct}% of ${s.views + s.serverErrors} page loads failed with a server error`, weight: s.serverErrors })),
		...apis.filter((a) => a.calls >= minVolume && a.errorRatePct >= 2).map((a) => ({ what: a.family, path: a.family, why: `${a.errorRatePct}% of ${a.calls} calls failed with a server error`, weight: a.serverErrors })),
	].sort((a, b) => b.weight - a.weight);

	const speedUp = [
		...surfaces.filter((s) => s.views >= minVolume && s.p95Ms >= 1500).map((s) => ({ what: s.title, path: s.path, why: `p95 page response ${s.p95Ms} ms over ${s.views} views`, weight: s.views * s.p95Ms })),
		...apis.filter((a) => a.calls >= minVolume && a.machineSharePct < 50 && a.p95Ms >= 3000).map((a) => ({ what: a.family, path: a.family, why: `p95 ${a.p95Ms} ms (p50 ${a.p50Ms} ms) over ${a.calls} calls`, weight: a.calls * a.p95Ms })),
	].sort((a, b) => b.weight - a.weight);

	const brokenLinks = surfaces.filter((s) => s.notFound >= 5).sort((a, b) => b.notFound - a.notFound)
		.map((s) => ({ what: s.path, notFound: s.notFound }));

	const growing = hasPriorWindow
		? surfaces.filter((s) => s.visitors >= minVolume / 2 && s.visitorsTrendPct != null && s.visitorsTrendPct >= 25).sort((a, b) => b.visitorsTrendPct - a.visitorsTrendPct)
		: [];
	const declining = hasPriorWindow
		? surfaces.filter((s) => s.visitors >= minVolume / 2 && s.visitorsTrendPct != null && s.visitorsTrendPct <= -25).sort((a, b) => a.visitorsTrendPct - b.visitorsTrendPct)
		: [];

	let unvisited = null;
	if (fullCoverage) {
		const seen = new Set(surfaces.filter((s) => s.views > 0).map((s) => s.surface));
		const byKey = new Map();
		for (const r of index.registered) if (!seen.has(r.key) && !byKey.has(r.key)) byKey.set(r.key, r);
		unvisited = [...byKey.values()].map((r) => ({ title: r.title, path: r.path, section: r.section }));
	}

	return { surfaces, apis, opportunities: { fixFirst, speedUp, brokenLinks, growing, declining, unvisited } };
}
