// The waiting line in front of the image step, on the ChatGPT surface
// (api/gpt-forge.js).
//
// Ported 2026-12-07 from 7504f25f79, which fixed api/forge.js only. The clone
// still ran the whole reference ladder for every text request, so when the only
// image rung was serving one image per 45 seconds each ChatGPT call raced the
// browser's callers, was refused, spent another unit of the person's allowance,
// and the assistant was told "queued behind a few others" although no queue
// existed. The clone now shares the one line /api/forge keeps (the rung is one
// provider, whichever surface asks), keyed to the person's account, so a ChatGPT
// call and a browser call take places in one arrival order.

import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { EventEmitter } from 'node:events';

const state = vi.hoisted(() => ({ refImpl: null, refCalls: 0, limiterCalls: 0, refunds: 0 }));

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async (req) => {
		const id = req?.headers?.['x-test-user'];
		return id ? { id } : null;
	},
}));

// Network boundary: a text prompt runs the art director over the keyless LLM
// chain, which would call real hosts. The director is not under test and is
// fail-soft, so the chain refuses at once and the prompt goes on unchanged.
vi.mock('../../api/_lib/llm.js', async (orig) => ({
	...(await orig()),
	llmComplete: vi.fn(async () => {
		throw new Error('llm chain offline in this test');
	}),
}));

vi.mock('../../api/_lib/forge-lane-health.js', () => ({
	laneHealthSnapshot: vi.fn(async () => ({ byId: {}, statusMap: {} })),
	markLaneUnhealthy: vi.fn(async () => {}),
}));

// The free NIM lane is cooling, so the catch block's NIM rescue stays out of the
// way and the throttle reaches the line, as it did in production.
vi.mock('../../api/_lib/provider-health.js', async (importActual) => ({
	...(await importActual()),
	// Not the paid account: the head of the line is served by it.
	providersInCooldown: vi.fn(async (keys) => new Map((keys || []).filter((k) => k !== 'forge-replicate-paid').map((k) => [k, { reason: 'test' }]))),
	markProviderCooldown: vi.fn(async () => {}),
}));

vi.mock('../../api/_lib/forge-reference-image.js', () => ({
	generateReferenceImage: async (...args) => {
		state.refCalls++;
		return state.refImpl(...args);
	},
}));

vi.mock('../../api/_providers/replicate.js', () => ({
	createRegenProvider: () => ({ submit: vi.fn(async () => ({ extJobId: 'rep-job-1' })) }),
}));

vi.mock('../../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: vi.fn(async () => 'creation-1'),
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-1', glbUrl })),
	markFailed: vi.fn(async () => {}),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));

vi.mock('../../api/_lib/forge-image-validate.js', () => ({
	validateForgeImage: vi.fn(async () => ({ ok: true })),
}));

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const ok = async () => ({ success: true, reset: Date.now() + 1000 });
	const charge = async () => {
		state.limiterCalls++;
		return ok();
	};
	const refund = async () => {
		state.refunds++;
	};
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(charge),
			mcp3dGenerateFree: vi.fn(charge),
			mcp3dGenerateFreeTiered: vi.fn(charge),
			mcp3dGenerateGlobal: vi.fn(ok),
			mcp3dStatus: vi.fn(ok),
			mcp3dGenerateRefund: vi.fn(refund),
			mcp3dGenerateFreeRefund: vi.fn(refund),
			mcp3dGenerateGlobalRefund: vi.fn(async () => {}),
		},
		clientIp: () => '203.0.113.41',
	};
});

const refusal = () =>
	Object.assign(new Error('pollinations returned 402: FREE_LIMIT Free limit reached: 1 image every 45 seconds per IP'), {
		code: 'rate_limited',
		providerStatus: 402,
		retryAfter: 45,
		queued: true,
	});

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		REPLICATE_API_TOKEN: 'test-token',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
		CRON_SECRET: 'test-cron-secret',
	});
	delete process.env.NVIDIA_API_KEY;
	delete process.env.FORGE_REFERENCE_IMAGE;
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterAll(() => vi.restoreAllMocks());

const { default: handler } = await import('../../api/gpt-forge.js');

// The headers api/_mcp-studio/gpt-forge-client.js sends for a signed-in ChatGPT
// user: the platform seed, the on-behalf marker, and the account it acts for.
const chatgpt = (account) => ({
	'x-forge-seed': 'test-cron-secret',
	'x-forge-on-behalf': '1',
	'x-forge-on-behalf-user': account,
});

