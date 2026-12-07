// api/forge-nim: the self-hosted TRELLIS NIM demo proxy.
//
// This endpoint backs /forge-nim: it forwards a real photo (or text prompt) to a
// self-hosted NIM's POST /v1/infer and normalizes the synchronous
// { artifacts:[{ base64 }] } GLB straight back to the browser. The tests pin the
// contract that matters: the NIM URL is env-gated, caller-supplied baseUrl is
// SSRF-guarded, every documented artifact shape decodes to GLB bytes, and upstream
// failures surface as actionable boundary errors. fetch + rate-limit are mocked so
// the suite runs fully offline.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';

// Making or uploading needs an account (api/_lib/creator-account.js). These
// cases exercise what happens past that gate, so the caller is signed in. The
// gate itself has its own suite in tests/creation-endpoints-auth.test.js.
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'creator-test-user' }),
}));

// The limiter answers whatever a case puts in `limiter.result`; it allows by default.
const limiter = vi.hoisted(() => ({ result: null }));
vi.mock('../../api/_lib/rate-limit.js', () => ({
	limits: { forgeNim: async () => limiter.result ?? { success: true } },
	clientIp: () => '127.0.0.1',
}));

// A caller-supplied NIM host is reached only through the DNS-pinned SSRF fetch,
// never the global fetch. The guard itself stays real (private targets are still
// refused below); only the outbound pinned call is captured so the suite stays
// offline and can assert what a caller's host receives.
const pinnedFetch = vi.fn();
// The reference-image and artifact fetches go through the unpinned guard. The
// real guard stays in place unless a case installs a stand-in, so a case can
// observe the limits the handler asks for without touching the network.
const safeFetchStandIn = vi.hoisted(() => ({ impl: null }));
vi.mock('../../api/_lib/ssrf-guard.js', async (importOriginal) => {
	const real = await importOriginal();
	return {
		...real,
		fetchSafePublicUrlPinned: (...a) => pinnedFetch(...a),
		fetchSafePublicUrl: (...a) => (safeFetchStandIn.impl ? safeFetchStandIn.impl(...a) : real.fetchSafePublicUrl(...a)),
	};
});

const ORIGINAL_FETCH = globalThis.fetch;
// MODEL_TRELLIS_URL is cleared too, and never set: it points at our own async
// Cloud Run TRELLIS worker, and api/forge-nim.js deliberately does not read it.
// Clearing it keeps an ambient value out of these cases and lets the last case
// below prove the handler still reports unconfigured when only it is set.
const ENV_KEYS = ['NIM_TRELLIS_URL', 'MODEL_TRELLIS_URL', 'NVIDIA_API_KEY'];
const saved = {};

beforeEach(() => {
	pinnedFetch.mockReset();
	safeFetchStandIn.impl = null;
	limiter.result = null;
	for (const k of ENV_KEYS) {
		saved[k] = process.env[k];
		delete process.env[k];
	}
});
afterEach(() => {
	for (const k of ENV_KEYS) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
	globalThis.fetch = ORIGINAL_FETCH;
	vi.restoreAllMocks();
});

// Minimal binary glTF buffer: opaque bytes after a valid 12-byte header.
function fakeGlb(payload = 64) {
	const h = Buffer.alloc(12);
	h.writeUInt32LE(0x46546c67, 0); // 'glTF'
	h.writeUInt32LE(2, 4);
	h.writeUInt32LE(12 + payload, 8);
	return Buffer.concat([h, Buffer.alloc(payload)]);
}

function makeReq({ method = 'POST', url = '/api/forge-nim', body = null } = {}) {
	const raw = body == null ? '' : JSON.stringify(body);
	const stream = Readable.from(raw ? [Buffer.from(raw)] : []);
	stream.method = method;
	stream.url = url;
	stream.headers = { 'content-type': 'application/json' };
	return stream;
}

