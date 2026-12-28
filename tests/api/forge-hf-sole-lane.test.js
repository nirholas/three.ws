/**
 * Requests that ended as all_lanes_failed before a job existed while the free
 * Hugging Face lane was healthy and in rotation (production, 2026-12-27: 211 of
 * 582 pre-job failures that day carried that cause).
 *
 * With the paid engine out of credit and the NVIDIA one cooling, the free lane is
 * the only engine left, so anything that made it say no refused the request:
 *   - every slot taken was reported in the same words as a failed lane;
 *   - one person's unreadable photo paused the lane for everybody else;
 *   - a quota reset time outlived the quota coming back.
 *
 * Both handlers run for real with the real Hugging Face and Replicate providers;
 * only the network is stubbed.
 */

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';

vi.mock('node:dns', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsModule(await orig()));
vi.mock('node:dns/promises', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsPromisesModule(await orig()));
vi.mock('../../api/_lib/auth.js', async (orig) => ({ ...(await orig()), getRequestUser: async () => ({ id: 'forge-test-user' }) }));

const createCreation = vi.fn(async () => 'creation-1');
vi.mock('../../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: (...a) => createCreation(...a),
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-1', glbUrl })),
	markFailed: vi.fn(async () => {}),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));
vi.mock('../../api/_lib/forge-image-validate.js', () => ({ validateForgeImage: vi.fn(async () => ({ ok: true })) }));
vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	const pass = vi.fn(async () => ({ success: true, reset: Date.now() + 1000 }));
	return {
		...actual,
		limits: { ...actual.limits, mcp3dGenerate: pass, mcp3dGenerateFree: pass, mcp3dGenerateFreeTiered: pass },
		clientIp: () => '203.0.113.21',
	};
});

const ENV = {
	APP_ORIGIN: 'https://three.ws',
	JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	HF_TOKEN: 'hf_test_token',
	FORGE_HF_SLOT_WAIT_MS: '1500',
	REPLICATE_API_TOKEN: 'r8_test_token',
};
const CLEARED = [
	'MODEL_TRELLIS2_URL', 'MODEL_TRELLIS_URL', 'GCP_HUNYUAN3D_URL', 'GCP_TRIPOSG_URL', 'GCP_RECONSTRUCTION_KEY', 'GCP_RECONSTRUCTION_URL',
	'MODEL_MODLY_URL', 'MODEL_PIXAL3D_URL', 'NVIDIA_API_KEY', 'HF_RECONSTRUCT_SPACES', 'HF_RECONSTRUCT_SPACE', 'FORGE_PREFER_FREE',
	'S3_ENDPOINT', 'S3_BUCKET',
];
const saved = {};
const ORIGINAL_FETCH = globalThis.fetch;
beforeAll(() => {
	for (const k of [...Object.keys(ENV), ...CLEARED]) saved[k] = process.env[k];
	Object.assign(process.env, ENV);
	for (const k of CLEARED) delete process.env[k];
});
afterAll(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
});

const { default: forgeHandler } = await import('../../api/forge.js');
const { default: gptForgeHandler } = await import('../../api/gpt-forge.js');
const { clearProviderCooldown, markProviderCooldown, providerCooldownUntil } = await import('../../api/_lib/provider-health.js');
const { acquireBlockingSlot, SCALE_LIMITS } = await import('../../api/_lib/forge-scale.js');

const PHOTO = 'https://cdn.example/mug.png';
const sse = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let spaces = 'up';
let calls = [];
const held = [];
beforeEach(async () => {
	spaces = 'up';
	calls = [];
	createCreation.mockClear();
	await Promise.all(held.splice(0).map((s) => s.release()));
	await Promise.all(
		['forge-lane:huggingface', 'forge-lane:trellis', 'forge-replicate-paid', 'forge-hf-quota'].map((k) => clearProviderCooldown(k)),
	);
	globalThis.fetch = vi.fn(async (input) => {
		const url = String(input?.url || input);
		calls.push(url);
		if (url.includes('api.replicate.com')) return reply({ detail: 'You have insufficient credit to run this model.' }, 402);
		if (!url.includes('.hf.space')) return reply({}, 404);
		if (spaces === 'down') return new Response('boom', { status: 503 });
		if (url.endsWith('/config')) {
			return reply({ version: '4.44.0', dependencies: [{ id: 0, api_name: 'other' }, { id: 7, api_name: 'shape_generation' }, { id: 8, api_name: 'generate' }, { id: 9, api_name: 'preprocess' }] });
		}
		if (url.endsWith('/queue/join')) return reply({ event_id: 'q-1' });
		if (url.includes('/queue/data')) return sse(`data: ${JSON.stringify({ msg: 'process_completed', success: false, output: { error: 'could not read the photo' } })}\n\n`);
		if (/\/call\/[a-z_]+$/.test(url)) return reply({ event_id: 'evt-1' });
		if (spaces === 'bad_photo') return sse('event: error\ndata: "could not read the photo"\n\n');
		return sse(`event: complete\ndata: ${JSON.stringify([{ url: 'https://files.example/model.glb' }])}\n\n`);
	});
});
afterAll(() => Promise.all(held.splice(0).map((s) => s.release())));

