// Fairness and accuracy of the generation limiters: a request Forge itself
// failed is not charged, the daily cap says when it resets, and nothing the
// caller controls can mint a fresh allowance.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';

function makeSqlStub() {
	const rows = new Map();
	const sql = (strings, ...values) => {
		const text = strings.join('?');
		if (/DELETE FROM rate_limit_counters/i.test(text)) return Promise.resolve([]);
		const key = `${values[0]}\u0000${values[1]}`;
		if (/INSERT INTO rate_limit_counters/i.test(text)) {
			rows.set(key, (rows.get(key) || 0) + 1);
			return Promise.resolve([{ hits: rows.get(key) }]);
		}
		if (/UPDATE rate_limit_counters/i.test(text)) {
			if (!rows.has(key)) return Promise.resolve([]);
			rows.set(key, Math.max(0, rows.get(key) - 1));
			return Promise.resolve([{ hits: rows.get(key) }]);
		}
		return Promise.resolve([]);
	};
	return { sql };
}

async function load({ redis = null, sqlStub = makeSqlStub(), production = false, ratelimit } = {}) {
	vi.resetModules();
	vi.doMock('../api/_lib/db.js', () => ({ sql: sqlStub.sql }));
	vi.doMock('../api/_lib/redis.js', () => ({ getRedis: () => redis, isRedisAuthError: () => false }));
	vi.doMock('../api/_lib/env.js', () => ({
		env: {
			NODE_ENV: production ? 'production' : 'test',
			VERCEL_ENV: production ? 'production' : 'development',
			DATABASE_URL: 'postgres://stub/db',
			CACHE_REDIS_CMD_TIMEOUT_MS: 3000,
		},
	}));
	if (ratelimit) vi.doMock('@upstash/ratelimit', () => ({ Ratelimit: ratelimit }));
	return import('../api/_lib/rate-limit.js');
}

beforeEach(() => vi.stubEnv('VITEST', '1'));
afterEach(() => {
	vi.unstubAllEnvs();
	vi.doUnmock('../api/_lib/db.js');
	vi.doUnmock('../api/_lib/redis.js');
	vi.doUnmock('../api/_lib/env.js');
	vi.doUnmock('@upstash/ratelimit');
});

function fakeRes(status) {
	const res = new EventEmitter();
	res.statusCode = status;
	return res;
}

