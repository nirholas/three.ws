/**
 * The self-hosted reference-image engine (workers/model-image, MODEL_IMAGE_URL)
 * is the LAST rung of the concept-image ladder in api/_mcp3d/text-to-image.js.
 * It is taken only after the keyless rung failed or stated a wait, and only
 * while the ladder budget can still absorb the engine's start-up. With the
 * variable unset the code path does not exist for the request. These pin:
 *   - "the keyless rung says wait 45 s, our engine answers" (both ways the wait
 *     reaches the ladder: a fresh 402 with Retry-After, and a breaker already
 *     parked on that wait);
 *   - the rung order above the engine is the protected one, unchanged;
 *   - unset means no request to the engine and the same error as before;
 *   - a cold engine is skipped when the budget cannot hold its start-up;
 *   - the sampled shadow run never changes what the caller is served.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resetImageRungBreakers, imageLadderRungs } from '../api/_lib/image-rung-breaker.js';

process.env.NVIDIA_API_KEY = 'nim-key';
process.env.HF_TOKEN = 'hf-token';
delete process.env.GOOGLE_CLOUD_PROJECT;
delete process.env.REPLICATE_API_TOKEN;
delete process.env.LIVEPEER_FEDERATION_ENABLED;
delete process.env.TEXT_TO_IMAGE_BUDGET_MS;
delete process.env.MODEL_IMAGE_URL;
delete process.env.IMAGE_ENGINE_SHADOW_RATE;
delete process.env.IMAGE_ENGINE_COLD_START_MS;
// No Cloud Monitoring read: the warm signal comes from the platform's own marker.
delete process.env.GCP_WORKERS_PROJECT;
delete process.env.GCP_BILLING_PROJECT;
process.env.GCP_RECONSTRUCTION_KEY = 'worker-shared-key';

vi.mock('../api/_lib/provider-health.js', () => ({
	providersInCooldown: async () => new Map(),
	markProviderCooldown: async () => {},
	clearProviderCooldown: async () => {},
	providerCooldownUntil: async () => null,
}));
vi.mock('../api/_lib/forge-scale.js', () => ({ reserveProviderRateSlot: async () => ({ ok: true, waitMs: 0 }), SCALE_LIMITS: {} }));
vi.mock('../api/_providers/livepeer.js', () => ({ livepeerFederationEnabled: () => false, livepeerTextToImage: async () => { throw new Error('unused'); } }));
const persisted = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../api/_lib/image-persist.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		persistImageBytes: async () => { persisted.calls++; return `https://cdn.test/img-${persisted.calls}.png`; },
		persistImageBase64: async () => { persisted.calls++; return `https://cdn.test/img-${persisted.calls}.png`; },
	};
});
const probes = vi.hoisted(() => ({ rows: [] }));
vi.mock('../api/_lib/nvidia-lanes.js', () => ({ recordProbe: async (lane, row) => { probes.rows.push({ lane, ...row }); } }));

const { textToImage } = await import('../api/_mcp3d/text-to-image.js');
const { markImageEngineWarm, imageEngineShadowSettled } = await import('../api/_lib/image-engine.js');
const { cacheDel } = await import('../api/_lib/cache.js');

const ENGINE = 'https://model-image-test.a.run.app';
const ENGINE_IMAGE = 'https://storage.googleapis.com/three-ws-avatar-reconstructions/reference-images/selfhost/abc.png';
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const json = (status, body, headers = {}) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const bytes = (b, type) => new Response(b, { status: 200, headers: { 'content-type': type } });
const engineOk = (extra = {}) =>
	json(200, { image_url: ENGINE_IMAGE, model: 'sana-sprint-1.6b', seed: 7, width: 1024, height: 1024, gen_ms: 1840, cold: false, load_ms: null, vram_peak_mb: 11800, ...extra });

const lane = {};
let hits = [];
let engineCalls = [];
globalThis.fetch = vi.fn(async (url, init) => {
	const u = String(url);
	hits.push(u);
	if (u.includes('ai.api.nvidia.com')) return lane.nim(init);
	if (u.includes('router.huggingface.co/fal-ai')) return lane.fal(init);
	if (u.includes('router.huggingface.co/wavespeed')) return lane.wavespeed(init);
	if (u.includes('image.pollinations.ai')) return lane.pollinations(init);
	if (u.startsWith(ENGINE)) {
		engineCalls.push({ url: u, init, body: init?.body ? JSON.parse(init.body) : null });
		return lane.engine(init, u);
	}
	if (u === ENGINE_IMAGE) return lane.engineImage();
	throw new Error(`unexpected fetch ${u}`);
});

const KEYLESS_WAIT = () => json(402, { error: 'Queue full for IP' }, { 'retry-after': '45' });
const rungs = (err) => err.ladder.map((a) => a.rung);

beforeEach(async () => {
	await resetImageRungBreakers();
	await cacheDel('image-engine:warm');
	hits = [];
	engineCalls = [];
	probes.rows = [];
	persisted.calls = 0;
	delete process.env.MODEL_IMAGE_URL;
	process.env.IMAGE_ENGINE_SHADOW_RATE = '0';
	lane.nim = () => json(502, { error: 'gateway' });
	lane.fal = () => json(402, { error: 'Purchase pre-paid credits.' });
	lane.wavespeed = () => json(402, { error: 'Purchase pre-paid credits.' });
	lane.pollinations = KEYLESS_WAIT;
	lane.engine = () => engineOk();
	lane.engineImage = () => bytes(JPG, 'image/jpeg');
});

afterEach(() => {
	delete process.env.MODEL_IMAGE_URL;
	delete process.env.IMAGE_ENGINE_SHADOW_RATE;
	delete process.env.IMAGE_ENGINE_COLD_START_MS;
});

describe('MODEL_IMAGE_URL unset: the code path does not exist', () => {
	it('a keyless wait of 45 s surfaces exactly as before, and nothing calls the engine', async () => {
		const err = await textToImage('a fox', { budgetMs: 20_000 }).catch((e) => e);
		expect(err.code).toBe('rate_limited');
		expect(err.retryAfter).toBe(45);
		expect(rungs(err)).toEqual(['nim', 'hf:fal-ai', 'hf:wavespeed', 'pollinations']);
		expect(engineCalls).toHaveLength(0);
		expect(hits.some((u) => u.includes('model-image'))).toBe(false);
	});

	it('the health endpoint reports no engine rung', () => {
		expect(imageLadderRungs().map((r) => r.rung)).not.toContain('selfhost');
	});
});

describe('MODEL_IMAGE_URL set: the engine is the last rung', () => {
	beforeEach(() => {
		process.env.MODEL_IMAGE_URL = `${ENGINE}/`;
	});

	it('keyless rung says wait 45 s, our engine answers', async () => {
		await markImageEngineWarm();
		const out = await textToImage('a fox', { budgetMs: 20_000, aspectRatio: '16:9', seed: 7 });
		expect(out.model).toBe('selfhost/sana-sprint-1.6b');
		expect(out.imageUrl).toBe(ENGINE_IMAGE);
		expect(engineCalls).toHaveLength(1);
		const call = engineCalls[0];
		expect(call.url).toBe(`${ENGINE}/generate`);
		expect(call.init.method).toBe('POST');
		expect(call.init.headers.authorization).toBe('Bearer worker-shared-key');
		expect(call.body.aspect_ratio).toBe('16:9');
		expect(call.body.seed).toBe(7);
		expect(call.body.prompt).toMatch(/^a fox/);
		// The engine was reached only after the keyless rung stated its wait.
		const keylessAt = hits.findIndex((u) => u.includes('image.pollinations.ai'));
		const engineAt = hits.findIndex((u) => u.startsWith(ENGINE));
		expect(keylessAt).toBeGreaterThanOrEqual(0);
		expect(engineAt).toBeGreaterThan(keylessAt);
	});

	it('keyless rung already parked on its 45 s wait: our engine answers without calling it', async () => {
		await markImageEngineWarm();
		await textToImage('a fox', { budgetMs: 20_000 }); // parks the keyless rung on its stated wait
		hits = [];
		engineCalls = [];
		const out = await textToImage('a red kite', { budgetMs: 20_000 });
		expect(out.model).toBe('selfhost/sana-sprint-1.6b');
		expect(hits.some((u) => u.includes('image.pollinations.ai'))).toBe(false);
		expect(engineCalls).toHaveLength(1);
	});

	it('the rung order above the engine is the protected one, unchanged', async () => {
		await markImageEngineWarm();
		lane.pollinations = () => json(500, {});
		lane.engine = () => json(503, { detail: 'model loading' }, { 'retry-after': '30' });
		const err = await textToImage('a fox', { budgetMs: 20_000 }).catch((e) => e);
		expect(rungs(err)).toEqual(['nim', 'hf:fal-ai', 'hf:wavespeed', 'pollinations', 'selfhost']);
		const reported = imageLadderRungs().filter((r) => r.configured).map((r) => r.rung);
		expect(reported).toEqual(rungs(err));
	});

	it('the engine failing leaves the keyless wait as the answer the caller sees', async () => {
		await markImageEngineWarm();
		lane.engine = () => json(500, { detail: 'CUDA error' });
		const err = await textToImage('a fox', { budgetMs: 20_000 }).catch((e) => e);
		expect(err.code).toBe('rate_limited');
		expect(err.retryAfter).toBe(45);
		expect(err.ladder.at(-1)).toMatchObject({ rung: 'selfhost', outcome: 'failed', failureClass: 'server' });
	});

	it('a rung ahead of the keyless one serving means the engine is never called', async () => {
		lane.nim = () => json(200, { artifacts: [{ base64: Buffer.from(JPG).toString('base64'), finishReason: 'SUCCESS' }] });
		const out = await textToImage('a fox', { budgetMs: 20_000 });
		expect(out.model).not.toMatch(/^selfhost/);
		expect(engineCalls).toHaveLength(0);
	});

	it('a cold engine is skipped when the budget cannot hold its start-up', async () => {
		const err = await textToImage('a fox', { budgetMs: 20_000 }).catch((e) => e);
		expect(engineCalls).toHaveLength(0);
		expect(err.code).toBe('rate_limited');
		expect(err.retryAfter).toBe(45);
		expect(err.ladder.at(-1)).toMatchObject({ rung: 'selfhost', outcome: 'skipped', failureClass: 'cold_start_over_budget' });
	});

	it('a cold engine is tried when the budget holds its start-up', async () => {
		process.env.IMAGE_ENGINE_COLD_START_MS = '10000';
		const out = await textToImage('a fox', { budgetMs: 20_000 });
		expect(out.model).toBe('selfhost/sana-sprint-1.6b');
		expect(engineCalls).toHaveLength(1);
	});
});

describe('the sampled shadow run', () => {
	beforeEach(() => {
		process.env.MODEL_IMAGE_URL = ENGINE;
		process.env.IMAGE_ENGINE_SHADOW_RATE = '1';
		lane.nim = () => json(200, { artifacts: [{ base64: Buffer.from(JPG).toString('base64'), finishReason: 'SUCCESS' }] });
	});

	it('never changes what the caller is served, and records the engine run as a probe row', async () => {
		const out = await textToImage('a fox', { budgetMs: 20_000 });
		expect(out.model).not.toMatch(/^selfhost/);
		expect(out.imageUrl).toBe('https://cdn.test/img-1.png');
		await imageEngineShadowSettled();
		expect(engineCalls).toHaveLength(1);
		expect(engineCalls[0].body.shadow).toBe(true);
		expect(probes.rows).toHaveLength(1);
		expect(probes.rows[0]).toMatchObject({ lane: 'image_selfhost_shadow', status: 'ok', latency_ms: 1840, model: 'sana-sprint-1.6b' });
	});

	it('a shadow run that fails is recorded as down and the caller is still served', async () => {
		lane.engine = () => json(500, { detail: 'CUDA error' });
		const out = await textToImage('a fox', { budgetMs: 20_000 });
		expect(out.imageUrl).toBe('https://cdn.test/img-1.png');
		await imageEngineShadowSettled();
		expect(probes.rows[0]).toMatchObject({ lane: 'image_selfhost_shadow', status: 'down', http_status: 500 });
	});

	it('a blank frame from the engine is recorded as degraded', async () => {
		const sharp = (await import('sharp')).default;
		const blank = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toBuffer();
		lane.engineImage = () => bytes(blank, 'image/png');
		await textToImage('a fox', { budgetMs: 20_000 });
		await imageEngineShadowSettled();
		expect(probes.rows[0]).toMatchObject({ lane: 'image_selfhost_shadow', status: 'degraded' });
		expect(probes.rows[0].detail).toMatch(/blank/);
	});

	it('rate 0 runs no shadow', async () => {
		process.env.IMAGE_ENGINE_SHADOW_RATE = '0';
		await textToImage('a fox', { budgetMs: 20_000 });
		await imageEngineShadowSettled();
		expect(engineCalls).toHaveLength(0);
		expect(probes.rows).toHaveLength(0);
	});
});
