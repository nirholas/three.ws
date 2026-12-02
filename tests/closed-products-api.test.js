// GET /api/compliance/closed-products: the public list behind /legal/closed-products.
import { test, expect, vi } from 'vitest';

vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { publicIp: async () => ({ success: true, limit: 10, remaining: 9, reset: 0 }) },
	clientIp: () => '127.0.0.1',
}));

const handler = (await import('../api/compliance/closed-products.js')).default;
const { CLOSED_ON, listClosedProducts } = await import('../api/_lib/closed-products.js');

function run(httpMethod) {
	const headers = {};
	const res = {
		statusCode: 0,
		body: '',
		headersSent: false,
		writableEnded: false,
		setHeader(k, v) { headers[String(k).toLowerCase()] = v; },
		getHeader(k) { return headers[String(k).toLowerCase()]; },
		end(p) { this.writableEnded = true; this.body = p ? String(p) : ''; return this; },
	};
	const req = { method: httpMethod, url: '/api/compliance/closed-products', headers: {}, socket: { remoteAddress: '127.0.0.1' } };
	return handler(req, res).then(() => ({ res, headers }));
}

test('GET returns the full list and a short public cache', async () => {
	const { res, headers } = await run('GET');
	expect(res.statusCode).toBe(200);
	const body = JSON.parse(res.body);
	expect(body.closed_on).toBe(CLOSED_ON);
	expect(body.products).toEqual(listClosedProducts());
	expect(body.products.length).toBeGreaterThan(10);
	expect(headers['cache-control']).toMatch(/s-maxage=\d+/);
});

test('POST is refused', async () => {
	const { res } = await run('POST');
	expect(res.statusCode).toBe(405);
});
