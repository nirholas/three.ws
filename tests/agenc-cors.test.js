/**
 * /api/agenc/* is the public, credential-free bridge that @three-ws/agenc wraps,
 * and that package documents browser use. The handler called `cors()` without
 * `origins`, which only echoes three.ws's own allowlisted origins, so a dapp on
 * any other site got no Access-Control-Allow-Origin and every read failed in the
 * browser while working from Node. These reads carry no cookie or key and are
 * rate limited per IP, so any origin may make them.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('../api/_lib/db.js', () => ({
	sql: () => Promise.resolve([]),
	isDbUnavailableError: () => false,
	isDbCapacityError: () => false,
}));

vi.mock('../api/_lib/rate-limit.js', () => ({
	clientIp: () => '1.2.3.4',
	limits: { publicIp: async () => ({ success: true, limit: 60, remaining: 59, reset: Date.now() + 1000 }) },
}));

const { default: handler } = await import('../api/agenc/[action].js');

function call(method, query, origin) {
	const headers = {};
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader: (k, v) => {
				headers[k.toLowerCase()] = v;
			},
			getHeader: (k) => headers[k.toLowerCase()],
			status(code) {
				this.statusCode = code;
				return this;
			},
			end(body) {
				resolve({ status: this.statusCode, headers, body: String(body ?? '') });
			},
		};
		handler({ method, url: '/api/agenc/x', query, headers: { origin } }, res);
	});
}

describe('/api/agenc CORS', () => {
	it('lets a page on any origin read the bridge', async () => {
		const out = await call('GET', { action: 'get-agent' }, 'https://some-dapp.example');
		expect(out.status).toBe(400);
		expect(out.headers['access-control-allow-origin']).toBe('*');
		expect(out.headers['access-control-allow-credentials']).toBeUndefined();
	});

	it('answers the preflight for a foreign origin', async () => {
		const out = await call('OPTIONS', { action: 'list-tasks' }, 'https://some-dapp.example');
		expect(out.headers['access-control-allow-origin']).toBe('*');
		expect(out.status).toBeLessThan(300);
	});
});