function makeRes() {
	return {
		statusCode: 200,
		_h: {},
		writableEnded: false,
		headersSent: false,
		setHeader(k, v) {
			this._h[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this._h[k.toLowerCase()];
		},
		end(body) {
			this._body = body;
			this.writableEnded = true;
		},
	};
}

async function dispatch(req, res) {
	const mod = await import('../../api/forge-nim.js');
	await mod.default(req, res);
	return { res, body: res._body ? JSON.parse(res._body) : null };
}

// A JSON Response stub matching the subset of WHATWG Response the handler reads.
function jsonResponse(obj, { status = 200 } = {}) {
	return {
		ok: status >= 200 && status < 300,
		status,
		headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
		json: async () => obj,
		text: async () => JSON.stringify(obj),
	};
}
function binaryResponse(buf, { status = 200, ct = 'model/gltf-binary' } = {}) {
	return {
		ok: status >= 200 && status < 300,
		status,
		headers: { get: (h) => (h.toLowerCase() === 'content-type' ? ct : null) },
		arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
		text: async () => '[binary]',
	};
}

describe('GET /api/forge-nim?action=health', () => {
	it('reports unconfigured when no NIM URL is set', async () => {
		const { res, body } = await dispatch(makeReq({ method: 'GET', url: '/api/forge-nim?action=health' }), makeRes());
		expect(res.statusCode).toBe(200);
		expect(body.configured).toBe(false);
		expect(body.reachable).toBe(false);
	});

	it('still reports unconfigured when only MODEL_TRELLIS_URL is set', async () => {
		// MODEL_TRELLIS_URL points at our own async Cloud Run TRELLIS worker, which
		// speaks /infer + /tasks/{id}, not the NIM's synchronous /v1/infer. Reading it
		// here reported a configured, unreachable NIM and 404ed every generation.
		process.env.MODEL_TRELLIS_URL = 'https://trellis-worker.example.run.app';
		const fetchMock = vi.fn(async () => jsonResponse({ status: 'ready' }));
		globalThis.fetch = fetchMock;
		const { body } = await dispatch(makeReq({ method: 'GET', url: '/api/forge-nim?action=health' }), makeRes());
		expect(body.configured).toBe(false);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('reports live when the configured NIM ready check passes', async () => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
		const fetchMock = vi.fn(async () => jsonResponse({ status: 'ready' }));
		globalThis.fetch = fetchMock;
		const { body } = await dispatch(makeReq({ method: 'GET', url: '/api/forge-nim?action=health' }), makeRes());
		expect(body.configured).toBe(true);
		expect(body.reachable).toBe(true);
		// The operator's NIM address is a server-side secret: the status answer
		// names the route, never the host (tests/api/nim-demo-isolation.test.js).
		expect(body.baseUrl).toBeUndefined();
		expect(body.endpoint).toBe('/v1/infer');
		expect(fetchMock.mock.calls[0][0]).toBe('https://nim.example.run.app/v1/health/ready');
	});

	it('blames the caller, not the deployment, for a bad baseUrl override', async () => {
		// A rejected override says nothing about whether the operator wired a NIM.
		// Reporting configured:false made the page's status pill claim nothing was
		// set up on a deployment that was wired correctly.
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
		const { res, body } = await dispatch(
			makeReq({ method: 'GET', url: '/api/forge-nim?action=health&baseUrl=http://10.0.0.1' }),
			makeRes(),
		);
		expect(res.statusCode).toBe(200);
		expect(body.configured).toBe(true);
		expect(body.reachable).toBe(false);
		expect(body.reason).toMatch(/https/i);
	});

	it('reports down when the ready check is unreachable', async () => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
		globalThis.fetch = vi.fn(async () => {
			throw new Error('ECONNREFUSED');
		});
		const { body } = await dispatch(makeReq({ method: 'GET', url: '/api/forge-nim?action=health' }), makeRes());
		expect(body.configured).toBe(true);
		expect(body.reachable).toBe(false);
		expect(body.detail).toMatch(/unreachable/i);
	});
});

describe('POST /api/forge-nim: image mode', () => {
	it('forwards a data-uri image to /v1/infer and returns the synchronous GLB', async () => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app/';
		const glb = fakeGlb(96);
		const fetchMock = vi.fn(async () => jsonResponse({ artifacts: [{ base64: glb.toString('base64') }] }));
		globalThis.fetch = fetchMock;

		const { res, body } = await dispatch(
			makeReq({ body: { mode: 'image', tier: 'high', image: 'data:image/png;base64,iVBORw0KGgo=' } }),
			makeRes(),
		);

		expect(res.statusCode).toBe(200);
		expect(body.ok).toBe(true);
		expect(body.mode).toBe('image');
		expect(body.tier).toBe('high');
		expect(body.contract).toBe('artifacts[0].base64');
		expect(body.bytes).toBe(glb.length);
		expect(Buffer.from(body.glb_base64, 'base64').length).toBe(glb.length);
		expect(typeof body.ms).toBe('number');

		// Verify the wire contract sent to the NIM.
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('https://nim.example.run.app/v1/infer');
		const sent = JSON.parse(init.body);
		expect(sent.mode).toBe('image');
		expect(sent.output_format).toBe('glb');
		expect(sent.ss_sampling_steps).toBe(50); // high tier (fidelity-tuned)
		expect(sent.image).toMatch(/^data:image\/png;base64,/);
	});

	it('decodes a raw binary (model/gltf-binary) NIM response', async () => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
		const glb = fakeGlb(48);
		globalThis.fetch = vi.fn(async () => binaryResponse(glb));
		const { body } = await dispatch(
			makeReq({ body: { mode: 'image', image: 'data:image/png;base64,iVBORw0KGgo=' } }),
			makeRes(),
		);
		expect(body.ok).toBe(true);
		expect(body.bytes).toBe(glb.length);
	});

	it('rejects image mode with no image', async () => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
		const { res, body } = await dispatch(makeReq({ body: { mode: 'image' } }), makeRes());
		expect(res.statusCode).toBe(400);
		expect(body.error || body.code).toBeTruthy();
	});
});

