import { describe, it, expect, afterEach } from 'vitest';
import { createServer } from 'node:http';
import { runWithRequestContext, runWithRpcCaller, noteRateLimit } from '../api/_lib/request-context.js';
import { createRateLimitHolder, advertiseRateLimit } from '../server/rate-limit-headers.mjs';

// Every API response that checked a limiter carries RateLimit-* headers, not
// only a 429 (server/rate-limit-headers.mjs). The limiter notes its result on
// the request context, and the server writes the tightest one as the head goes
// out. These drive a real HTTP response through that path.

let server;

afterEach(() => new Promise((resolve) => (server ? server.close(resolve) : resolve())));

function serve(handler) {
	return new Promise((resolve) => {
		server = createServer((req, res) => {
			const rateLimit = createRateLimitHolder();
			advertiseRateLimit(res, rateLimit);
			runWithRequestContext({ req, rateLimit }, () => handler(req, res));
		});
		server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`));
	});
}

describe('RateLimit-* headers on API responses', () => {
	it('advertises a limiter checked by a handler that answered 200', async () => {
		const base = await serve((_req, res) => {
			noteRateLimit({ success: true, limit: 60, remaining: 59, reset: Date.now() + 30_000 });
			res.end('ok');
		});
		const res = await fetch(base);
		expect(res.status).toBe(200);
		expect(res.headers.get('ratelimit-limit')).toBe('60');
		expect(res.headers.get('ratelimit-remaining')).toBe('59');
		const reset = Number(res.headers.get('ratelimit-reset'));
		expect(reset).toBeGreaterThan(25);
		expect(reset).toBeLessThanOrEqual(30);
	});

	it('advertises the tightest of several buckets', async () => {
		const base = await serve((_req, res) => {
			noteRateLimit({ success: true, limit: 1000, remaining: 990, reset: Date.now() + 60_000 });
			noteRateLimit({ success: true, limit: 10, remaining: 1, reset: Date.now() + 60_000 });
			noteRateLimit({ success: true, limit: 100, remaining: 50, reset: Date.now() + 60_000 });
			res.end('ok');
		});
		const res = await fetch(base);
		expect(res.headers.get('ratelimit-limit')).toBe('10');
		expect(res.headers.get('ratelimit-remaining')).toBe('1');
	});

	it('reaches the response from inside a nested context', async () => {
		const base = await serve((_req, res) =>
			runWithRpcCaller('test', () => {
				noteRateLimit({ success: true, limit: 5, remaining: 4, reset: Date.now() + 1000 });
				res.end('ok');
			}),
		);
		const res = await fetch(base);
		expect(res.headers.get('ratelimit-limit')).toBe('5');
	});

	it('keeps headers a handler set itself', async () => {
		const base = await serve((_req, res) => {
			noteRateLimit({ success: true, limit: 10, remaining: 1, reset: Date.now() + 1000 });
			res.setHeader('ratelimit-limit', '300');
			res.setHeader('ratelimit-remaining', '299');
			res.end('ok');
		});
		const res = await fetch(base);
		expect(res.headers.get('ratelimit-limit')).toBe('300');
		expect(res.headers.get('ratelimit-remaining')).toBe('299');
	});

	it('adds nothing when no limiter ran, or a result has no budget', async () => {
		const base = await serve((_req, res) => {
			noteRateLimit({ success: false, reason: 'rate_limiter_unavailable', reset: Date.now() + 1000 });
			res.end('ok');
		});
		const res = await fetch(base);
		expect(res.headers.get('ratelimit-limit')).toBeNull();
	});

	it('is a no-op outside a request', () => {
		expect(() => noteRateLimit({ success: true, limit: 1, remaining: 0, reset: Date.now() })).not.toThrow();
	});
});