// Every Spaces slot taken, as when that many other people are generating.
async function fillTheLane() {
	for (;;) {
		const slot = await acquireBlockingSlot('hf', { max: SCALE_LIMITS.hfConcurrent, ttlMs: 60_000 });
		if (!slot.ok) return;
		held.push(slot);
	}
}

function post(url, handler, body, country = 'US') {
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
		url,
		headers: { 'content-type': 'application/json', 'x-forge-client': `c-${Math.random()}`, 'x-client-region': country },
		on(event, cb) {
			if (event === 'data') cb(Buffer.from(JSON.stringify(body)));
			if (event === 'end') cb();
		},
	};
	return Promise.resolve(handler(req, res)).then(() => res);
}
const to = (host) => calls.filter((u) => u.includes(host));

describe.each([
	['/api/forge', forgeHandler],
	['/api/gpt-forge', gptForgeHandler],
])('POST %s when the free engine is the only one left', (url, handler) => {
	const photo = (n = 0, extra = {}) => post(url, handler, { image_urls: [`${PHOTO}?${n}`], path: 'image', tier: 'standard', ...extra });

	it('waits for a slot instead of failing when every slot is taken', async () => {
		await fillTheLane();
		setTimeout(() => held.pop().release(), 300);
		const res = await photo(1);
		expect(res.statusCode).toBe(200);
		expect(res.body).toMatchObject({ backend: 'huggingface', status: 'done' });
	});

	it('says the engine is full, with a short wait, when no slot frees; never all_lanes_failed', async () => {
		await fillTheLane();
		const res = await photo(2);
		expect(res.statusCode).toBe(503);
		expect(res.body).toMatchObject({ error: 'provider_busy', reason: 'free_lane_full', retryable: true, retry_after: 20 });
		expect(res.headers['retry-after']).toBe('20');
		expect(res.body.lanes_tried).not.toContain('huggingface');
		expect(res.body.message).not.toMatch(/hugging|replicate|credit|quota/i);
		expect(to('.hf.space')).toEqual([]);
		// Full is not a failure: the lane must still be in rotation for the next person.
		expect(await providerCooldownUntil('forge-lane:huggingface')).toBeFalsy();
	});

	it('gives the same answer to someone who picked the free engine', async () => {
		await fillTheLane();
		const res = await photo(3, { backend: 'huggingface' });
		expect(res.statusCode).toBe(503);
		expect(res.body).toMatchObject({ error: 'provider_busy', reason: 'free_lane_full', retry_after: 20 });
	});

	it('one unreadable photo does not pause the engine for the next person', async () => {
		// As in production: the paid account already known to be out of credit.
		await markProviderCooldown('forge-replicate-paid', 1800, 'auth');
		spaces = 'bad_photo';
		expect((await photo(4)).statusCode).toBe(503);
		expect(await providerCooldownUntil('forge-lane:huggingface')).toBeFalsy();
		spaces = 'up';
		expect((await photo(5)).statusCode).toBe(200);
	});

	it('still pauses the engine when no Space answers at all', async () => {
		spaces = 'down';
		expect((await photo(6)).statusCode).toBe(503);
		expect(await providerCooldownUntil('forge-lane:huggingface')).toBeGreaterThan(Date.now());
	});

	it('a finished job clears a quota reset time that is no longer true', async () => {
		await markProviderCooldown('forge-hf-quota', 5 * 3600, 'quota');
		expect((await photo(7)).statusCode).toBe(200);
		expect(await providerCooldownUntil('forge-hf-quota')).toBeFalsy();
	});
});