describe('POST /api/forge-nim: text mode', () => {
	it('shapes the prompt and posts a text invoke', async () => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
		const glb = fakeGlb(32);
		const fetchMock = vi.fn(async () => jsonResponse({ artifacts: [{ base64: glb.toString('base64') }] }));
		globalThis.fetch = fetchMock;
		const { body } = await dispatch(makeReq({ body: { mode: 'text', prompt: 'a tiny robot' } }), makeRes());
		expect(body.ok).toBe(true);
		const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
		expect(sent.mode).toBe('text');
		expect(sent.prompt).toContain('a tiny robot');
		expect(sent.ss_sampling_steps).toBe(15); // default draft
	});

	it('rejects a too-short prompt', async () => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
		const { res } = await dispatch(makeReq({ body: { mode: 'text', prompt: 'a' } }), makeRes());
		expect(res.statusCode).toBe(400);
	});
});

describe('POST /api/forge-nim: configuration & SSRF', () => {
	it('returns 503 when no NIM is configured and none supplied', async () => {
		const { res, body } = await dispatch(
			makeReq({ body: { mode: 'image', image: 'data:image/png;base64,iVBORw0KGgo=' } }),
			makeRes(),
		);
		expect(res.statusCode).toBe(503);
		expect(body.error).toBe('nim_unconfigured');
	});

	it('names the missing input on an unconfigured deployment instead of hiding it behind the 503', async () => {
		// Cheap, network-free input checks run before the NIM is resolved, so a
		// caller who sent no prompt is told THAT, rather than being handed the
		// unconfigured 503 every malformed request used to collect first.
		const { res: noPrompt, body: promptBody } = await dispatch(
			makeReq({ body: { mode: 'text', prompt: '' } }),
			makeRes(),
		);
		expect(noPrompt.statusCode).toBe(400);
		expect(promptBody.error).toBe('no_prompt');

		const { res: noImage, body: imageBody } = await dispatch(makeReq({ body: { mode: 'image' } }), makeRes());
		expect(noImage.statusCode).toBe(400);
		expect(imageBody.error).toBe('no_image');
	});

	it('blocks a private-network baseUrl override (SSRF guard)', async () => {
		const calls = [];
		globalThis.fetch = vi.fn(async (u) => {
			calls.push(u);
			return jsonResponse({ artifacts: [] });
		});
		for (const bad of ['https://10.0.0.1', 'https://192.168.1.10', 'https://169.254.169.254', 'http://nim.example.run.app']) {
			const { res } = await dispatch(
				makeReq({ body: { mode: 'image', image: 'data:image/png;base64,iVBORw0KGgo=', baseUrl: bad } }),
				makeRes(),
			);
			expect(res.statusCode).toBe(400);
		}
		expect(calls.length).toBe(0); // never reached the network
	});

	it('accepts a public https baseUrl override through the pinned fetch, without the platform key', async () => {
		process.env.NVIDIA_API_KEY = 'nvapi-platform-secret';
		const glb = fakeGlb(16);
		const fetchMock = vi.fn();
		globalThis.fetch = fetchMock;
		pinnedFetch.mockReset().mockResolvedValue(jsonResponse({ artifacts: [{ base64: glb.toString('base64') }] }));
		const { body } = await dispatch(
			makeReq({
				body: { mode: 'image', image: 'data:image/png;base64,iVBORw0KGgo=', baseUrl: 'https://my-nim.example.com' },
			}),
			makeRes(),
		);
		expect(body.ok).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
		const [url, init, opts] = pinnedFetch.mock.calls[0];
		expect(url).toBe('https://my-nim.example.com/v1/infer');
		expect(Number.isFinite(opts.maxBytes)).toBe(true);
		const headerNames = Object.keys(init.headers || {}).map((k) => k.toLowerCase());
		expect(headerNames).not.toContain('authorization');
		expect(JSON.stringify(init)).not.toContain('nvapi-platform-secret');
	});
});

