import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	isBotUserAgent, collapsePath, collapsePathSql, displayPath, pageRoutes, resolveSurface, buildSurfaceIndex,
	apiFamily, buildPathMap, rankUsage, trend, baseCte, surfaceStatsSql, PATH_COLLAPSE_RULES, BOT_UA_PATTERN, FLEET,
} from '../scripts/lib/usage-report-core.mjs';

const routes = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).routes;
const pages = JSON.parse(readFileSync(new URL('../data/pages.json', import.meta.url), 'utf8'));

describe('isBotUserAgent', () => {
	it('keeps people in browsers', () => {
		expect(isBotUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBe(false);
		expect(isBotUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36')).toBe(false);
	});
	it('drops crawlers, unfurlers, monitors, libraries, our scheduler and CDN revalidation', () => {
		for (const ua of [
			'', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
			'Mozilla/5.0 (compatible; Baiduspider-render/2.0)', 'facebookexternalhit/1.1', 'Twitterbot/1.0',
			'Slackbot-LinkExpanding 1.0', 'WhatsApp/2.23', 'curl/8.5.0', 'python-requests/2.32', 'node-fetch/1.0',
			'Google-Cloud-Scheduler', 'Cloud-CDN-Google (GFE/2.0)', 'Mozilla/5.0 HeadlessChrome/120.0',
			'Mozilla/5.0 (compatible; GPTBot/1.2)', 'ClaudeBot/1.0', 'Mozilla/5.0 Chrome-Lighthouse',
		]) expect(isBotUserAgent(ua), ua).toBe(true);
	});
	it('uses only syntax RE2 accepts, so BigQuery runs the same pattern', () => {
		expect(BOT_UA_PATTERN).not.toMatch(/\(\?[=!<]/);
	});
});

describe('collapsePath', () => {
	it('folds ids into representatives that still match the route table', () => {
		expect(collapsePath('/m/6f1c2d3e-1111-4222-8333-944455556666/use')).toBe('/m/00000000-0000-0000-0000-000000000000/use');
		expect(collapsePath('/markets/news/2026-10/60423c7c2c274646-micron-stock-falls')).toBe('/markets/news/2000-01/f000000000000000');
		expect(collapsePath('/wallet/FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump')).toBe('/wallet/z1111111111111111111111111111111');
		expect(collapsePath('/address/0xAbC0000000000000000000000000000000000def')).toBe('/address/0x0000000000000000000000000000000000000000');
		expect(collapsePath('/thing/123/456')).toBe('/thing/0/0');
		expect(collapsePath('/forge')).toBe('/forge');
		expect(collapsePath('/features/text-to-3d-model-generator')).toBe('/features/text-to-3d-model-generator');
	});
	it('is idempotent: collapsing a collapsed path changes nothing', () => {
		for (const p of ['/markets/news/2026-10/60423c7c2c274646-x', '/wallet/FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump', '/h/0123456789abcdef0123', '/thing/123/456']) {
			expect(collapsePath(collapsePath(p))).toBe(collapsePath(p));
		}
	});
	it('prints representatives as readable placeholders', () => {
		expect(displayPath(collapsePath('/m/6f1c2d3e-1111-4222-8333-944455556666/use'))).toBe('/m/:id/use');
		expect(displayPath(collapsePath('/markets/news/2026-10/60423c7c2c274646-x'))).toBe('/markets/news/:month/:story');
		expect(displayPath('/thing/0/0')).toBe('/thing/:n/:n');
		expect(displayPath(collapsePath('/wallet/FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump'))).toBe('/wallet/:address');
		expect(displayPath(collapsePath('/h/0123456789abcdef0123'))).toBe('/h/:hash');
	});
	it('builds SQL that applies every rule, in RE2 replacement syntax', () => {
		const sql = collapsePathSql('x');
		for (const { re } of PATH_COLLAPSE_RULES) expect(sql).toContain(`r'${re}'`);
		expect(sql).not.toContain('$1');
		expect(sql).toContain('\\1');
		for (const { re } of PATH_COLLAPSE_RULES) expect(re).not.toMatch(/\(\?[=!<]/);
	});
});

describe('surface resolution against the live route table', () => {
	const compiled = pageRoutes(routes);
	it('resolves dynamic pages to the HTML that serves them', () => {
		expect(resolveSurface(collapsePath('/m/6f1c2d3e-1111-4222-8333-944455556666'), compiled).key).toBe('/model.html');
		expect(resolveSurface(collapsePath('/m/6f1c2d3e-1111-4222-8333-944455556666/use'), compiled).key).toBe('/model-use.html');
		expect(resolveSurface(collapsePath('/markets/news/2026-10/60423c7c2c274646-a-story'), compiled)).toEqual({ key: '/api/news/story-page', kind: 'rendered' });
	});
	it('falls back to the path for filesystem pages', () => {
		expect(resolveSurface('/definitely-not-a-route-xyz/', compiled)).toEqual({ key: '/definitely-not-a-route-xyz', kind: 'filesystem' });
	});
	it('labels surfaces with their pages.json titles', () => {
		const index = buildSurfaceIndex(routes, pages);
		const home = index.registered.find((r) => r.path === '/');
		expect(home.title).toBe('Home');
		expect(index.labelFor(home.key).title).toBe('Home');
		expect(index.labelFor('/model.html', '/m/00000000-0000-0000-0000-000000000000').path).toBe('/m/:id');
	});
	it('groups API paths into three-segment families', () => {
		expect(apiFamily(collapsePath('/api/agents/6f1c2d3e-1111-4222-8333-944455556666/wallet/balance'))).toBe('/api/agents/:id');
		expect(apiFamily('/api/forge')).toBe('/api/forge');
	});
	it('maps pass-1 rows to the @map parameter and keeps the busiest sample path', () => {
		const index = buildSurfaceIndex(routes, pages);
		const { map, samples } = buildPathMap([
			{ p: '/m/00000000-0000-0000-0000-000000000000', n: '9' },
			{ p: '/m/00000000-0000-0000-0000-000000000000/', n: '2' },
		], index);
		expect(map.every((e) => e.s === '/model.html')).toBe(true);
		expect(samples.get('/model.html').p).toBe('/m/00000000-0000-0000-0000-000000000000');
	});
});

describe('SQL', () => {
	const opts = { table: 'p.d._AllLogs', service: 'three-ws-api', days: 30 };
	it('reads two windows from the request log of the public service only', () => {
		const sql = baseCte(opts);
		expect(sql).toContain('INTERVAL 60 DAY');
		expect(sql).toContain("INTERVAL 30 DAY), 'cur', 'prev'");
		expect(sql).toContain("log_id = 'run.googleapis.com/requests'");
		expect(sql).toContain("JSON_VALUE(resource.labels.service_name) = 'three-ws-api'");
		expect(sql).toContain("NOT ENDS_WITH(NET.HOST(http_request.request_url), '.run.app')");
	});
	it('never selects an IP or user agent, only a fingerprint inside the query', () => {
		const sql = surfaceStatsSql(opts);
		expect(sql).toMatch(/FARM_FINGERPRINT\(CONCAT\(IFNULL\(http_request\.remote_ip/);
		expect(sql.split('FARM_FINGERPRINT')[1]).not.toMatch(/AS remote_ip|AS user_agent|AS ip/);
		expect(sql).toContain('APPROX_COUNT_DISTINCT');
	});
	it('counts a page view as human only when no bot, the page JavaScript ran, and no crawler fleet', () => {
		const sql = baseCte(opts);
		expect(sql).toContain("js AS (SELECT DISTINCT vk FROM req WHERE STARTS_WITH(p, '/api/') OR ENDS_WITH(p, '.html'))");
		expect(sql).toContain('(NOT req.bot AND js.vk IS NOT NULL AND fleet.uk IS NULL) AS human');
		expect(sql).toContain(`COUNT(DISTINCT ik) >= ${FLEET.minIps} AND COUNT(*) >= ${FLEET.minViews}`);
		expect(sql).toContain('GROUP BY day, uk');
		expect(surfaceStatsSql(opts)).toContain('r.human');
	});
	it('does not treat manifests, .well-known files or long extensions as pages', () => {
		const sql = baseCte(opts);
		expect(sql).toContain("NOT STARTS_WITH(req.p, '/.well-known/')");
		expect(sql).toContain('{1,12}$');
	});
});

describe('rankUsage', () => {
	const index = buildSurfaceIndex(routes, pages);
	const homeKey = index.registered.find((r) => r.path === '/').key;
	const surfaceRows = [
		{ surface: homeKey, views: '1000', prev_views: '500', visitors: '400', prev_visitors: '200', not_found: '0', server_errors: '30', p95_ms: '2100' },
		{ surface: '/model.html', views: '300', prev_views: '600', visitors: '100', prev_visitors: '250', not_found: '12', server_errors: '0', p95_ms: '300' },
		{ surface: '/ghost', views: '0', prev_views: '0', visitors: '0', prev_visitors: '0', not_found: '40', server_errors: '0', p95_ms: '5' },
	];
	const apiRows = [
		{ fam: '/api/forge', calls: '500', prev_calls: '400', machine_calls: '10', callers: '90', server_errors: '50', rate_limited: '3', client_errors: '5', p50_ms: '900', p95_ms: '9000' },
		{ fam: '/api/healthz', calls: '900', prev_calls: '900', machine_calls: '900', callers: '2', server_errors: '0', rate_limited: '0', client_errors: '0', p50_ms: '20', p95_ms: '4000' },
	];
	const samples = new Map([['/model.html', { p: '/m/00000000-0000-0000-0000-000000000000', n: 300 }]]);

	it('ranks by visitors and puts failing, slow, growing and declining surfaces in their lists', () => {
		const out = rankUsage({ surfaceRows, apiRows, index, samples, hasPriorWindow: true, fullCoverage: true });
		expect(out.surfaces[0].title).toBe('Home');
		expect(out.surfaces[0].visitorsTrendPct).toBe(100);
		expect(out.opportunities.fixFirst.map((f) => f.what)).toEqual(['/api/forge', 'Home']);
		expect(out.opportunities.speedUp.map((f) => f.what)).toEqual(['/api/forge', 'Home']);
		expect(out.opportunities.growing.map((g) => g.title)).toEqual(['Home']);
		expect(out.opportunities.declining.map((g) => g.path)).toEqual(['/m/:id']);
		expect(out.opportunities.brokenLinks.map((b) => b.what)).toEqual(['/ghost', '/m/:id']);
	});
	it('ignores machine-only API traffic when judging speed', () => {
		const out = rankUsage({ surfaceRows, apiRows, index, samples, hasPriorWindow: true, fullCoverage: true });
		expect(out.opportunities.speedUp.find((s) => s.what === '/api/healthz')).toBeUndefined();
	});
	it('claims no trend without a prior window and no unvisited pages without full coverage', () => {
		const out = rankUsage({ surfaceRows, apiRows, index, samples, hasPriorWindow: false, fullCoverage: false });
		expect(out.surfaces[0].visitorsTrendPct).toBeNull();
		expect(out.opportunities.growing).toEqual([]);
		expect(out.opportunities.unvisited).toBeNull();
	});
	it('lists registered pages with no human views once coverage is full', () => {
		const out = rankUsage({ surfaceRows, apiRows, index, samples, hasPriorWindow: true, fullCoverage: true });
		const paths = out.opportunities.unvisited.map((u) => u.path);
		expect(paths).not.toContain('/');
		expect(paths.length).toBeGreaterThan(10);
	});
	it('computes trends as rounded percentages', () => {
		expect(trend(150, 100)).toBe(50);
		expect(trend(1, 3)).toBe(-66.7);
		expect(trend(5, 0)).toBeNull();
	});
});
