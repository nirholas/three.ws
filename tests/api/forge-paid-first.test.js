/**
 * Paid-first routing (FORGE_PAID_FIRST): the prepaid Replicate account serves the
 * image path first, and the free lanes take over by themselves once it is out of
 * credit, over a spend cap, or when the job is one of our own.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

// DNS boundary: the SSRF guard resolves every image address. Reserved test
// names answer NXDOMAIN here instead of asking the machine's resolver.
vi.mock('node:dns', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsModule(await orig()));
vi.mock('node:dns/promises', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsPromisesModule(await orig()));

// POST /api/forge needs an account (api/_lib/creator-account.js). These tests
// exercise what happens past that gate, so the caller is a signed-in account.
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'forge-test-user' }),
}));

// Network boundary: a text prompt runs the art director over the LLM chain, and
// the NVIDIA and Hugging Face keys this suite sets turn on those chain rungs
// (integrate.api.nvidia.com, router.huggingface.co) besides the keyless ones.
// The director is not under test and is fail-soft, so the chain refuses at once
// and the prompt goes on unchanged.
vi.mock('../../api/_lib/llm.js', async (orig) => ({
	...(await orig()),
	llmComplete: vi.fn(async () => {
		throw new Error('llm chain offline in this test');
	}),
}));

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		REPLICATE_API_TOKEN: 'test-token',
		NVIDIA_API_KEY: 'test-nvidia-key',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	});
	// No Hunyuan3D worker wired here — keep the reconstruct fallback to HF/Replicate
	// only, so the free-first ordering is the single variable under test.
	delete process.env.GCP_HUNYUAN3D_URL;
	delete process.env.GCP_RECONSTRUCTION_KEY;
	delete process.env.FORGE_PREFER_FREE; // default ON
});

// Free NVIDIA NIM text→3D lane is DOWN this whole suite (mirrors the prod failure
// that started this work: auth ok, invoke errors). Every text prompt therefore
// reaches the reconstruct step, which is what free-first governs.
const nvidiaTextTo3d = vi.fn(async () => {
	throw Object.assign(new Error('TRELLIS completed but returned no GLB artifact'), {
		code: 'provider_error',
		status: 502,
	});
});
vi.mock('../../api/_providers/nvidia.js', () => ({
	createNvidiaProvider: () => ({ textTo3d: nvidiaTextTo3d }),
}));

// FLUX text-to-image (the free reference view) succeeds — the variable under test
// is which RECONSTRUCT lane runs, not image synthesis.
vi.mock('../../api/_mcp3d/text-to-image.js', async (orig) => ({
	...(await orig()),
	textToImage: vi.fn(async () => ({ imageUrl: 'https://cdn.example/ref.png', model: 'flux' })),
}));

// Paid Replicate reconstruct. A single module-level spy lets a test assert it was
// NEVER called (free chosen first). By default it is out of credit, exactly like
// the broke prod account — so if a test DOES reach it, the leak path is exercised.
const replicateSubmit = vi.fn(async () => {
	throw Object.assign(
		new Error(
			'You have insufficient credit to run this model. Go to https://replicate.com/account/billing#billing to purchase credit.',
		),
		{ code: 'provider_error', status: 502, providerStatus: 402 },
	);
});
vi.mock('../../api/_providers/replicate.js', () => ({
	createRegenProvider: () => ({ submit: replicateSubmit }),
}));

// Free HuggingFace Spaces lane. createRegenProvider throws when HF_TOKEN is unset
// (mirrors the real provider's gating), so the lane is only available where a
// token is configured. submit() blocks and packs the GLB; status() echoes it.
const hfSubmit = vi.fn(async () => ({ extJobId: 'hf-packed-job' }));
const hfStatus = vi.fn(async () => ({ status: 'done', resultGlbUrl: 'https://cdn.example/hf.glb' }));
vi.mock('../../api/_providers/huggingface.js', () => ({
	createRegenProvider: () => {
		if (!process.env.HF_TOKEN) {
			throw Object.assign(new Error('HF_TOKEN env var is required'), {
				code: 'provider_unconfigured',
				status: 501,
			});
		}
		return { submit: hfSubmit, status: hfStatus };
	},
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

const globalCap = vi.fn(async () => ({ success: true, reset: Date.now() + 1000 }));
vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerateGlobal: globalCap,
			mcp3dGenerateGlobalRefund: vi.fn(async () => {}),
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateFree: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateFreeTiered: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
		clientIp: () => '203.0.113.11',
	};
});

const { default: handler } = await import('../../api/forge.js');
const { default: gptHandler } = await import('../../api/gpt-forge.js');
const { resolveBackendId, defaultBackendForHealthAware, buildCatalog } = await import('../../api/_lib/forge-tiers.js');
const { paidLaneDown } = await import('../../api/_lib/forge-capacity.js');
const { clearProviderCooldown } = await import('../../api/_lib/provider-health.js');
const { laneCooldownKey, resetLaneHealthCache } = await import('../../api/_lib/forge-lane-health.js');

function makeReq(body, headers = {}) {
	return {
		method: 'POST',
		url: '/api/forge',
		headers: { 'content-type': 'application/json', 'x-forge-client': 'tester', 'x-client-region': 'US', ...headers },
		on(event, cb) {
			if (event === 'data') cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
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

const outOfCredit = () => {
	throw Object.assign(new Error('You have insufficient credit to run this model.'), { code: 'provider_error', status: 502, providerStatus: 402 });
};
const photo = (extra = {}) => ({ image_urls: ['https://cdn.example/photo.png'], tier: 'standard', path: 'image', skip_validation: true, force_regenerate: true, ...extra });

async function post(h, body, headers) {
	const res = makeRes();
	await h(makeReq(body, headers), res);
	return res;
}

describe('paid-first routing', () => {
	beforeEach(async () => {
		process.env.FORGE_PAID_FIRST = 'true';
		process.env.HF_TOKEN = 'test-hf-token';
		process.env.CRON_SECRET = 'cron-secret-for-tests';
		for (const k of ['forge-replicate-paid', laneCooldownKey('trellis'), laneCooldownKey('huggingface'), 'forge-hf-quota']) await clearProviderCooldown(k);
		resetLaneHealthCache();
		replicateSubmit.mockReset().mockImplementation(async () => ({ extJobId: 'replicate-job-1' }));
		hfSubmit.mockClear();
		globalCap.mockReset().mockImplementation(async () => ({ success: true, reset: Date.now() + 1000 }));
	});
	afterEach(() => {
		delete process.env.FORGE_PAID_FIRST;
		delete process.env.HF_TOKEN;
		delete process.env.CRON_SECRET;
	});

	it('leads with the paid engine at every tier, and only when switched on', () => {
		for (const tier of ['draft', 'standard', 'high']) {
			expect(resolveBackendId({ path: 'image', tier })).toBe('trellis');
			expect(resolveBackendId({ path: 'image', tier, freeOnly: true })).not.toBe('trellis');
			expect(resolveBackendId({ path: 'image', tier, backend: 'huggingface' })).toBe('huggingface');
		}
		expect(resolveBackendId({ path: 'sketch', tier: 'draft' })).toBe('triposg');
		expect(defaultBackendForHealthAware('image', 'standard', true, { trellis: 'down' }, null, 'US')).toBe('huggingface');
		expect(buildCatalog().default_backend_for_tier.standard.image).toBe('trellis');
		expect(buildCatalog({ freeOnly: true }).default_backend_for_tier.standard.image).not.toBe('trellis');
		delete process.env.FORGE_PAID_FIRST;
		expect(resolveBackendId({ path: 'image', tier: 'standard' })).not.toBe('trellis');
	});

	for (const [name, h] of [['forge', handler], ['gpt-forge', gptHandler]]) {
		it(`${name}: a photo and a text prompt both run on the paid engine first`, async () => {
			const byPhoto = await post(h, photo());
			expect(byPhoto.statusCode).toBe(200);
			expect(byPhoto.body.backend).toBe('trellis');
			const byText = await post(h, { prompt: `a red ceramic mug ${name}`, tier: 'draft', path: 'image' });
			expect(byText.body.backend).toBe('trellis');
			expect(replicateSubmit).toHaveBeenCalledTimes(2);
			expect(hfSubmit).not.toHaveBeenCalled();
		});

		it(`${name}: the refusal for credit is served free, and the next request skips the paid engine`, async () => {
			replicateSubmit.mockImplementation(outOfCredit);
			const first = await post(h, photo());
			expect(first.statusCode).toBe(200);
			expect(first.body.backend).toBe('huggingface');
			expect(await paidLaneDown()).toBe(true);
			// Named by the page's preselected engine, and unnamed: both start free.
			expect((await post(h, photo({ backend: 'trellis' }))).body.backend).toBe('huggingface');
			expect((await post(h, photo())).body.backend).toBe('huggingface');
			expect(replicateSubmit).toHaveBeenCalledTimes(1);
		});

		it(`${name}: over the dollar budget one request goes free, and the paid engine stays open for others`, async () => {
			// What replicate.js throws when spend-guard.js refuses the call (a 429).
			replicateSubmit.mockImplementationOnce(async () => {
				throw Object.assign(new Error('3D generation is briefly busy upstream'), {
					code: 'rate_limited',
					status: 429,
					providerStatus: 429,
					providerDetail: 'platform spending limit reached (person); use a free engine',
				});
			});
			const refused = await post(h, photo());
			expect(refused.statusCode).toBe(200);
			expect(refused.body.backend).toBe('huggingface');
			expect(await paidLaneDown()).toBe(false);
			expect((await post(h, photo())).body.backend).toBe('trellis');
		});

		it(`${name}: over the platform cap the request moves to a free engine`, async () => {
			globalCap.mockImplementation(async () => ({ success: false, reset: Date.now() + 1000 }));
			const res = await post(h, photo());
			expect(res.statusCode).toBe(200);
			expect(res.body.backend).toBe('huggingface');
			expect(replicateSubmit).not.toHaveBeenCalled();
		});

		it(`${name}: our own seed jobs never spend the balance, even when the free engine fails`, async () => {
			const seed = { 'x-forge-seed': 'cron-secret-for-tests' };
			expect((await post(h, photo(), seed)).body.backend).toBe('huggingface');
			hfSubmit.mockImplementationOnce(async () => {
				throw Object.assign(new Error('space down'), { code: 'provider_unreachable', status: 502 });
			});
			const failed = await post(h, photo(), seed);
			expect(failed.statusCode).toBeGreaterThanOrEqual(400);
			expect(replicateSubmit).not.toHaveBeenCalled();
			expect(await paidLaneDown()).toBe(false);
		});
	}
});
