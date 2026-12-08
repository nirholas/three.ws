/**
 * A batch item is one generation however many times it is sent
 * (api/forge-batch.js submitItem). Each item carries an Idempotency-Key on its
 * /api/forge submit: a resend after the submit timed out (the first may still
 * be starting a job on the server), a resend after a stated wait, and a
 * request that overlaps another poll all reuse it, so /api/forge answers with
 * the first job instead of starting a second one. Retrying an item whose job
 * really failed is a new attempt and gets a new key; otherwise /api/forge
 * would hand back the failed job.
 *
 * Same end-to-end harness as tests/forge-batch-fairness.test.js: the real
 * handler, with only fetch, Redis, the account lookup and the text screen
 * replaced.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	});
});

const store = new Map();
vi.mock('../../api/_lib/redis.js', () => ({
	getRedis: () => ({
		async set(key, value, opts = {}) {
			if (opts.nx && store.has(key)) return null;
			store.set(key, typeof value === 'string' ? value : JSON.stringify(value));
			return 'OK';
		},
		async get(key) {
			return store.has(key) ? store.get(key) : null;
		},
		async del(key) {
			return store.delete(key) ? 1 : 0;
		},
	}),
}));

vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: {
		forgeBatchSubmit: vi.fn(async () => ({ success: true })),
		forgeBatchStatus: vi.fn(async () => ({ success: true })),
	},
	clientIp: () => '203.0.113.9',
}));

let currentUser = { id: 'acct-fair' };
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => currentUser,
}));

vi.mock('../../api/_lib/comp-access.js', () => ({
	resolveCompAccess: async () => ({ comped: true }),
	COMP_TIER: { rateMultiplier: 4 },
}));

const flagged = new Set();
vi.mock('../../api/_lib/content-safety.js', () => ({
	screenText: vi.fn(async (text) =>
		flagged.has(text)
			? { checked: true, flagged: true, categories: ['Violence'] }
			: { checked: true, flagged: false, categories: [] },
	),
}));

const { default: handler } = await import('../../api/forge-batch.js');

function req(method, url, body) {
	return {
		method,
		url,
		headers: { host: 'three.ws', 'x-forwarded-proto': 'https', 'content-type': 'application/json', cookie: '__Host-sid=s' },
		on(event, cb) {
			if (event === 'data' && body !== undefined) cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
}

function res() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(k, v) {
			this.headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[String(k).toLowerCase()];
		},
		end(b) {
			this.body = b ? JSON.parse(b) : null;
		},
	};
}

async function call(method, url, body) {
	const r = res();
	await handler(req(method, url, body), r);
	return r;
}

const reply = (status, data) => ({ ok: status >= 200 && status < 300, status, headers: new Map(), json: async () => data });

// A scripted /api/forge: submits answer from `onSubmit(body)`, job polls from
// the `jobs` map (job id -> status payload). Every call is recorded.
let submits;
let polls;
let jobs;
let onSubmit;
function installForge() {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url, init = {}) => {
			const u = String(url);
			if (init.method === 'POST' && u.endsWith('/api/forge')) {
				const body = JSON.parse(init.body);
				submits.push(body);
				return onSubmit(body, submits.length);
			}
			const jobId = decodeURIComponent(u.split('job=')[1] || '');
			polls.push(jobId);
			return reply(200, jobs.get(jobId) || { status: 'queued' });
		}),
	);
}

let now;
beforeEach(() => {
	store.clear();
	flagged.clear();
	currentUser = { id: 'acct-fair' };
	submits = [];
	polls = [];
	jobs = new Map();
	onSubmit = (body, n) => reply(200, { job_id: `job-${n}`, status: 'queued' });
	now = 1_800_000_000_000;
	vi.spyOn(Date, 'now').mockImplementation(() => now);
	installForge();
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const three = { items: [{ prompt: 'a red armchair' }, { prompt: 'a clay pot' }, { prompt: 'a brass lamp' }] };
const poll = (id) => call('GET', `/api/forge-batch?batch=${id}`);
const timeout = () => Object.assign(new Error('timed out'), { name: 'TimeoutError' });

// Re-record the key of every submit (installForge only keeps bodies).
let keys;
beforeEach(() => {
	keys = [];
	const inner = globalThis.fetch;
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url, init = {}) => {
			if (init.method === 'POST' && String(url).endsWith('/api/forge')) keys.push(init.headers?.['idempotency-key'] ?? null);
			return inner(url, init);
		}),
	);
});

describe('each batch item submits under its own Idempotency-Key', () => {
	it('every item gets a distinct key, and the key never shows in the public view', async () => {
		onSubmit = (body, n) => reply(200, { job_id: `job-${n}`, status: 'done', glb_url: `https://cdn.example/${n}.glb` });
		const start = await call('POST', '/api/forge-batch', three);
		await poll(start.body.batch_id);
		const end = await poll(start.body.batch_id);
		expect(keys).toHaveLength(3);
		expect(keys.every((k) => typeof k === 'string' && k.length >= 16)).toBe(true);
		expect(new Set(keys).size).toBe(3);
		expect(JSON.stringify(end.body)).not.toContain(keys[0]);
	});

	it('a resend after the submit timed out reuses the key, so /api/forge returns the job it already started', async () => {
		onSubmit = (body, n) => {
			if (n === 1) throw timeout();
			return reply(200, { job_id: 'job-first', status: 'queued' });
		};
		const start = await call('POST', '/api/forge-batch', three);
		expect(start.body.items[0]).toMatchObject({ status: 'failed', error: 'timeout', retryable: true });
		const retried = await call('POST', `/api/forge-batch?batch=${start.body.batch_id}&action=retry&item=0`);
		expect(retried.body.items[0]).toMatchObject({ status: 'queued', job_id: 'job-first' });
		expect(keys).toHaveLength(2);
		expect(keys[0]).toBeTruthy();
		expect(keys[1]).toBe(keys[0]);
	});

	it('a resend after a stated wait reuses the key', async () => {
		onSubmit = (body, n) =>
			n === 1
				? reply(429, { error: 'rate_limited', queued: true, message: 'queued behind others', retry_after: 30 })
				: reply(200, { job_id: `job-${n}`, status: 'queued' });
		const start = await call('POST', '/api/forge-batch', three);
		expect(start.body.items[0].status).toBe('waiting');
		now += 31_000;
		await poll(start.body.batch_id);
		expect(keys).toHaveLength(2);
		expect(keys[0]).toBeTruthy();
		expect(keys[1]).toBe(keys[0]);
	});

	it('a 409 idempotency_in_progress waits briefly and collects the first job, never counted as a refusal', async () => {
		onSubmit = (body, n) =>
			n <= 6
				? reply(409, { error: 'idempotency_in_progress', message: 'still running', retry_after: 2 })
				: reply(200, { job_id: 'job-first', status: 'queued' });
		const start = await call('POST', '/api/forge-batch', three);
		const id = start.body.batch_id;
		expect(start.body.items[0]).toMatchObject({ status: 'waiting', retry_at: new Date(now + 2_000).toISOString() });
		let last = start;
		for (let i = 0; i < 6; i++) {
			now += 2_100;
			last = await poll(id);
		}
		expect(last.body.items[0]).toMatchObject({ status: 'queued', job_id: 'job-first', ok: true });
		expect(keys[0]).toBeTruthy();
		expect(new Set(keys).size).toBe(1);
	});

	it('retrying an item whose job failed is a new attempt with a new key', async () => {
		const start = await call('POST', '/api/forge-batch', { items: [{ prompt: 'a red armchair' }] });
		const id = start.body.batch_id;
		jobs.set('job-1', { status: 'failed', error: 'reconstruction failed' });
		const failed = await poll(id);
		expect(failed.body.items[0]).toMatchObject({ status: 'failed', error: 'generation_failed' });
		const retried = await call('POST', `/api/forge-batch?batch=${id}&action=retry&item=0`);
		expect(retried.body.items[0]).toMatchObject({ status: 'queued', job_id: 'job-2' });
		expect(keys).toHaveLength(2);
		expect(keys[1]).not.toBe(keys[0]);
	});
});
