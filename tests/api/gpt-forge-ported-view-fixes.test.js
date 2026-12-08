// Two fixes api/forge.js carries that the ChatGPT clone (api/gpt-forge.js) did
// not, ported here test-first (forge-hardening order 154).
//
//   1. A storage outage makes the reference view an inline data URI
//      (api/_lib/image-persist.js). api/forge.js (21ab5564b0, 88f60e7d82) sends
//      that view to our own GPU workers, which decode it, but never echoes it as
//      the preview or stores it on the creation row, and refuses a third-party
//      engine that can only fetch a URL with a designed storage_unavailable
//      answer. The clone echoed the multi-megabyte base64 string to ChatGPT as
//      `preview_image_url` (tools.js hands it to the model as referenceImageUrl),
//      stored it on the row, and posted it to Replicate.
//   2. A lane that reads one image is handed the photo labeled front
//      (88f60e7d82, narrowToSingleView with view_labels). The clone passed no
//      labels, so a labeled set whose front photo was not first sent the wrong
//      photo while the note said "only your front view was used".
//   3. Forge High paid with prepaid credits accepts a three.ws API key as well
//      as the browser session (eb1320a9bf, api/_lib/forge-credit-payer.js).
//      The clone read only the session cookie, so a key holder always heard
//      "Sign in to pay with credits." and a key without generation rights was
//      never told which scope it lacked.
//
// Drives the real clone handler and stubs only the boundaries: the GPU worker
// and Replicate calls, the reference painter, the creation store and the
// limiter store.

import { describe, it, expect, vi, beforeAll, beforeEach, afterAll } from 'vitest';

vi.mock('node:dns', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsModule(await orig()));
vi.mock('node:dns/promises', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsPromisesModule(await orig()));

const state = vi.hoisted(() => ({ reference: null, bearer: null }));

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'gpt-forge-parity-user' }),
	// No browser session on these requests; a machine caller presents a key.
	getSessionUser: async () => null,
	authenticateBearer: async () => state.bearer,
}));

// The reference painter: what image-persist hands back when object storage is
// refusing writes is an inline data URI instead of a parked https URL.
vi.mock('../../api/_lib/forge-reference-image.js', () => ({
	generateReferenceImage: vi.fn(async () => state.reference),
}));

const synthesizeTurnaroundViews = vi.fn(async () => []);
vi.mock('../../api/_mcp3d/text-to-image.js', async (importOriginal) => ({
	...(await importOriginal()),
	textToImage: vi.fn(async () => state.reference),
	synthesizeTurnaroundViews,
}));

const gcpSubmit = vi.fn(async ({ mode, params }) => ({
	extJobId: `gcpjob-${mode}`,
	viewsUsed: mode === 'trellis' || mode === 'pixal3d' ? params.images.length : 1,
	multiview: (mode === 'trellis' || mode === 'pixal3d') && params.images.length > 1,
}));
vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({ submit: gcpSubmit }),
}));

const replicateSubmit = vi.fn(async () => ({ extJobId: 'repjob0123456789abcdef' }));
vi.mock('../../api/_providers/replicate.js', () => ({
	createRegenProvider: () => ({ submit: replicateSubmit, status: vi.fn(async () => ({ status: 'running' })) }),
}));

const createCreation = vi.fn(async () => 'creation-parity-1');
vi.mock('../../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation,
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-parity-1', glbUrl })),
	markFailed: vi.fn(async () => ({})),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));

vi.mock('../../api/_lib/forge-lane-health.js', () => ({
	laneHealthSnapshot: vi.fn(async () => ({ statusMap: {}, byId: {} })),
	markLaneUnhealthy: vi.fn(async () => {}),
	laneCooldownKey: (id) => `forge-lane:${id}`,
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
			mcp3dGenerateRefund: vi.fn(async () => {}),
			mcp3dGenerateFreeRefund: vi.fn(async () => {}),
			mcp3dGenerateGlobalRefund: vi.fn(async () => {}),
		},
		clientIp: () => '203.0.113.54',
	};
});