function makeReq({ method = 'POST', url = '/api/gpt-forge', user, body, headers = {} }) {
	return {
		method,
		url,
		headers: {
			'content-type': 'application/json',
			origin: 'http://localhost:3000',
			'x-forge-client': `gpt-${user || 'none'}`,
			...(user ? { 'x-test-user': user } : {}),
			...headers,
		},
		on(event, cb) {
			if (event === 'data' && body) cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
}

function makeRes() {
	return Object.assign(new EventEmitter(), {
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
			this.emit('finish');
		},
	});
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const netCharged = () => state.limiterCalls - state.refunds;
const prompt = (i) => ({ prompt: `a carved wooden fox number ${i}`, tier: 'standard', path: 'image', backend: 'trellis' });

async function submit(user, i, extra = {}) {
	const res = makeRes();
	await handler(makeReq({ user, body: prompt(i), ...extra }), res);
	await settle();
	return res;
}

async function checkIn(user, extra = {}) {
	const res = makeRes();
	await handler(makeReq({ method: 'GET', url: '/api/gpt-forge?line=1', user, ...extra }), res);
	return res;
}

describe('POST /api/gpt-forge with a saturated image rung', () => {
	let T0 = 0;
	const at = (ms) => vi.spyOn(Date, 'now').mockReturnValue(T0 + ms);

	it('answers the throttled first caller with a real place on its own line url, not a limit', async () => {
		state.refImpl = async () => {
			throw refusal();
		};
		const before = netCharged();
		const res = await submit('g0', 0);
		T0 = Date.now();
		expect(res.statusCode).toBe(429);
		expect(res.body).toMatchObject({ error: 'forge_queued', queued: true, position: 1, eta_seconds: 45 });
		expect(res.body.line_url).toBe('/api/gpt-forge?line=1');
		expect(res.body.message).not.toMatch(/limit/i);
		expect(state.refCalls).toBe(1);
		// The attempt the rung refused is handed back: being placed in line costs nothing.
		expect(netCharged()).toBe(before);
	});

	it('queues the next callers in order without asking the rung or charging them', async () => {
		const before = state.limiterCalls;
		const a = await submit('g1', 1);
		const b = await submit('g2', 2);
		expect([a.statusCode, b.statusCode]).toEqual([429, 429]);
		expect([a.body.position, b.body.position]).toEqual([2, 3]);
		expect(Number(b.headers['retry-after'])).toBeGreaterThanOrEqual(1);
		expect(state.refCalls).toBe(1);
		expect(state.limiterCalls).toBe(before);
	});

	it('gives a ChatGPT call its own place by the account it acts for, not one shared platform place', async () => {
		const a = await submit(null, 3, { headers: chatgpt('chatgpt-user-a') });
		const b = await submit(null, 4, { headers: chatgpt('chatgpt-user-b') });
		expect([a.statusCode, b.statusCode]).toEqual([429, 429]);
		expect([a.body.error, b.body.error]).toEqual(['forge_queued', 'forge_queued']);
		expect([a.body.position, b.body.position]).toEqual([4, 5]);
		expect(state.refCalls).toBe(1);
	});

	it('keeps one place per person however often the assistant retries', async () => {
		const a = await submit(null, 103, { headers: chatgpt('chatgpt-user-a') });
		const b = await submit(null, 203, { headers: chatgpt('chatgpt-user-a') });
		expect([a.body.position, b.body.position]).toEqual([4, 4]);
	});

	it('tells a caller checking in where they are', async () => {
		const res = await checkIn(null, { headers: chatgpt('chatgpt-user-b') });
		expect(res.statusCode).toBe(200);
		expect(res.body).toMatchObject({ in_line: true, your_turn: false, position: 5 });
		expect(res.body.check_again_seconds).toBeGreaterThanOrEqual(1);
	});

	it('makes a background platform job with nobody behind it yield while people wait', async () => {
		const calls = state.refCalls;
		const res = await submit(null, 99, { headers: { 'x-forge-seed': 'test-cron-secret' } });
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('forge_yielding');
		expect(state.refCalls).toBe(calls);
	});

	it('moves everyone up when the head is served after the stated wait', async () => {
		const everyone = async () => {
			for (const u of ['g0', 'g1', 'g2']) await checkIn(u);
			for (const a of ['chatgpt-user-a', 'chatgpt-user-b']) await checkIn(null, { headers: chatgpt(a) });
		};
		at(30_000);
		await everyone();
		at(46_000);
		await everyone();
		state.refImpl = async () => ({ imageUrl: 'https://cdn.test/fox.png', model: 'pollinations/flux' });
		const res = await submit('g0', 0);
		expect(res.statusCode).toBe(200);
		expect(state.refCalls).toBe(2);
		const next = await checkIn('g1');
		expect(next.body).toMatchObject({ in_line: true, position: 1, your_turn: false });
		expect((await checkIn('g0')).body.in_line).toBe(false);
	});

	it('lets a caller leave the line', async () => {
		const res = makeRes();
		await handler(makeReq({ method: 'DELETE', url: '/api/gpt-forge?line=1', headers: chatgpt('chatgpt-user-b') }), res);
		expect(res.statusCode).toBe(200);
		expect(res.body.in_line).toBe(false);
		expect((await checkIn(null, { headers: chatgpt('chatgpt-user-b') })).body.in_line).toBe(false);
	});
});
