/**
 * POST/GET /api/forge-batch: queue N /api/forge submissions from one call and
 * run them one at a time as a group (api/forge-batch.js).
 *
 * /api/forge itself is never exercised here: every self-call is a mocked
 * `fetch`, so these tests pin forge-batch.js's own contract (validation,
 * one-at-a-time scheduling, per-item isolation, group status, Redis-backed
 * retrieval) independent of the real generation pipeline. The fairness,
 * throttle, resume, cancel and retry rules live in
 * tests/forge-batch-fairness.test.js.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	});
});

const store = new Map();
function fakeRedis() {
	return {
		async set(key, value, opts = {}) {
			if (opts.nx && store.has(key)) return null;
			store.set(key, value);
			return 'OK';
		},
		async get(key) {
			return store.has(key) ? store.get(key) : null;
		},
		async del(key) {
			return store.delete(key) ? 1 : 0;
		},
	};
}

vi.mock('../../api/_lib/content-safety.js', () => ({
	screenText: async () => ({ checked: false, flagged: false, categories: [] }),
}));

vi.mock('../../api/_lib/redis.js', () => ({
	getRedis: () => fakeRedis(),
}));

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: {
			...actual.limits,
			forgeBatchSubmit: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			forgeBatchStatus: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
		clientIp: () => '203.0.113.9',
	};
});

// POST /api/forge-batch needs an account (api/_lib/creator-account.js). These tests pin what
// happens past that gate, so the caller is a signed-in account.
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'acct-batch' }),
}));

const { default: handler } = await import('../../api/forge-batch.js');

function makePostReq(body, { headers = {} } = {}) {
	return {
		method: 'POST',
		url: '/api/forge-batch',
		headers: { 'content-type': 'application/json', ...headers },
		on(event, cb) {
			if (event === 'data') cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
}

function makeGetReq(url, { headers = {} } = {}) {
	return { method: 'GET', url, headers };
}

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(name, value) {
			this.headers[String(name).toLowerCase()] = value;
		},
		getHeader(name) {
			return this.headers[String(name).toLowerCase()];
		},
		end(body) {
			this.body = body ? JSON.parse(body) : null;
		},
	};
}

function mockFetchSequence(impl) {
	vi.stubGlobal('fetch', vi.fn(impl));
}

function jsonResponse(status, data) {
	return { ok: status >= 200 && status < 300, status, json: async () => data };
}

const PROMPTS = ['a red armchair', 'a clay pot', 'a brass lamp', 'a wooden stool'];

describe('POST /api/forge-batch', () => {
	beforeEach(() => {
		store.clear();
		vi.unstubAllGlobals();
	});

	it('submits the first item only and holds the rest until it finishes', async () => {
		let n = 0;
		mockFetchSequence(async (url) => {
			expect(String(url)).toBe('https://three.ws/api/forge');
			n += 1;
			return jsonResponse(200, { job_id: `job-${n}`, status: 'queued', path: 'image', tier: 'draft', backend: 'nvidia' });
		});

		const req = makePostReq({ items: PROMPTS.map((prompt) => ({ prompt })) });
		const res = makeRes();
		await handler(req, res);

		expect(res.statusCode).toBe(200);
		expect(res.body.batch_id).toBeTruthy();
		expect(res.body.max_active).toBe(1);
		expect(n).toBe(1);
		expect(res.body.items.map((i) => i.status)).toEqual(['queued', 'pending', 'pending', 'pending']);
		expect(res.body.items[0]).toMatchObject({ ok: true, job_id: 'job-1', backend: 'nvidia' });
		expect(res.body.status).toBe('running');
		expect(res.body.summary).toMatchObject({ total: 4, active: 1, pending: 3 });
	});

	it('isolates one failing item: the rest still run with real job ids', async () => {
		mockFetchSequence(async (url, init) => {
			const body = JSON.parse(init.body);
			if (body.prompt === 'a broken teapot') return jsonResponse(400, { error: 'invalid_options', message: 'nope' });
			return jsonResponse(200, { job_id: `job-${body.prompt}`, status: 'done', glb_url: 'https://cdn.example/x.glb' });
		});

		const req = makePostReq({ items: [{ prompt: 'a red armchair' }, { prompt: 'a broken teapot' }, { prompt: 'a brass lamp' }] });
		const start = makeRes();
		await handler(req, start);
		expect(start.statusCode).toBe(200);
		// One submission per request: each poll runs the next item.
		let res;
		for (let i = 0; i < 2; i++) {
			res = makeRes();
			await handler(makeGetReq(`/api/forge-batch?batch=${start.body.batch_id}`), res);
		}

		expect(res.statusCode).toBe(200);
		expect(res.body.items[0]).toMatchObject({ ok: true, status: 'done', job_id: 'job-a red armchair' });
		expect(res.body.items[1]).toMatchObject({ ok: false, status: 'failed', error: 'invalid_options', retryable: false });
		expect(res.body.items[2]).toMatchObject({ ok: true, status: 'done', job_id: 'job-a brass lamp' });
		expect(res.body.status).toBe('partial');
	});

	it('rejects an empty items array', async () => {
		const req = makePostReq({ items: [] });
		const res = makeRes();
		await handler(req, res);
		expect(res.statusCode).toBe(400);
		expect(res.body.error).toBe('missing_items');
	});

	it('rejects a batch larger than the max', async () => {
		const items = Array.from({ length: 9 }, (_, i) => ({ prompt: `prompt ${i}` }));
		const req = makePostReq({ items });
		const res = makeRes();
		await handler(req, res);
		expect(res.statusCode).toBe(400);
		expect(res.body.error).toBe('too_many_items');
	});
});

describe('GET /api/forge-batch?batch=', () => {
	beforeEach(() => {
		store.clear();
		vi.unstubAllGlobals();
	});

	it('runs a 4-item batch to the end, one job at a time, and retrieves it as a group', async () => {
		const done = new Set();
		let n = 0;
		let onGpu = 0;
		let maxOnGpu = 0;
		mockFetchSequence(async (url, init = {}) => {
			if (init.method === 'POST') {
				n += 1;
				onGpu += 1;
				maxOnGpu = Math.max(maxOnGpu, onGpu);
				return jsonResponse(200, { job_id: `job-${n}`, status: 'queued' });
			}
			// Each poll finishes the job it asks about.
			const jobId = decodeURIComponent(String(url).split('job=')[1]);
			if (!done.has(jobId)) {
				done.add(jobId);
				onGpu -= 1;
			}
			return jsonResponse(200, { job_id: jobId, status: 'done', glb_url: `https://cdn.example/${jobId}.glb` });
		});
		const submitRes = makeRes();
		await handler(makePostReq({ items: PROMPTS.map((prompt) => ({ prompt })) }), submitRes);
		const { batch_id } = submitRes.body;

		let pollRes;
		for (let i = 0; i < 4; i++) {
			pollRes = makeRes();
			await handler(makeGetReq(`/api/forge-batch?batch=${batch_id}`), pollRes);
		}

		expect(maxOnGpu).toBe(1);
		expect(pollRes.statusCode).toBe(200);
		expect(pollRes.body.status).toBe('done');
		expect(pollRes.body.items).toHaveLength(4);
		expect(pollRes.body.items.every((i) => i.status === 'done' && i.glb_url)).toBe(true);
	});

	it('404s on an unknown batch id', async () => {
		const req = makeGetReq('/api/forge-batch?batch=does-not-exist');
		const res = makeRes();
		await handler(req, res);
		expect(res.statusCode).toBe(404);
		expect(res.body.error).toBe('batch_not_found');
	});

	it('400s when no batch id is passed', async () => {
		const req = makeGetReq('/api/forge-batch');
		const res = makeRes();
		await handler(req, res);
		expect(res.statusCode).toBe(400);
		expect(res.body.error).toBe('missing_batch');
	});
});
