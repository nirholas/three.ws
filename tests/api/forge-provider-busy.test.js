/**
 * The free engine cannot serve: where the request goes next.
 *
 * In the 24 h before 2026-12-28, 150 of the 628 requests that ended without a job
 * ended as submit/provider_busy. All of them named the free engine (the page and
 * the assistants preselect it), its daily GPU time was used up, and the handler
 * answered "busy" without asking any other engine. A request now goes on to the
 * next healthy one, says so in the answer, and is told "busy" only when nothing
 * else can take it. The paid engine is reached inside its own caps.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

vi.mock('node:dns', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsModule(await orig()));
vi.mock('node:dns/promises', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsPromisesModule(await orig()));
vi.mock('../../api/_lib/auth.js', async (orig) => ({ ...(await orig()), getRequestUser: async () => ({ id: 'forge-test-user' }) }));
vi.mock('../../api/_lib/llm.js', async (orig) => ({
	...(await orig()),
	llmComplete: vi.fn(async () => {
		throw new Error('llm chain offline in this test');
	}),
}));

const LANE_ENV = ['HF_TOKEN', 'REPLICATE_API_TOKEN', 'NVIDIA_API_KEY', 'GCP_HUNYUAN3D_URL', 'GCP_RECONSTRUCTION_KEY', 'MODEL_TRELLIS_URL', 'MODEL_TRELLIS2_URL', 'FORGE_PAID_FIRST', 'FORGE_PREFER_FREE'];
beforeAll(() => {
	Object.assign(process.env, { APP_ORIGIN: 'https://three.ws', JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long', CRON_SECRET: 'cron-secret-for-tests' });
});

vi.mock('../../api/_mcp3d/text-to-image.js', async (orig) => ({
	...(await orig()),
	textToImage: vi.fn(async () => ({ imageUrl: 'https://cdn.example/ref.png', model: 'flux' })),
}));

const nvidiaTextTo3d = vi.fn();
vi.mock('../../api/_providers/nvidia.js', () => ({ createNvidiaProvider: () => ({ textTo3d: nvidiaTextTo3d }) }));
const replicateSubmit = vi.fn();
vi.mock('../../api/_providers/replicate.js', () => ({ createRegenProvider: () => ({ submit: replicateSubmit }) }));
const gcpSubmit = vi.fn();
vi.mock('../../api/_providers/gcp.js', async (orig) => ({ ...(await orig()), createRegenProvider: () => ({ submit: gcpSubmit }) }));
const hfSubmit = vi.fn();
vi.mock('../../api/_providers/huggingface.js', () => ({ createRegenProvider: () => ({ submit: hfSubmit, status: async () => ({ status: 'done', resultGlbUrl: 'https://cdn.example/hf.glb' }) }) }));

vi.mock('../../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: vi.fn(async () => 'creation-1'),
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-1', glbUrl })),
	markFailed: vi.fn(async () => {}),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));
vi.mock('../../api/_lib/forge-image-validate.js', () => ({ validateForgeImage: vi.fn(async () => ({ ok: true })) }));

const globalCap = vi.fn();
vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const pass = async () => ({ success: true, reset: Date.now() + 1000 });
	return {
		...actual,
		limits: { ...actual.limits, mcp3dGenerateGlobal: globalCap, mcp3dGenerateGlobalRefund: async () => {}, mcp3dGenerate: pass, mcp3dGenerateFree: pass, mcp3dGenerateFreeTiered: pass },
		clientIp: () => '203.0.113.31',
	};
});

const { classifyThrottle } = await import('../../src/forge-throttle.js');
const { startForge } = await import('../../api/_mcp-studio/gpt-forge-client.js');
const { default: forgeHandler } = await import('../../api/forge.js');
const { default: gptForgeHandler } = await import('../../api/gpt-forge.js');
const { notePaidLaneFailure, noteFreeQuotaReset } = await import('../../api/_lib/forge-capacity.js');
const { clearProviderCooldown } = await import('../../api/_lib/provider-health.js');
const { laneCooldownKey, resetLaneHealthCache } = await import('../../api/_lib/forge-lane-health.js');

const refuse = (props) => async () => {
	throw Object.assign(new Error(props.message || 'refused'), props);
};
const usedUp = refuse({ message: 'all 2 huggingface Space(s) failed: GPU quota exhausted', code: 'provider_unreachable', status: 502, quotaExhausted: true, retryAfter: 11_000 });

async function post(handler, body, headers = {}) {
	const res = {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
		getHeader(name) { return this.headers[String(name).toLowerCase()]; },
		end(b) { this.body = b ? JSON.parse(b) : null; },
	};
	const req = {
		method: 'POST',
		url: '/api/forge',
		headers: { 'content-type': 'application/json', 'x-forge-client': `c-${Math.random()}`, 'x-client-region': 'US', ...headers },
		on(event, cb) {
			if (event === 'data') cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
	await handler(req, res);
	return res;
}

const photoPick = { image_urls: ['https://cdn.example/photo.png'], backend: 'huggingface', tier: 'standard', path: 'image', skip_validation: true, force_regenerate: true };
const textPick = { prompt: 'a red ceramic mug', backend: 'huggingface', tier: 'standard', path: 'image', force_regenerate: true };

describe.each([
	['forge', forgeHandler],
	['gpt-forge', gptForgeHandler],
])('%s: the free engine was picked by name and its GPU time is used up', (_name, handler) => {
	const saved = {};
	beforeEach(async () => {
		for (const k of LANE_ENV) {
			saved[k] = process.env[k];
			delete process.env[k];
		}
		// What production has: the free Spaces and the paid account, no worker of our own.
		process.env.HF_TOKEN = 'hf_test';
		process.env.REPLICATE_API_TOKEN = 'r8_test';
		for (const k of ['forge-replicate-paid', 'forge-hf-quota', 'forge-nim-trellis', ...['trellis', 'huggingface', 'hunyuan3d', 'trellis_selfhost'].map(laneCooldownKey)]) await clearProviderCooldown(k);
		resetLaneHealthCache();
		hfSubmit.mockReset().mockImplementation(usedUp);
		replicateSubmit.mockReset().mockImplementation(async () => ({ extJobId: 'replicate-job-1' }));
		gcpSubmit.mockReset().mockImplementation(async () => ({ extJobId: 'worker-job-1' }));
		nvidiaTextTo3d.mockReset().mockImplementation(refuse({ message: 'gateway timeout', code: 'provider_unreachable', status: 502, providerStatus: 504 }));
		globalCap.mockReset().mockImplementation(async () => ({ success: true, reset: Date.now() + 1000 }));
		vi.spyOn(console, 'warn').mockImplementation(() => {});
	});
	afterEach(() => {
		vi.restoreAllMocks();
		for (const k of LANE_ENV) {
			if (saved[k] === undefined) delete process.env[k];
			else process.env[k] = saved[k];
		}
	});

	it.each([['a photo', photoPick], ['a text prompt', textPick]])('%s goes on to the paid engine, and the answer says the engine changed', async (_what, body) => {
		const res = await post(handler, body);
		expect(res.statusCode).toBe(200);
		expect(res.body.job_id).toBeTruthy();
		expect(res.body.backend).toBe('trellis');
		expect(res.body.failover_from).toBe('huggingface');
		expect(res.body.failover_note).toMatch(/another engine made it/);
		expect(replicateSubmit).toHaveBeenCalledTimes(1);
		// Counted like any other paid request.
		expect(globalCap).toHaveBeenCalledTimes(1);
	});

	it('the next request, with the free engine paused, goes straight on too', async () => {
		await post(handler, photoPick);
		const second = await post(handler, photoPick);
		expect(second.body.backend).toBe('trellis');
		expect(hfSubmit).toHaveBeenCalledTimes(1);
	});

	it('says nothing about a change when the free engine served', async () => {
		hfSubmit.mockImplementation(async () => ({ extJobId: 'hf-packed-job' }));
		const res = await post(handler, photoPick);
		expect(res.statusCode).toBe(200);
		expect(res.body.backend).toBe('huggingface');
		expect(res.body.failover_from).toBeUndefined();
		expect(replicateSubmit).not.toHaveBeenCalled();
	});

	it('over the platform cap the paid engine is not used, and the wait is stated', async () => {
		globalCap.mockImplementation(async () => ({ success: false, reset: Date.now() + 1000 }));
		const res = await post(handler, photoPick);
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('provider_busy');
		expect(res.body.retry_after).toBeGreaterThan(0);
		expect(replicateSubmit).not.toHaveBeenCalled();
	});

	it('with the paid account dry, our own worker takes it', async () => {
		await notePaidLaneFailure({ providerStatus: 402 });
		process.env.MODEL_TRELLIS_URL = 'https://trellis.example.run.app';
		process.env.GCP_RECONSTRUCTION_KEY = 'k';
		const res = await post(handler, photoPick);
		expect(res.statusCode).toBe(200);
		expect(res.body.backend).toBe('trellis_selfhost');
		expect(res.body.failover_from).toBe('huggingface');
		expect(replicateSubmit).not.toHaveBeenCalled();
		expect(globalCap).not.toHaveBeenCalled();
	});

	it('says "busy" only when nothing else can take it, and never offers the dry account', async () => {
		await notePaidLaneFailure({ providerStatus: 402 });
		const res = await post(handler, photoPick);
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('provider_busy');
		expect(res.body.retry_backends || []).not.toContain('trellis');
		expect(replicateSubmit).not.toHaveBeenCalled();
	});

	describe('a spending limit refused the paid engine', () => {
		const MONEY = /replicate|dollar|credit|billing|payment|spend|\$/i;
		const limited = refuse({ message: 'Generation is at capacity for now.', code: 'spend_limited', status: 429, providerStatus: 429, provider: 'replicate', bucket: 'person', retryAfter: 7200, resetAt: new Date(Date.now() + 7_200_000).toISOString() });
		const paidPick = { ...photoPick, backend: 'trellis' };
		beforeEach(() => {
			replicateSubmit.mockImplementation(limited);
		});

		it('with no other engine: 429, the real wait, when it resets, and no word of money', async () => {
			delete process.env.HF_TOKEN;
			const res = await post(handler, paidPick);
			expect(res.statusCode).toBe(429);
			expect(res.body).toMatchObject({ error: 'rate_limited', reason: 'spend_limited' });
			expect(res.body.retry_after).toBeGreaterThan(7000);
			expect(Number(res.headers['retry-after'])).toBe(res.body.retry_after);
			expect(Date.parse(res.body.reset_at)).toBeGreaterThan(Date.now() + 7_000_000);
			// The assistant's client reads `message`; the page must not call this the person's own limit.
			expect(res.body.message).toBe(res.body.error_description);
			const page = classifyThrottle({ status: 429, body: res.body, headers: res.headers });
			expect(page).toMatchObject({ kind: 'provider_busy', autoRetry: false });
			vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(res.body), { status: 429 })));
			const relayed = await startForge('https://three.ws', { prompt: 'a mug' }).catch((e) => e);
			vi.unstubAllGlobals();
			expect(relayed).toMatchObject({ code: 'busy', reason: 'spend_limited', serverMessage: res.body.message, resetAt: res.body.reset_at });
			const said = res.body.message;
			expect(said).toMatch(/at capacity for now.*2 hours/);
			expect(said).not.toMatch(MONEY);
		});

		it('a region the free engine may not serve gets the same honest answer', async () => {
			const res = await post(handler, paidPick, { 'x-client-region': 'DE' });
			expect(res.statusCode).toBe(429);
			expect(res.body.reason).toBe('spend_limited');
			expect(hfSubmit).not.toHaveBeenCalled();
		});

		it('still falls through to a free engine that can take it', async () => {
			hfSubmit.mockImplementation(async () => ({ extJobId: 'hf-packed-job' }));
			const res = await post(handler, paidPick);
			expect(res.statusCode).toBe(200);
			expect(res.body.backend).toBe('huggingface');
		});

		it('when the free engine is out for longer than the limit, the sooner time is stated', async () => {
			// The real provider records this when its quota runs out.
			await noteFreeQuotaReset(11_000);
			const res = await post(handler, paidPick);
			expect(res.statusCode).toBe(429);
			expect(res.body.reason).toBe('spend_limited');
			expect(res.body.retry_after).toBeLessThanOrEqual(7200);
		});

		it('the next person still gets the paid engine', async () => {
			delete process.env.HF_TOKEN;
			await post(handler, paidPick);
			replicateSubmit.mockImplementation(async () => ({ extJobId: 'replicate-job-2' }));
			const next = await post(handler, paidPick);
			expect(next.statusCode).toBe(200);
			expect(next.body.backend).toBe('trellis');
		});

		it('refused at the last rung, it does not pause the engine either', async () => {
			process.env.HF_TOKEN = 'hf_test';
			await post(handler, photoPick);
			replicateSubmit.mockImplementation(async () => ({ extJobId: 'replicate-job-3' }));
			expect((await post(handler, photoPick)).body.backend).toBe('trellis');
		});
	});

	it('our own background jobs never reach the paid engine this way', async () => {
		const res = await post(handler, photoPick, { 'x-forge-seed': 'cron-secret-for-tests' });
		expect(res.statusCode).toBeGreaterThanOrEqual(400);
		expect(replicateSubmit).not.toHaveBeenCalled();
	});
});