describe('refundUnlessServed', () => {
	it.each([400, 402, 409, 422, 429, 500, 502, 503])('refunds once when the submit answers %i', async (status) => {
		const { refundUnlessServed } = await load();
		const refund = vi.fn().mockResolvedValue(true);
		const res = fakeRes(status);
		refundUnlessServed(res, refund);
		res.emit('finish');
		res.emit('finish');
		await new Promise((r) => setTimeout(r, 0));
		expect(refund).toHaveBeenCalledTimes(1);
	});

	it.each([200, 201, 202])('keeps the charge for a %i (the work was done or a job is running)', async (status) => {
		const { refundUnlessServed } = await load();
		const refund = vi.fn();
		const res = fakeRes(status);
		refundUnlessServed(res, refund);
		res.emit('finish');
		await new Promise((r) => setTimeout(r, 0));
		expect(refund).not.toHaveBeenCalled();
	});

	it('swallows a refund that itself fails', async () => {
		const { refundUnlessServed } = await load();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const res = fakeRes(500);
		refundUnlessServed(res, () => Promise.reject(new Error('store down')));
		res.emit('finish');
		await new Promise((r) => setTimeout(r, 0));
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe('refundIfTurnedAway (the platform paid breaker)', () => {
	it.each([400, 429])('hands the breaker hit back for a %i: no lane ran', async (status) => {
		const { refundIfTurnedAway } = await load();
		const refund = vi.fn();
		const res = fakeRes(status);
		refundIfTurnedAway(res, refund);
		res.emit('finish');
		await new Promise((r) => setTimeout(r, 0));
		expect(refund).toHaveBeenCalledTimes(1);
	});

	it.each([200, 202, 500, 502])('keeps it for a %i: a lane may have run and spent', async (status) => {
		const { refundIfTurnedAway } = await load();
		const refund = vi.fn();
		const res = fakeRes(status);
		refundIfTurnedAway(res, refund);
		res.emit('finish');
		await new Promise((r) => setTimeout(r, 0));
		expect(refund).not.toHaveBeenCalled();
	});
});

describe('a 429 always names its limit', () => {
	it('carries the refusing bucket when the handler gave no name', async () => {
		const { limits } = await load();
		const { rateLimited } = await import('../api/_lib/http.js');
		expect((await limits.forgeWorldPlayer('user:bucket-name')).success).toBe(true);
		const r = await limits.forgeWorldPlayer('user:bucket-name');
		expect(r.success).toBe(false);
		expect(typeof r.bucket).toBe('string');
		const headers = {};
		let status = 0;
		let body = '';
		const res = {
			setHeader: (k, v) => (headers[k.toLowerCase()] = v),
			getHeader: (k) => headers[k.toLowerCase()],
			writeHead(s, h) {
				status = s;
				for (const [k, v] of Object.entries(h || {})) headers[k.toLowerCase()] = v;
				return this;
			},
			end: (b) => (body = String(b ?? '')),
			set statusCode(s) {
				status = s;
			},
			get statusCode() {
				return status;
			},
		};
		rateLimited(res, r, 'Too many.');
		const parsed = JSON.parse(body);
		expect(status).toBe(429);
		expect(parsed.limit).toBe(r.bucket);
		expect(Number(headers['retry-after'])).toBeGreaterThan(0);
		expect(headers['ratelimit-remaining']).toBe('0');
	});

	it("keeps the handler's own name when it gives one", async () => {
		const { rateLimited } = await import('../api/_lib/http.js');
		let body = '';
		const headers = {};
		const res = {
			setHeader: (k, v) => (headers[k.toLowerCase()] = v),
			getHeader: (k) => headers[k.toLowerCase()],
			writeHead() {
				return this;
			},
			end: (b) => (body = String(b ?? '')),
			statusCode: 0,
		};
		rateLimited(res, { limit: 3, remaining: 0, reset: Date.now() + 5000, bucket: 'mcp3d:edit' }, 'x', { limit: 'tool_hourly' });
		expect(JSON.parse(body).limit).toBe('tool_hourly');
	});
});

describe('the generation allowance after a Forge failure', () => {
	it('gives the hourly hit back on the paid bucket (durable counter)', async () => {
		const { limits } = await load();
		const before = await limits.mcp3dGenerate('user:a');
		await limits.mcp3dGenerate('user:a');
		await limits.mcp3dGenerateRefund('user:a');
		const after = await limits.mcp3dGenerate('user:a');
		expect(after.remaining).toBe(before.remaining - 1);
	});

	it('gives the hourly hit back on the free bucket', async () => {
		const { limits } = await load();
		const first = await limits.mcp3dGenerateFreeTiered('user:b', 1);
		await limits.mcp3dGenerateFreeRefund('user:b', 1);
		const again = await limits.mcp3dGenerateFreeTiered('user:b', 1);
		expect(again.remaining).toBe(first.remaining);
	});

	it('returns exactly one token on a Redis multi-use window, not the whole bucket', async () => {
		const calls = [];
		class Ratelimit {
			static slidingWindow() { return {}; }
			async limit(id, opts) {
				calls.push(['limit', id, opts]);
				return { success: true, limit: 30, remaining: 29, reset: Date.now() + 1000 };
			}
			async resetUsedTokens(id) { calls.push(['reset', id]); }
		}
		const { limits } = await load({ redis: {}, ratelimit: Ratelimit });
		await limits.mcp3dGenerateRefund('user:c');
		expect(calls).toEqual([['limit', 'user:c', { rate: -1 }]]);
	});
});

describe('429 shape', () => {
	it('carries the code, the limit name, retry-after and the standard headers', async () => {
		vi.resetModules();
		const { rateLimited } = await import('../api/_lib/http.js');
		const headers = {};
		let body;
		const res = {
			statusCode: 0,
			setHeader: (k, v) => (headers[k.toLowerCase()] = v),
			getHeader: (k) => headers[k.toLowerCase()],
			end: (b) => (body = JSON.parse(b)),
		};
		rateLimited(res, { limit: 30, remaining: 0, reset: Date.now() + 90_000 }, 'x', { limit: 'generation_hourly' });
		expect(res.statusCode).toBe(429);
		expect(body.error).toBe('rate_limited');
		expect(body.limit).toBe('generation_hourly');
		expect(body.retry_after).toBeGreaterThanOrEqual(89);
		expect(headers['retry-after']).toBe(String(body.retry_after));
		expect(headers['ratelimit-limit']).toBe('30');
		expect(headers['ratelimit-remaining']).toBe('0');
		expect(Number(headers['ratelimit-reset'])).toBeGreaterThanOrEqual(89);
	});
});

describe('daily paid cap', () => {
	it('says when it resets and hands a hit back', async () => {
		const store = new Map();
		const redis = {
			incr: async (k) => store.set(k, (store.get(k) || 0) + 1).get(k),
			decr: async (k) => store.set(k, (store.get(k) || 0) - 1).get(k),
			set: async (k, v) => store.set(k, v),
			expire: async () => 1,
			get: async () => null,
		};
		vi.resetModules();
		vi.doMock('../api/_lib/redis.js', () => ({ getRedis: () => redis, isRedisAuthError: () => false }));
		const { dailyPaidAllowed, dailyPaidRefund } = await import('../api/_lib/forge-scale.js');
		const a = await dailyPaidAllowed('user:d', { limit: 1 });
		expect(a.ok).toBe(true);
		expect(a.resetAt % 86_400_000).toBe(0);
		expect(a.resetAt).toBeGreaterThan(Date.now());
		expect((await dailyPaidAllowed('user:d', { limit: 1 })).ok).toBe(false);
		await dailyPaidRefund('user:d');
		await dailyPaidRefund('user:d');
		expect((await dailyPaidAllowed('user:d', { limit: 1 })).ok).toBe(true);
		vi.doUnmock('../api/_lib/redis.js');
	});
});

describe('client identity', () => {
	it('ignores caller-supplied forwarded entries behind the load balancer', async () => {
		const { clientIp } = await load();
		const mk = (xff, host = 'three.ws') => ({ headers: { 'x-forwarded-for': xff, host } });
		const real = '203.0.113.9';
		expect(clientIp(mk(`6.6.6.6, ${real}, 34.1.1.1`))).toBe(real);
		expect(clientIp(mk(`7.7.7.7, 8.8.8.8, ${real}, 34.1.1.1`))).toBe(real);
	});

	it('does not read x-real-ip or x-forge-client for the address', async () => {
		const { clientIp } = await load();
		const req = {
			headers: { 'x-real-ip': '9.9.9.9', 'x-forge-client': 'abc', 'x-forwarded-for': '203.0.113.9, 34.1.1.1' },
			socket: { remoteAddress: '10.0.0.1' },
		};
		expect(clientIp(req)).toBe('203.0.113.9');
	});
});

// A store outage must neither take Forge down nor lift every limit.
describe('store outage: Redis cannot answer', () => {
	class DownRatelimit {
		static slidingWindow() {
			return {};
		}
		async limit() {
			throw new Error('ECONNRESET upstash');
		}
		async resetUsedTokens() {
			throw new Error('ECONNRESET upstash');
		}
	}

	it('the free generation bucket keeps counting on the durable store instead of failing open', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { limits } = await load({ redis: {}, ratelimit: DownRatelimit, production: true });
		const first = await limits.mcp3dGenerateFree('user:outage-free');
		expect(first.success).toBe(true);
		expect(first.reason).not.toBe('rate_limiter_degraded');
		let last = first;
		for (let i = 0; i < 400 && last.success; i++) last = await limits.mcp3dGenerateFree('user:outage-free');
		// Bounded: the outage counter refuses once the hourly allowance is spent.
		expect(last.success).toBe(false);
		expect(last.bucket).toBe('mcp3d:generate:free');
		warn.mockRestore();
	});

	it('a refund during the outage lands on the same durable counter', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { limits } = await load({ redis: {}, ratelimit: DownRatelimit, production: true });
		const a = await limits.mcp3dGenerate('user:outage-paid');
		await limits.mcp3dGenerateRefund('user:outage-paid');
		const b = await limits.mcp3dGenerate('user:outage-paid');
		expect(b.success).toBe(true);
		expect(b.remaining).toBe(a.remaining);
		warn.mockRestore();
	});

	it('the paid daily cap counts on this instance while Redis is down, and refunds there', async () => {
		const down = async () => {
			throw new Error('ECONNRESET upstash');
		};
		const redis = { incr: down, decr: down, set: down, expire: down, get: down };
		vi.resetModules();
		vi.doMock('../api/_lib/redis.js', () => ({ getRedis: () => redis, isRedisAuthError: () => false }));
		const { dailyPaidAllowed, dailyPaidRefund } = await import('../api/_lib/forge-scale.js');
		const a = await dailyPaidAllowed('user:outage-daily', { limit: 2 });
		const b = await dailyPaidAllowed('user:outage-daily', { limit: 2 });
		const c = await dailyPaidAllowed('user:outage-daily', { limit: 2 });
		expect([a.ok, b.ok, c.ok]).toEqual([true, true, false]);
		expect(c.degraded).toBe(true);
		expect(c.resetAt % 86_400_000).toBe(0);
		await dailyPaidRefund('user:outage-daily');
		expect((await dailyPaidAllowed('user:outage-daily', { limit: 2 })).ok).toBe(true);
		vi.doUnmock('../api/_lib/redis.js');
	});
});
