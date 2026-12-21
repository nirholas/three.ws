/**
 * What a generation answers when the free engine is out and the paid one has no
 * credit, and what a sketch does with no sketch worker (production, 2026-12-21).
 *
 * Seven receipts from that morning, one cause each:
 *   - the free Spaces refused, then every request still spent up to 30 s asking
 *     the paid account, which had been out of credit for days;
 *   - the answer was "try again in 10s" or "in 30s" while the free engine was
 *     paused for far longer, so every retry failed the same way;
 *   - a sketch ended in under two seconds on a 501, because the fallback to the
 *     image engines only ran when a configured sketch worker was down.
 *
 * Both handlers run for real with the real Hugging Face, Replicate and gcp
 * providers; only the network is stubbed, so what is asserted is what goes out.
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
const { clearProviderCooldown } = await import('../../api/_lib/provider-health.js');

const PHOTO = 'https://cdn.example/mug.png';
const QUOTA = 'You have exceeded your Pro ZeroGPU quota (60s requested vs. 4s left). Try again in 3:12:00.';
const sse = (text) => new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let spaces = 'quota';
let calls = [];
beforeEach(async () => {
	spaces = 'quota';
	calls = [];
	createCreation.mockClear();
	await Promise.all(['forge-lane:huggingface', 'forge-lane:trellis', 'forge-replicate-paid', 'forge-hf-quota'].map((k) => clearProviderCooldown(k)));
	globalThis.fetch = vi.fn(async (input) => {
		const url = String(input?.url || input);
		calls.push(url);
		if (url.includes('api.replicate.com')) return reply({ detail: 'You have insufficient credit to run this model.' }, 402);
		if (!url.includes('.hf.space')) return reply({}, 404);
		if (url.endsWith('/config')) {
			return reply({ version: '4.44.0', dependencies: [{ id: 0, api_name: 'other' }, { id: 7, api_name: 'shape_generation' }, { id: 8, api_name: 'generate' }, { id: 9, api_name: 'preprocess' }] });
		}
		if (url.endsWith('/queue/join')) return reply({ event_id: 'q-1' });
		if (url.includes('/queue/data')) return sse(`data: ${JSON.stringify({ msg: 'process_completed', success: false, output: { error: QUOTA } })}\n\n`);
		if (/\/call\/[a-z_]+$/.test(url)) return reply({ event_id: 'evt-1' });
		// The /call route never carries the reason: that is the point.
		if (spaces === 'quota') return sse('event: error\ndata: null\n\n');
		return sse(`event: complete\ndata: ${JSON.stringify([{ url: 'https://files.example/model.glb' }])}\n\n`);
	});
});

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
])('POST %s with the free engine out of GPU time and the paid one out of credit', (url, handler) => {
	const photo = (n = 0) => post(url, handler, { image_urls: [`${PHOTO}?${n}`], path: 'image', tier: 'standard' });

	it('says the free GPU time is used up and states the real wait', async () => {
		const res = await photo();
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('generation_unavailable');
		expect(res.body.retry_after).toBeGreaterThan(3 * 3600);
		expect(res.headers['retry-after']).toBe(String(res.body.retry_after));
		expect(res.body.message).toMatch(/used up/i);
		expect(res.body.message).toMatch(/about 3 hours/i);
		expect(res.body.message).not.toMatch(/hugging|replicate|credit|quota/i);
	});

	it('does not ask the engine without credit again on the next request', async () => {
		await photo(1);
		expect(to('api.replicate.com').length).toBeGreaterThan(0);
		calls = [];
		const res = await photo(2);
		expect(res.statusCode).toBe(503);
		expect(to('api.replicate.com')).toEqual([]);
		expect(to('.hf.space')).toEqual([]);
		expect(res.body.message).toMatch(/used up/i);
	});

	it('never suggests the engine without credit to someone who picked the free one', async () => {
		await photo(3);
		const res = await post(url, handler, { image_urls: [PHOTO], path: 'image', tier: 'standard', backend: 'huggingface' });
		expect(res.statusCode).toBe(503);
		expect(res.body.retry_backends || []).not.toContain('trellis');
		expect(res.body.retry_after).toBeGreaterThan(3 * 3600);
		expect(res.body.message).toMatch(/about 3 hours/i);
	});
});

// 109 of the 208 requests that reached the paid engine's refusal in the day before
// 2026-12-21 never got to ask the free one: its licence excludes their region. They
// were told to try again shortly, which could not work.
describe.each([
	['/api/forge', forgeHandler],
	['/api/gpt-forge', gptForgeHandler],
])('POST %s from a region the only working engine is not licensed for', (url, handler) => {
	const from = (country) => post(url, handler, { image_urls: [PHOTO], path: 'image', tier: 'standard' }, country);

	it('says so, and does not promise that trying again will work', async () => {
		spaces = 'up';
		const res = await from('DE');
		expect(res.statusCode).toBe(403);
		expect(res.body).toMatchObject({ error: 'no_engine_in_region', retryable: false });
		expect(res.body.message).toMatch(/region/i);
		expect(res.body.message).not.toMatch(/shortly|hugging|replicate|hunyuan|tencent|credit/i);
		expect(res.body.retry_after).toBeUndefined();
		expect(res.headers['retry-after']).toBeUndefined();
		expect(to('.hf.space')).toEqual([]);
	});

	it('does not name a region when the country is unknown', async () => {
		const res = await from('XX');
		expect(res.body.error).toBe('no_engine_in_region');
		expect(res.body.message).toMatch(/could not tell which country/i);
	});

	it('still serves a region the licence covers', async () => {
		spaces = 'up';
		expect((await from('US')).statusCode).toBe(200);
	});
});

describe.each([
	['/api/forge', forgeHandler],
	['/api/gpt-forge', gptForgeHandler],
])('POST %s path sketch with no sketch worker on the deployment', (url, handler) => {
	const sketch = () => post(url, handler, { image_urls: ['https://cdn.example/lamp.png'], prompt: 'a desk lamp', path: 'sketch', tier: 'standard' });

	it('builds the drawing on the free image engine and says so', async () => {
		spaces = 'up';
		const res = await sketch();
		expect(res.statusCode).toBe(200);
		expect(res.body.status).toBe('done');
		expect(res.body.glb_url).toBe('https://files.example/model.glb');
		expect(res.body.backend).toBe('huggingface');
		expect(res.body.failover_from).toBe('triposg');
		expect(res.body.failover_note).toMatch(/drawing/i);
		expect(createCreation.mock.calls[0][0]).toMatchObject({ path: 'image', backend: 'huggingface' });
	});

	it('answers a branchable 501 when no image engine can take the drawing', async () => {
		const res = await sketch();
		expect(res.statusCode).toBe(501);
		expect(res.body.error).toBe('backend_unconfigured');
	});
});