vi.mock('../../api/_mcp-studio/gpt-forge-client.js', async (importOriginal) => ({
	...(await importOriginal()),
	directPrompt: vi.fn(async () => null),
}));

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		MODEL_TRELLIS_URL: 'https://trellis.example.run.app',
		MODEL_TRELLIS2_URL: 'https://trellis2.example.run.app',
		GCP_RECONSTRUCTION_KEY: 'test-gcp-key',
		REPLICATE_API_TOKEN: 'test-token',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	});
	for (const k of ['NVIDIA_API_KEY', 'FORGE_REFERENCE_IMAGE', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN', 'KV_REST_API_URL', 'KV_REST_API_TOKEN']) delete process.env[k];
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterAll(() => {
	vi.restoreAllMocks();
});

const { default: handler } = await import('../../api/gpt-forge.js');
const { resetMemoryLine } = await import('../../api/_lib/forge-line.js');

function makeReq(body) {
	const raw = Buffer.from(JSON.stringify(body));
	return {
		method: 'POST',
		url: '/api/gpt-forge',
		headers: { 'content-type': 'application/json', 'x-forge-client': 'gpt-parity', authorization: 'Bearer gpt-forge-parity-user' },
		on(event, cb) {
			if (event === 'data') cb(raw);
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

async function submit(body) {
	const res = makeRes();
	await handler(makeReq(body), res);
	return res;
}

// A real (tiny) PNG, inline, as image-persist returns it during an outage.
const INLINE_REF =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

beforeEach(() => {
	resetMemoryLine();
	gcpSubmit.mockClear();
	replicateSubmit.mockClear();
	createCreation.mockClear();
	synthesizeTurnaroundViews.mockClear();
	state.reference = { imageUrl: INLINE_REF, model: 'pollinations/flux' };
	state.bearer = null;
});

describe('ChatGPT clone: a reference view parked inline during a storage outage', () => {
	it('still reaches our own TRELLIS worker, but is never echoed to ChatGPT or stored on the row', async () => {
		const res = await submit({ prompt: 'a carved oak owl figurine', tier: 'standard', backend: 'trellis_selfhost' });
		expect(res.statusCode).toBe(200);
		expect(res.body.backend).toBe('trellis_selfhost');
		// The protected lane gets exactly what it got before: the view, inline.
		const call = gcpSubmit.mock.calls[0][0];
		expect(call.sourceUrl).toBe(INLINE_REF);
		expect(call.params.images).toEqual([INLINE_REF]);
		// The painter edits by URL, so it is never asked to turn an inline view.
		expect(synthesizeTurnaroundViews).not.toHaveBeenCalled();
		// Nothing durable was parked, so the truthful preview is none.
		expect(res.body.preview_image_url).toBeNull();
		expect(JSON.stringify(res.body)).not.toContain('data:image/');
		expect(createCreation.mock.calls[0][0].previewImageUrl).toBeNull();
	});

	it('refuses an engine that can only fetch a URL with a designed storage_unavailable answer, before any call', async () => {
		const res = await submit({ prompt: 'a carved oak owl figurine', tier: 'standard', backend: 'trellis' });
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('storage_unavailable');
		expect(res.body.retryable).toBe(true);
		expect(res.body.message).toMatch(/storage/i);
		// The retry suggestions only name engines that can take the inline view.
		expect(Array.isArray(res.body.retry_backends)).toBe(true);
		expect(res.body.retry_backends).not.toContain('trellis');
		expect(replicateSubmit).not.toHaveBeenCalled();
		expect(createCreation).not.toHaveBeenCalled();
	});

	it('echoes a normally parked reference exactly as before', async () => {
		state.reference = { imageUrl: 'https://cdn.example/ref-owl.png', model: 'pollinations/flux' };
		const res = await submit({ prompt: 'a carved oak owl figurine', tier: 'standard', backend: 'trellis_selfhost' });
		expect(res.statusCode).toBe(200);
		expect(res.body.preview_image_url).toBe('https://cdn.example/ref-owl.png');
		expect(createCreation.mock.calls[0][0].previewImageUrl).toBe('https://cdn.example/ref-owl.png');
	});
});

describe('ChatGPT clone: a lane that reads one photo gets the photo labeled front', () => {
	const BACK = 'https://cdn.example/owl-back.png';
	const FRONT = 'https://cdn.example/owl-front.png';
	const SIDE = 'https://cdn.example/owl-side.png';

	it('sends TRELLIS.2 the front-labeled photo even when it was not supplied first', async () => {
		const res = await submit({
			image_urls: [BACK, FRONT, SIDE],
			view_labels: ['back', 'front', 'left'],
			tier: 'standard',
			path: 'image',
			backend: 'trellis2',
			skip_validation: true,
		});
		expect(res.statusCode).toBe(200);
		expect(res.body.backend).toBe('trellis2');
		expect(gcpSubmit.mock.calls[0][0].params.images).toEqual([FRONT]);
		expect(gcpSubmit.mock.calls[0][0].sourceUrl).toBe(FRONT);
		expect(res.body.preview_image_url).toBe(FRONT);
		expect(res.body.views_used).toBe(1);
		expect(res.body.views_note).toMatch(/only your front view was used/);
	});

	it('keeps the first photo when the set carries no labels', async () => {
		const res = await submit({ image_urls: [BACK, FRONT], tier: 'standard', path: 'image', backend: 'trellis2', skip_validation: true });
		expect(res.statusCode).toBe(200);
		expect(gcpSubmit.mock.calls[0][0].params.images).toEqual([BACK]);
	});
});

// What ChatGPT is told. The studio client (gpt-forge-client.js) reads a 503
// with a stated wait as "busy, come back then" and a 503 without one as "this
// deployment cannot make models", so the storage refusal must carry its wait.
describe('ChatGPT clone: what the assistant hears about a storage refusal', () => {
	it('reaches the studio client as a busy engine with a wait and the server reason, not as unconfigured', async () => {
		const { startForge } = await import('../../api/_mcp-studio/gpt-forge-client.js');
		const realFetch = globalThis.fetch;
		globalThis.fetch = vi.fn(async (url, init = {}) => {
			const u = new URL(String(url));
			if (u.pathname !== '/api/gpt-forge') throw new Error(`unexpected network call: ${url}`);
			const req = makeReq(JSON.parse(String(init.body)));
			req.headers = { ...req.headers, ...Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v])) };
			const res = makeRes();
			await handler(req, res);
			return new Response(JSON.stringify(res.body), { status: res.statusCode, headers: { 'content-type': 'application/json' } });
		});
		try {
			const err = await startForge('https://three.ws', {
				prompt: 'a carved oak owl figurine',
				tier: 'standard',
				backend: 'trellis',
				auth: { authorization: 'Bearer gpt-forge-parity-user' },
			}).catch((e) => e);
			expect(err).toBeInstanceOf(Error);
			expect(err.code).toBe('busy');
			expect(err.retryAfter).toBeGreaterThan(0);
			expect(err.serverMessage).toMatch(/storage/i);
		} finally {
			globalThis.fetch = realFetch;
		}
	});

	it('states the wait on the answer and in the Retry-After header', async () => {
		const res = await submit({ prompt: 'a carved oak owl figurine', tier: 'standard', backend: 'trellis' });
		expect(res.statusCode).toBe(503);
		expect(res.body.retry_after).toBeGreaterThan(0);
		expect(String(res.headers['retry-after'])).toBe(String(res.body.retry_after));
	});
});

describe('ChatGPT clone: Forge High paid with credits by an API key', () => {
	it('tells a key without generation rights which scope it lacks, as /api/forge does', async () => {
		state.bearer = { userId: 'u-key', scope: 'avatars:read', source: 'apikey' };
		const res = await submit({ prompt: 'a carved oak owl figurine', tier: 'high', pay_with: 'credits' });
		expect(res.statusCode).toBe(403);
		expect(res.body.error).toBe('insufficient_scope');
		expect(res.body.message).toMatch(/avatars:write/);
		expect(res.body.top_up_url).toBe('/credits');
		expect(gcpSubmit).not.toHaveBeenCalled();
	});

	it('names a revoked key as invalid instead of asking a machine client to sign in', async () => {
		state.bearer = null;
		const res = await submit({ prompt: 'a carved oak owl figurine', tier: 'high', pay_with: 'credits' });
		expect(res.statusCode).toBe(401);
		expect(res.body.error).toBe('invalid_api_key');
		expect(gcpSubmit).not.toHaveBeenCalled();
	});
});
