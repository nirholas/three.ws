// GET /api/marketplace/analytics is closed to the public unless
// MARKETPLACE_ANALYTICS_PUBLIC is on. Collection is untouched: the switch only
// decides whether the totals are served, so turning it on shows full history.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const sql = vi.fn(async () => []);
vi.mock('../api/_lib/db.js', () => ({
	sql: (...a) => sql(...a),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
	isStoragePressured: () => false,
}));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { publicIp: vi.fn(async () => ({ success: true, limit: 60, remaining: 59, reset: 0 })) },
	clientIp: () => '203.0.113.7',
}));

const { default: handler } = await import('../api/marketplace/analytics.js');

async function call() {
	const res = {
		statusCode: 200,
		headers: {},
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		getHeader(k) { return this.headers[k.toLowerCase()]; },
		end(body) { this.body = body; },
	};
	await handler({ method: 'GET', headers: {}, url: '/api/marketplace/analytics' }, res);
	return { status: res.statusCode, body: JSON.parse(res.body) };
}

const SAVED = process.env.MARKETPLACE_ANALYTICS_PUBLIC;
beforeEach(() => { sql.mockClear(); delete process.env.MARKETPLACE_ANALYTICS_PUBLIC; });
afterEach(() => {
	if (SAVED === undefined) delete process.env.MARKETPLACE_ANALYTICS_PUBLIC;
	else process.env.MARKETPLACE_ANALYTICS_PUBLIC = SAVED;
});

describe('MARKETPLACE_ANALYTICS_PUBLIC', () => {
	it('is off by default: no figures are served and the database is not read', async () => {
		expect(await call()).toEqual({ status: 200, body: { available: false, data: null } });
		expect(sql).not.toHaveBeenCalled();
	});

	it.each(['false', '0', '', 'off'])('stays off for %j', async (value) => {
		process.env.MARKETPLACE_ANALYTICS_PUBLIC = value;
		expect((await call()).body.available).toBe(false);
	});

	it.each(['true', '1', 'TRUE', ' on '])('serves the full report for %j', async (value) => {
		process.env.MARKETPLACE_ANALYTICS_PUBLIC = value;
		const { body } = await call();
		expect(body.available).toBe(true);
		expect(body.data.summary.totalSales).toBe(0);
		expect(sql).toHaveBeenCalled();
	});
});
