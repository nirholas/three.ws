// /analytics and GET /api/platform/analytics are closed to the public unless
// PLATFORM_ANALYTICS_PUBLIC is on. Collection is untouched: the switch only
// decides whether the totals are served.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const readPlatformAnalytics = vi.fn(async () => ({ metrics: { agents: { total: 3 } }, errors: [] }));
const cacheGet = vi.fn(async () => null);
vi.mock('../api/_lib/platform-analytics.js', () => ({
	readPlatformAnalytics: (...a) => readPlatformAnalytics(...a),
	resolveWindow: () => '30d',
}));
vi.mock('../api/_lib/cache.js', () => ({ cacheGet: (...a) => cacheGet(...a), cacheSet: vi.fn(async () => {}) }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { publicIp: vi.fn(async () => ({ success: true, limit: 60, remaining: 59, reset: 0 })) },
	clientIp: () => '203.0.113.7',
}));

const { default: handler } = await import('../api/platform/analytics.js');
const { isClosedPage } = await import('../server/closed-pages.mjs');

async function call() {
	const res = {
		statusCode: 200,
		headers: {},
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(body) { this.body = body; },
	};
	await handler({ method: 'GET', headers: {}, url: '/api/platform/analytics' }, res);
	return { status: res.statusCode, headers: res.headers, body: JSON.parse(res.body) };
}

const DIST = path.resolve('/srv/dist');
const PAGE = path.join(DIST, 'analytics.html');
const read = (p) => readFileSync(path.resolve(__dirname, '..', p), 'utf8');

const SAVED = process.env.PLATFORM_ANALYTICS_PUBLIC;
beforeEach(() => {
	readPlatformAnalytics.mockClear();
	cacheGet.mockClear();
	delete process.env.PLATFORM_ANALYTICS_PUBLIC;
});
afterEach(() => {
	if (SAVED === undefined) delete process.env.PLATFORM_ANALYTICS_PUBLIC;
	else process.env.PLATFORM_ANALYTICS_PUBLIC = SAVED;
});

describe('PLATFORM_ANALYTICS_PUBLIC', () => {
	it('is off by default: the API serves no figures and reads neither cache nor database', async () => {
		const { status, headers, body } = await call();
		expect(status).toBe(200);
		expect(body).toEqual({ available: false, data: null });
		expect(headers['cache-control']).toBe('no-store');
		expect(cacheGet).not.toHaveBeenCalled();
		expect(readPlatformAnalytics).not.toHaveBeenCalled();
	});

	it.each(['false', '0', '', 'off'])('stays off for %j', async (value) => {
		process.env.PLATFORM_ANALYTICS_PUBLIC = value;
		expect((await call()).body.available).toBe(false);
		expect(isClosedPage(DIST, PAGE)).toBe(true);
	});

	it.each(['true', '1', 'TRUE', ' on '])('serves the page and the totals for %j', async (value) => {
		process.env.PLATFORM_ANALYTICS_PUBLIC = value;
		expect((await call()).body.metrics.agents.total).toBe(3);
		expect(isClosedPage(DIST, PAGE)).toBe(false);
	});

	it('closes only the platform page', () => {
		expect(isClosedPage(DIST, path.join(DIST, 'marketplace-analytics.html'))).toBe(false);
		expect(isClosedPage(DIST, path.join(DIST, 'docs/walk/analytics.html'))).toBe(false);
	});

	it('is not linked from the menu, footer, Hub or page index while it is closed', () => {
		for (const file of ['public/nav-data.js', 'public/footer.html', 'src/hub/domains.js', 'data/pages.json']) {
			expect(read(file), file).not.toMatch(/["']\/analytics["']/);
		}
	});
});