describe('POST /api/forge-nim: upstream failures', () => {
	it('maps a 401 from the NIM to an auth boundary error', async () => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
		globalThis.fetch = vi.fn(async () => ({
			ok: false,
			status: 401,
			headers: { get: () => 'application/json' },
			text: async () => 'unauthorized',
			json: async () => ({}),
		}));
		const { res, body } = await dispatch(
			makeReq({ body: { mode: 'image', image: 'data:image/png;base64,iVBORw0KGgo=' } }),
			makeRes(),
		);
		expect(res.statusCode).toBe(502);
		expect(body.error).toBe('nim_auth');
	});

	it('surfaces an empty-artifact response as a clean error', async () => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
		globalThis.fetch = vi.fn(async () => jsonResponse({ artifacts: [] }));
		const { res, body } = await dispatch(
			makeReq({ body: { mode: 'image', image: 'data:image/png;base64,iVBORw0KGgo=' } }),
			makeRes(),
		);
		expect(res.statusCode).toBe(502);
		expect(body.error).toBe('nim_no_artifact');
	});
});


// What a stranger can make this endpoint swallow. The reference image is fetched
// from an address the caller names and is forwarded to a GPU NIM, so it is
// bounded while it streams and judged by its bytes, never by the Content-Type the
// remote host chose to send.
describe('POST /api/forge-nim: the reference image is bounded and judged by its bytes', () => {
	const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAfbLI3wAAAABJRU5ErkJggg==', 'base64');
	const imageResponse = (buf, ct = 'image/png') => ({
		ok: true,
		status: 200,
		headers: { get: (h) => (h.toLowerCase() === 'content-type' ? ct : null) },
		arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
	});
	const run = (image) =>
		dispatch(makeReq({ body: { mode: 'image', image } }), makeRes());

	beforeEach(() => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
	});

	it('asks the guarded fetch to stop reading at the 10 MB image ceiling', async () => {
		const calls = [];
		safeFetchStandIn.impl = async (url, init, opts) => {
			calls.push(opts);
			return imageResponse(PNG);
		};
		globalThis.fetch = vi.fn(async () => jsonResponse({ artifacts: [{ base64: fakeGlb().toString('base64') }] }));
		const { res } = await run('https://cdn.example.com/photo.png');
		expect(res.statusCode).toBe(200);
		expect(calls[0]?.maxBytes).toBe(10 * 1024 * 1024);
	});

	it('answers 413 when the guarded fetch reports the body ran past the ceiling', async () => {
		const { MaxBytesExceededError } = await import('../../api/_lib/ssrf-guard.js');
		safeFetchStandIn.impl = async () => {
			throw new MaxBytesExceededError(10 * 1024 * 1024 + 1, 10 * 1024 * 1024);
		};
		const { res, body } = await run('https://cdn.example.com/huge.png');
		expect(res.statusCode).toBe(413);
		expect(body.error).toBe('image_too_large');
	});

	it('refuses a fetched file that is not an image even when its Content-Type says image/png', async () => {
		safeFetchStandIn.impl = async () => imageResponse(Buffer.from('<html><body>not a picture</body></html>'));
		globalThis.fetch = vi.fn();
		const { res, body } = await run('https://cdn.example.com/photo.png');
		expect(res.statusCode).toBe(415);
		expect(body.error).toBe('bad_image');
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('refuses a data URI whose bytes are not an image', async () => {
		globalThis.fetch = vi.fn();
		const payload = Buffer.from('#!/bin/sh\nrm -rf /\n').toString('base64');
		const { res, body } = await run(`data:image/png;base64,${payload}`);
		expect(res.statusCode).toBe(415);
		expect(body.error).toBe('bad_image');
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('forwards the type the bytes prove, not the one the header claimed', async () => {
		safeFetchStandIn.impl = async () => imageResponse(PNG, 'text/plain');
		const fetchMock = vi.fn(async () => jsonResponse({ artifacts: [{ base64: fakeGlb().toString('base64') }] }));
		globalThis.fetch = fetchMock;
		const { res } = await run('https://cdn.example.com/photo');
		expect(res.statusCode).toBe(200);
		expect(JSON.parse(fetchMock.mock.calls[0][1].body).image).toMatch(/^data:image\/png;base64,/);
	});

	it('caps the artifact file a NIM points at to a GLB-sized ceiling and checks it is a GLB', async () => {
		const seen = [];
		safeFetchStandIn.impl = async (url, init, opts) => {
			seen.push(opts);
			return binaryResponse(Buffer.from('MZ not a model at all, just bytes'));
		};
		globalThis.fetch = vi.fn(async () => jsonResponse({ artifacts: [{ url: 'https://files.example.com/out.glb' }] }));
		const { res, body } = await run('data:image/png;base64,iVBORw0KGgo=');
		expect(seen[0]?.maxBytes).toBeGreaterThan(0);
		expect(seen[0]?.maxBytes).toBeLessThanOrEqual(256 * 1024 * 1024);
		expect(res.statusCode).toBe(502);
		expect(body.error).toBe('nim_bad_artifact');
	});
});

// What the page needs to show an honest wait instead of letting a visitor hammer
// a NIM that already said it is busy: a stated wait on every refusal that has
// one, a validated model on every success, and copy without dash glyphs.
describe('POST /api/forge-nim: busy NIM, cooldown and a validated result', () => {
	const IMG = 'data:image/png;base64,iVBORw0KGgo=';
	const post = () => dispatch(makeReq({ body: { mode: 'image', image: IMG } }), makeRes());
	const busy = (status, retryAfter) => ({
		ok: false,
		status,
		headers: { get: (h) => (h.toLowerCase() === 'retry-after' ? retryAfter ?? null : 'text/plain') },
		text: async () => 'all GPUs are busy',
		json: async () => ({}),
	});
	beforeEach(() => {
		process.env.NIM_TRELLIS_URL = 'https://nim.example.run.app';
	});

	it('turns a NIM 503 with Retry-After into nim_busy carrying that wait', async () => {
		globalThis.fetch = vi.fn(async () => busy(503, '45'));
		const { res, body } = await post();
		expect(res.statusCode).toBe(503);
		expect(body.error).toBe('nim_busy');
		expect(body.retry_after).toBe(45);
		expect(res.getHeader('retry-after')).toBe('45');
		expect(body.error_description).toMatch(/45 seconds/);
	});

	it('gives a NIM 429 with no stated wait a bounded default, and caps an absurd one', async () => {
		globalThis.fetch = vi.fn(async () => busy(429));
		const a = await post();
		expect(a.body.error).toBe('nim_busy');
		expect(a.body.retry_after).toBe(20);
		globalThis.fetch = vi.fn(async () => busy(503, '99999'));
		const b = await post();
		expect(b.body.retry_after).toBe(300);
	});

	it('states a wait after a timeout so the page holds its retry button', async () => {
		globalThis.fetch = vi.fn(async () => {
			throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
		});
		const { res, body } = await post();
		expect(res.statusCode).toBe(504);
		expect(body.error).toBe('nim_timeout');
		expect(body.retry_after).toBe(20);
		expect(res.getHeader('retry-after')).toBe('20');
	});

	it('answers its own rate limit with the real wait, not "wait a moment"', async () => {
		limiter.result = { success: false, limit: 30, remaining: 0, reset: Date.now() + 90_000 };
		const fetchMock = vi.fn();
		globalThis.fetch = fetchMock;
		const { res, body } = await post();
		expect(res.statusCode).toBe(429);
		expect(body.error).toBe('rate_limited');
		expect(body.retry_after).toBeGreaterThanOrEqual(89);
		expect(body.retry_after).toBeLessThanOrEqual(90);
		expect(res.getHeader('retry-after')).toBe(String(body.retry_after));
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('refuses inline bytes that are not a GLB instead of handing the viewer garbage', async () => {
		globalThis.fetch = vi.fn(async () =>
			jsonResponse({ artifacts: [{ base64: Buffer.from('<html>oops</html>').toString('base64') }] }),
		);
		const { res, body } = await post();
		expect(res.statusCode).toBe(502);
		expect(body.error).toBe('nim_bad_artifact');
	});

	it('refuses raw response bytes that are not a GLB', async () => {
		globalThis.fetch = vi.fn(async () => binaryResponse(Buffer.from('not a model')));
		const { res, body } = await post();
		expect(res.statusCode).toBe(502);
		expect(body.error).toBe('nim_bad_artifact');
	});

	it('does not blame the platform credential when a caller-supplied NIM refuses auth', async () => {
		pinnedFetch.mockResolvedValue({ ok: false, status: 403, headers: { get: () => 'text/plain' }, text: async () => 'no' });
		const { res, body } = await dispatch(
			makeReq({ body: { mode: 'image', image: IMG, baseUrl: 'https://my-nim.example.com' } }),
			makeRes(),
		);
		expect(res.statusCode).toBe(502);
		expect(body.error).toBe('nim_auth');
		expect(body.error_description).not.toMatch(/NIM_TRELLIS_KEY|NVIDIA_API_KEY/);
	});

	it('writes no em or en dash into any message the page shows', async () => {
		const cases = [
			async () => busy(503, '30'),
			async () => {
				throw Object.assign(new Error('aborted'), { name: 'TimeoutError' });
			},
			async () => {
				throw new TypeError('fetch failed');
			},
			async () => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => '<html>' }),
		];
		for (const impl of cases) {
			globalThis.fetch = vi.fn(impl);
			const { body } = await post();
			expect(body.error_description).not.toMatch(/[\u2013\u2014]/);
		}
		limiter.result = { success: false, reset: Date.now() + 5_000 };
		const { body } = await post();
		expect(body.error_description).not.toMatch(/[\u2013\u2014]/);
	});
});
