// A ChatGPT tool call has 60 s. A submit to /api/gpt-forge can take longer
// (a cold reference-image rung, a throttled one), so the ChatGPT client sends
// a submit ticket and stops waiting at its call deadline. These tests drive the
// real ChatGPT client (api/_mcp-studio/gpt-forge-client.js) against the real
// handler (api/gpt-forge.js), in process, with a reference-image step that is
// slower than the call budget, and pin the three promises the ticket makes:
//
//   1. the call returns inside its budget with a t1. handle instead of hanging;
//   2. once the slow submit lands, the next status call resolves the handle to
//      the real job;
//   3. a slow submit that ends refused resolves to an honest answer on the next
//      status call: a real place in the image waiting line keeps its position
//      and wait, and a hard failure says it failed, not "still accepting".

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';
import { EventEmitter } from 'node:events';

const state = vi.hoisted(() => ({ refImpl: null, inflight: new Set() }));

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async (req) => {
		const bearer = String(req?.headers?.authorization || '');
		return bearer.startsWith('Bearer ') ? { id: bearer.slice(7) } : null;
	},
}));

vi.mock('../../api/_lib/forge-lane-health.js', () => ({
	laneHealthSnapshot: vi.fn(async () => ({ byId: {}, statusMap: {} })),
	markLaneUnhealthy: vi.fn(async () => {}),
}));

// The free NIM lane is cooling, so a throttle reaches the line as in production.
vi.mock('../../api/_lib/provider-health.js', async (importActual) => ({
	...(await importActual()),
	// Not the paid account: the submit under test lands on it.
	providersInCooldown: vi.fn(async (keys) => new Map((keys || []).filter((k) => k !== 'forge-replicate-paid').map((k) => [k, { reason: 'test' }]))),
	markProviderCooldown: vi.fn(async () => {}),
}));

vi.mock('../../api/_lib/forge-reference-image.js', () => ({
	generateReferenceImage: (...args) => state.refImpl(...args),
}));

// When the reference module throws, api/forge.js makes one more attempt on the
// standing text-to-image ladder (seedReferenceImage). With the Replicate token
// set above that ladder would call api.replicate.com for real; here it is down
// too, so a broken reference step stays a hard failure.
vi.mock('../../api/_mcp3d/text-to-image.js', async (importOriginal) => ({
	...(await importOriginal()),
	textToImage: vi.fn(async () => {
		throw Object.assign(new Error('text-to-image ladder exhausted'), { code: 'provider_error' });
	}),
}));

vi.mock('../../api/_providers/replicate.js', () => ({
	createRegenProvider: () => ({
		submit: vi.fn(async () => ({ extJobId: 'repjob0123456789abcdef' })),
		status: vi.fn(async () => ({ status: 'running' })),
	}),
}));

vi.mock('../../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: vi.fn(async () => 'creation-1'),
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-1', glbUrl })),
	markFailed: vi.fn(async () => ({})),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));

vi.mock('../../api/_lib/forge-image-validate.js', () => ({
	validateForgeImage: vi.fn(async () => ({ ok: true })),
}));

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const ok = async () => ({ success: true, reset: Date.now() + 1000 });
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(ok),
			mcp3dGenerateFree: vi.fn(ok),
			mcp3dGenerateFreeTiered: vi.fn(ok),
			mcp3dGenerateGlobal: vi.fn(ok),
			mcp3dStatus: vi.fn(ok),
			mcp3dGenerateRefund: vi.fn(async () => {}),
			mcp3dGenerateFreeRefund: vi.fn(async () => {}),
			mcp3dGenerateGlobalRefund: vi.fn(async () => {}),
		},
		clientIp: () => '203.0.113.47',
	};
});

vi.mock('../../api/_mcp-studio/gpt-forge-client.js', async (importOriginal) => ({
	...(await importOriginal()),
	directPrompt: vi.fn(async () => null),
}));

const BASE = 'https://three.ws';

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: BASE,
		REPLICATE_API_TOKEN: 'test-token',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
		CRON_SECRET: 'test-cron-secret',
	});
	for (const k of ['NVIDIA_API_KEY', 'FORGE_REFERENCE_IMAGE', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN']) delete process.env[k];
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

const { default: handler } = await import('../../api/gpt-forge.js');
const { startForge } = await import('../../api/_mcp-studio/gpt-forge-client.js');
const { resetMemoryLine } = await import('../../api/_lib/forge-line.js');

// Serve the client's fetches with the real handler, in process. An aborted
// fetch rejects at once, as a real socket does, while the handler keeps
// running, as the server does after the caller hung up.
const realFetch = globalThis.fetch;
function routeFetchToHandler() {
	globalThis.fetch = vi.fn((url, init = {}) => {
		const u = new URL(String(url));
		if (!u.pathname.startsWith('/api/gpt-forge')) return Promise.reject(new Error(`ticket roundtrip test made a real network call: ${url}`));
		return new Promise((resolve, reject) => {
			const body = init.body ? Buffer.from(String(init.body)) : null;
			const req = {
				method: init.method || 'GET',
				url: `${u.pathname}${u.search}`,
				headers: { origin: BASE, ...Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v])) },
				on(event, cb) {
					if (event === 'data' && body) cb(body);
					if (event === 'end') cb();
				},
			};
			const res = Object.assign(new EventEmitter(), {
				statusCode: 200,
				headers: {},
				setHeader(k, v) {
					this.headers[String(k).toLowerCase()] = v;
				},
				getHeader(k) {
					return this.headers[String(k).toLowerCase()];
				},
				end(chunk) {
					this.emit('finish');
					resolve(new Response(chunk ?? '', { status: this.statusCode, headers: { 'content-type': 'application/json' } }));
				},
			});
			init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' })));
			const run = Promise.resolve(handler(req, res)).catch(reject);
			state.inflight.add(run);
			run.finally(() => state.inflight.delete(run));
		});
	});
}

