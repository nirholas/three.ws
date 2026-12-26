// The dashboard's generation usage: GET /api/forge/usage, the read-only look at
// the free-lane bucket behind it, and the panel that shows both.

import { createServer } from 'node:http';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createForgeUsageHandler } from '../api/forge/usage.js';
import { limits } from '../api/_lib/rate-limit.js';

const USER = '11111111-1111-4111-8111-111111111111';
const NONE = { window_days: 7, finished: 0, running: 0, failed: 0, last_at: null };

describe('GET /api/forge/usage', () => {
	let server;
	let base;
	let activity;
	let peek;

	beforeAll(async () => {
		const handler = createForgeUsageHandler({
			authenticate: async (req) => (req.headers.cookie === 'sid=good' ? { id: USER } : null),
			multiplierFor: async (req) => (req.headers['x-three-tier-pass'] === 'bronze' ? 2 : 1),
			peekFree: (...args) => peek(...args),
			readActivity: (...args) => activity(...args),
		});
		server = createServer((req, res) => handler(req, res));
		await new Promise((r) => server.listen(0, '127.0.0.1', r));
		base = `http://127.0.0.1:${server.address().port}/api/forge/usage`;
	});
	afterAll(() => new Promise((r) => server.close(r)));

	const read = (headers = { cookie: 'sid=good' }) => fetch(base, { headers });

	it('answers 401 when signed out', async () => {
		expect((await read({})).status).toBe(401);
	});

	it('gives a user who has never generated the full allowance and zeroes', async () => {
		peek = limits.mcp3dGenerateFreePeek;
		activity = async () => NONE;
		const res = await read();
		expect(res.status).toBe(200);
		expect(res.headers.get('cache-control')).toContain('no-store');
		const body = await res.json();
		expect(body.free.remaining).toBe(body.free.limit);
		expect(body.free.limit).toBeGreaterThan(0);
		expect(body.recent).toEqual(NONE);
	});

	it('reads the bucket the submit charges, spends nothing, and lifts a holder', async () => {
		peek = limits.mcp3dGenerateFreePeek;
		activity = async () => NONE;
		const before = (await (await read()).json()).free;
		await limits.mcp3dGenerateFreeTiered(`user:${USER}`, 1);
		const after = (await (await read()).json()).free;
		expect(after.remaining).toBe(before.remaining - 1);
		expect((await (await read()).json()).free).toEqual(after);

		const holder = (await (await read({ cookie: 'sid=good', 'x-three-tier-pass': 'bronze' })).json()).free;
		expect(holder.limit).toBe(before.limit * 2);
		expect(holder.remaining).toBe(holder.limit - 1);
	});

	it('reports a half it could not read as null, never as zero', async () => {
		peek = async () => null;
		activity = async () => ({ ...NONE, finished: 2 });
		expect(await (await read()).json()).toEqual({ free: null, recent: { ...NONE, finished: 2 } });

		peek = async () => ({ limit: 60, remaining: 60 });
		activity = async () => {
			throw new Error('db down');
		};
		expect(await (await read()).json()).toEqual({ free: { limit: 60, remaining: 60, window: '1 h' }, recent: null });
	});
});

describe('peek on the shared stores', () => {
	const load = async ({ redis = null, sql }) => {
		vi.resetModules();
		vi.doMock('../api/_lib/db.js', () => ({ sql }));
		vi.doMock('../api/_lib/redis.js', () => ({ getRedis: () => redis, isRedisAuthError: () => false }));
		vi.doMock('../api/_lib/env.js', () => ({ env: { NODE_ENV: 'test', DATABASE_URL: 'postgres://stub/db' } }));
		return (await import('../api/_lib/rate-limit.js')).limits;
	};
	afterEach(() => {
		vi.doUnmock('../api/_lib/db.js');
		vi.doUnmock('../api/_lib/redis.js');
		vi.doUnmock('../api/_lib/env.js');
		vi.resetModules();
	});

	it('reads Redis with the read-only script', async () => {
		const evals = [];
		const run = async (script) => {
			evals.push(script);
			return [48, 60];
		};
		const sql = vi.fn(async () => []);
		const peeked = await (await load({ redis: { evalsha: run, eval: run }, sql })).mcp3dGenerateFreePeek('user:a');
		expect(peeked).toEqual({ limit: 60, remaining: 48 });
		expect(evals).toHaveLength(1);
		expect(sql).not.toHaveBeenCalled();
	});

	it('falls back to the durable counter, read with a SELECT, when Redis fails', async () => {
		const down = async () => {
			throw new Error('ECONNREFUSED');
		};
		const queries = [];
		const sql = async (strings) => {
			queries.push(strings.join('?'));
			return [{ hits: 75 }];
		};
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const peeked = await (await load({ redis: { evalsha: down, eval: down }, sql })).mcp3dGenerateFreePeek('user:a');
		expect(peeked).toEqual({ limit: 60, remaining: 0 });
		expect(queries).toHaveLength(1);
		expect(queries[0]).toMatch(/^\s*SELECT/);
		vi.restoreAllMocks();
	});
});