afterAll(() => {
	globalThis.fetch = realFetch;
	vi.restoreAllMocks();
});

beforeEach(() => {
	resetMemoryLine();
	routeFetchToHandler();
});

// The reference step takes `ms` (a real wait on a timer, as a cold rung does),
// then paints or refuses.
const slowRung = (ms, outcome) => async () => {
	await new Promise((r) => setTimeout(r, ms));
	return outcome();
};

async function slowSubmit(account, ms, outcome) {
	state.refImpl = slowRung(ms, outcome);
	const started = Date.now();
	const deadline = started + 3_000;
	const job = await startForge(BASE, { prompt: `a carved oak ${account} figurine`, tier: 'standard', backend: 'trellis', auth: { authorization: `Bearer ${account}` } }, { deadline });
	return { job, elapsed: Date.now() - started, deadline };
}

const landed = () => Promise.all([...state.inflight]);

async function statusCall(handle) {
	const res = await globalThis.fetch(`${BASE}/api/gpt-forge?job=${encodeURIComponent(handle)}`, { headers: { accept: 'application/json' } });
	return { status: res.status, body: await res.json() };
}

describe('a ChatGPT submit slower than its call budget', () => {
	it('returns a ticket inside the budget, and the next status call resolves it to the real job', async () => {
		const { job, elapsed, deadline } = await slowSubmit('chatgpt-user-slow', 4_500, () => ({ imageUrl: 'https://cdn.test/oak.png', model: 'pollinations/flux' }));
		expect(job.status).toBe('submitting');
		expect(job.job_id).toMatch(/^t1\./);
		// The call came back at its deadline (plus scheduling slack), not when the submit did.
		expect(Date.now()).toBeLessThan(deadline + 750);
		expect(elapsed).toBeLessThan(4_500);

		// Before the submit lands, the handle says it is still being accepted.
		const early = await statusCall(job.job_id);
		expect(early.body).toMatchObject({ job_id: job.job_id, status: 'queued', stage: 'submit' });

		await landed();
		const next = await statusCall(job.job_id);
		expect(next.status).toBe(200);
		expect(next.body.status).not.toBe('failed');
		expect(next.body.stage).not.toBe('submit');
		expect(next.body.job_id).not.toBe(job.job_id);
	}, 20_000);

	it('resolves a slow submit that the saturated rung refused to its real place in line', async () => {
		const refusal = () => {
			throw Object.assign(new Error('pollinations returned 402: FREE_LIMIT 1 image every 45 seconds'), {
				code: 'rate_limited',
				providerStatus: 402,
				retryAfter: 45,
				queued: true,
			});
		};
		const { job } = await slowSubmit('chatgpt-user-throttled', 4_000, refusal);
		expect(job.job_id).toMatch(/^t1\./);
		await landed();
		const next = await statusCall(job.job_id);
		expect(next.body).toMatchObject({ job_id: job.job_id, status: 'failed', reason: 'busy', queued: true, position: 1 });
		expect(next.body.retry_after).toBeGreaterThanOrEqual(1);
		expect(next.body.error).toMatch(/number 1 in line/);
		expect(next.body.error).not.toMatch(/nothing is waiting in line/);
	}, 20_000);

	it('resolves a slow submit that failed outright to an honest failure, not a submit still in progress', async () => {
		const broken = () => {
			throw Object.assign(new Error('reference image provider returned an unreadable image'), { code: 'reference_failed' });
		};
		const { job } = await slowSubmit('chatgpt-user-broken', 4_000, broken);
		await landed();
		const next = await statusCall(job.job_id);
		expect(next.body).toMatchObject({ job_id: job.job_id, status: 'failed' });
		expect(next.body.reason).not.toBe('busy');
		expect(next.body.stage).toBeUndefined();
		expect(String(next.body.error)).toMatch(/start a new generation/i);
		expect(String(next.body.error)).not.toMatch(/https?:\/\/|stack|at \w+ \(/);
	}, 20_000);
});

describe('a repeated ChatGPT submit under one Idempotency-Key', () => {
	it('starts one generation: a duplicate mid-submit waits, a later one gets the first job back', async () => {
		let paints = 0;
		state.refImpl = async () => {
			paints += 1;
			await new Promise((r) => setTimeout(r, 800));
			return { imageUrl: 'https://cdn.test/oak.png', model: 'pollinations/flux' };
		};
		const init = {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: 'Bearer chatgpt-user-idem', 'idempotency-key': 'gpt-idem-key-0001' },
			body: JSON.stringify({ prompt: 'a carved oak idempotent figurine', tier: 'standard', backend: 'trellis' }),
		};
		const first = globalThis.fetch(`${BASE}/api/gpt-forge`, init);
		for (let i = 0; i < 200 && paints === 0; i++) await new Promise((r) => setTimeout(r, 10));
		expect(paints).toBe(1);

		const dup = await globalThis.fetch(`${BASE}/api/gpt-forge`, init);
		expect(dup.status).toBe(409);
		expect((await dup.json()).error).toBe('idempotency_in_progress');

		const firstRes = await first;
		const firstBody = await firstRes.json();
		expect({ status: firstRes.status, body: firstBody }).toMatchObject({ status: 200 });
		expect(firstBody.job_id).toBeTruthy();

		// The answer reaches the caller as the handler ends; its record is written
		// a moment after. A resend before that is told 409 and retries, so wait.
		await landed();
		const again = await globalThis.fetch(`${BASE}/api/gpt-forge`, init);
		expect(again.status).toBe(200);
		expect((await again.json()).job_id).toBe(firstBody.job_id);
		expect(paints).toBe(1);
	}, 20_000);
});
