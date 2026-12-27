/**
 * Tests for the image-to-splat endpoint (api/forge-splat.js). The TripoSplat
 * worker is stubbed at the provider boundary, so this pins the endpoint's own
 * contract: image_url SSRF validation, density bounds, the async submit/poll
 * shape and the viewer deep link. The model itself is covered by the worker's
 * Python suite and a live run.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Readable } from 'node:stream';

// Making or uploading needs an account (api/_lib/creator-account.js). These
// cases exercise what happens past that gate, so the caller is signed in. The
// gate itself has its own suite in tests/creation-endpoints-auth.test.js.
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'creator-test-user' }),
}));

const submit = vi.fn(async () => ({ extJobId: `task-triposplat-${'x'.repeat(20)}`, eta: 45 }));
const status = vi.fn(async () => ({
	status: 'done',
	resultSplatUrl: 'https://storage.googleapis.com/bucket/raw-splats/triposplat/t.splat',
	plyUrl: 'https://storage.googleapis.com/bucket/raw-splats/triposplat/t.ply',
	numGaussians: 131072,
}));
let supported = true;

vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({
		supportsMode: (m) => m === 'triposplat' && supported,
		submit,
		status,
	}),
}));

vi.mock('../../api/_lib/ssrf.js', async (importOriginal) => {
	const mod = await importOriginal();
	return {
		...mod,
		assertPublicHttpsUrl: vi.fn(async (url) => {
			if (new URL(url).protocol !== 'https:') throw new mod.SsrfError('https required');
			return url;
		}),
	};
});

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		clientIp: () => '203.0.113.9',
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dStatus: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
	};
});

const { default: handler, parseNumGaussians } = await import('../../api/forge-splat.js');

// The result check HEADs the finished .splat at the network boundary. Each case
// sets what storage answers; by default a well-formed 131,072-Gaussian file.
const SPLAT_BYTES = 131072 * 32;
let storage;
const head = vi.fn(async (url, init) => {
	const r = storage(url, init);
	return new Response(r.json ? JSON.stringify(r.json) : null, { status: r.status ?? 200, headers: r.headers ?? {} });
});
vi.stubGlobal('fetch', head);

const packedJob = (mode) =>
	Buffer.from(JSON.stringify({ mode, taskId: 'task-1', baseUrl: 'https://worker.example', resultKey: 'splat_url' })).toString('base64url');
const SPLAT_JOB = packedJob('triposplat');

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		setHeader(n, v) {
			this.headers[String(n).toLowerCase()] = v;
		},
		end(b) {
			this.body = b ?? null;
		},
	};
}

function makeReq({ method = 'POST', url = '/api/forge-splat', body = null } = {}) {
	const stream = Readable.from(body == null ? [] : [Buffer.from(JSON.stringify(body), 'utf8')]);
	stream.method = method;
	stream.url = url;
	stream.headers = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' };
	return stream;
}

const IMAGE = 'https://example.com/house.webp';

beforeEach(() => {
	submit.mockClear();
	status.mockClear();
	head.mockClear();
	supported = true;
	storage = () => ({ headers: { 'content-length': String(SPLAT_BYTES) } });
	status.mockImplementation(async () => ({
		status: 'done',
		resultSplatUrl: 'https://storage.googleapis.com/bucket/raw-splats/triposplat/t.splat',
		plyUrl: 'https://storage.googleapis.com/bucket/raw-splats/triposplat/t.ply',
		numGaussians: 131072,
	}));
});

async function poll(jobId = SPLAT_JOB) {
	const res = makeRes();
	await handler(makeReq({ method: 'GET', url: `/api/forge-splat?job=${jobId}` }), res);
	return { res, body: JSON.parse(res.body) };
}

describe('parseNumGaussians', () => {
	it('accepts absent and in-range integers, rejects the rest', () => {
		expect(parseNumGaussians(undefined)).toEqual({ value: undefined });
		expect(parseNumGaussians(262144)).toEqual({ value: 262144 });
		expect(parseNumGaussians(32768)).toEqual({ value: 32768 });
		// TripoSplat asserts num_gaussians >= 32768 inside the pipeline, so anything
		// lower must be refused here as a 400 instead of failing on the GPU.
		for (const bad of [0, 8192, 32767, 262145, 40000.5, '40000', true]) {
			expect(parseNumGaussians(bad).error).toMatch(/between 32768 and 262144/);
		}
	});
});

describe('POST /api/forge-splat', () => {
	it('queues a triposplat job for the image', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { image_url: IMAGE, num_gaussians: 65536 } }), res);
		expect(res.statusCode).toBe(202);
		expect(JSON.parse(res.body)).toMatchObject({ status: 'queued', eta_seconds: 45 });
		const call = submit.mock.calls[0][0];
		expect(call.mode).toBe('triposplat');
		expect(call.sourceUrl).toBe(IMAGE);
		expect(call.params.num_gaussians).toBe(65536);
	});

	it('rejects a non-public image_url before calling the worker', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { image_url: 'http://169.254.169.254/x.png' } }), res);
		expect(res.statusCode).toBe(400);
		expect(JSON.parse(res.body).error).toBe('invalid_image_url');
		expect(submit).not.toHaveBeenCalled();
	});

	it('rejects an out-of-range density', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { image_url: IMAGE, num_gaussians: 5 } }), res);
		expect(res.statusCode).toBe(400);
		expect(JSON.parse(res.body).error).toBe('invalid_num_gaussians');
		expect(submit).not.toHaveBeenCalled();
	});

	it('says the GPU is down, with a retry time, when the worker cannot be reached', async () => {
		const down = [
			Object.assign(new Error('gcp triposplat service unreachable: timeout'), { code: 'provider_unreachable', status: 502 }),
			Object.assign(new Error('pipeline unavailable: internal error (ref 1)'), { code: 'provider_error', status: 502, providerStatus: 503 }),
			Object.assign(new Error('refused at the front end'), { code: 'provider_error', status: 502, providerStatus: 404, frontEndRefusal: true }),
		];
		for (const err of down) {
			submit.mockImplementationOnce(async () => { throw err; });
			const res = makeRes();
			await handler(makeReq({ body: { image_url: IMAGE } }), res);
			const body = JSON.parse(res.body);
			expect(res.statusCode).toBe(503);
			expect(body.error).toBe('splat_worker_unavailable');
			expect(body.retry_after_seconds).toBeGreaterThan(0);
			expect(res.headers['retry-after']).toBe(String(body.retry_after_seconds));
			// Never the raw upstream text: it names internal hosts and refs.
			expect(body.message).not.toMatch(/gcp|pipeline|ref 1|front end/i);
		}
	});

	it('keeps a worker rejection of the request itself as a 502 with its reason', async () => {
		submit.mockImplementationOnce(async () => {
			throw Object.assign(new Error('num_gaussians must be an integer'), { code: 'provider_error', status: 502, providerStatus: 422 });
		});
		const res = makeRes();
		await handler(makeReq({ body: { image_url: IMAGE } }), res);
		expect(res.statusCode).toBe(502);
		expect(JSON.parse(res.body).error).toBe('triposplat_failed');
	});

	it('quotes a cold-start wait when the worker reports its model is still loading', async () => {
		submit.mockImplementationOnce(async () => ({ extJobId: SPLAT_JOB, eta: 45 }));
		storage = (url) => (url === 'https://worker.example/'
			? { headers: { 'content-type': 'application/json' }, json: { ready: false } }
			: { headers: {} });
		const res = makeRes();
		await handler(makeReq({ body: { image_url: IMAGE } }), res);
		const body = JSON.parse(res.body);
		expect(res.statusCode).toBe(202);
		expect(body.cold_start).toBe(true);
		expect(body.eta_seconds).toBeGreaterThanOrEqual(180);
	});

	it('quotes the warm wait when the worker is ready, and never waits long on the probe', async () => {
		submit.mockImplementationOnce(async () => ({ extJobId: SPLAT_JOB, eta: 45 }));
		storage = () => ({ json: { ready: true } });
		const res = makeRes();
		await handler(makeReq({ body: { image_url: IMAGE } }), res);
		const body = JSON.parse(res.body);
		expect(body).toMatchObject({ status: 'queued', eta_seconds: 45, cold_start: false });
		expect(head).toHaveBeenCalledWith('https://worker.example/', expect.objectContaining({ signal: expect.any(AbortSignal) }));
	});

	it('answers 503 with setup guidance when the worker is not configured', async () => {
		supported = false;
		const res = makeRes();
		await handler(makeReq({ body: { image_url: IMAGE } }), res);
		expect(res.statusCode).toBe(503);
		const body = JSON.parse(res.body);
		// The visitor reads that the tool is offline; the operator reads what to set.
		expect(body.message).toMatch(/Gaussian splat from an image is offline/);
		expect(body.fix).toMatch(/MODEL_TRIPOSPLAT_URL and MODEL_TRIPOSPLAT_KEY/);
	});
});

describe('GET /api/forge-splat?job=', () => {
	it('returns the splat, ply and a viewer deep link when done', async () => {
		const { res, body } = await poll();
		expect(res.statusCode).toBe(200);
		expect(body.status).toBe('done');
		expect(body.splat_url).toMatch(/\.splat$/);
		expect(body.ply_url).toMatch(/\.ply$/);
		expect(body.num_gaussians).toBe(131072);
		expect(body.viewer_url).toBe(`/splat?src=${encodeURIComponent(body.splat_url)}`);
	});

	it('rejects a missing or malformed job id', async () => {
		const a = makeRes();
		await handler(makeReq({ method: 'GET', url: '/api/forge-splat' }), a);
		expect(a.statusCode).toBe(400);
		const b = makeRes();
		await handler(makeReq({ method: 'GET', url: '/api/forge-splat?job=../etc' }), b);
		expect(b.statusCode).toBe(400);
		expect(status).not.toHaveBeenCalled();
	});
});

describe('GET /api/forge-splat?job= result validation', () => {
	// The worker can report done over a file the viewer cannot open: a truncated
	// upload, a missing object, or a URL that is not a .splat at all. Each must
	// come back failed (and refunded), never done, so the page says what happened
	// instead of opening a blank stage.
	it('reports the Gaussian count the stored bytes actually hold', async () => {
		storage = () => ({ headers: { 'content-length': String(65536 * 32) } });
		const { body } = await poll();
		expect(body.status).toBe('done');
		expect(body.num_gaussians).toBe(65536);
		expect(body.splat_bytes).toBe(65536 * 32);
		expect(head).toHaveBeenCalledWith(expect.stringMatching(/t\.splat$/), expect.objectContaining({ method: 'HEAD' }));
	});

	it('fails a done job whose .splat is not a whole number of 32-byte records', async () => {
		storage = () => ({ headers: { 'content-length': String(SPLAT_BYTES - 7) } });
		const { body } = await poll();
		expect(body.status).toBe('failed');
		expect(body.splat_url).toBeNull();
		expect(body.viewer_url).toBeNull();
		expect(body.error).toMatch(/not a valid \.splat/i);
	});

	it('fails a done job whose .splat is empty or missing from storage', async () => {
		for (const answer of [{ headers: { 'content-length': '0' } }, { status: 404 }]) {
			storage = () => answer;
			const { body } = await poll();
			expect(body.status).toBe('failed');
			expect(body.splat_url).toBeNull();
		}
	});

	it('fails a done job whose result URL is not an https .splat', async () => {
		for (const url of ['http://storage.googleapis.com/b/t.splat', 'https://storage.googleapis.com/b/t.glb']) {
			status.mockImplementationOnce(async () => ({ status: 'done', resultSplatUrl: url, numGaussians: 131072 }));
			const { body } = await poll();
			expect(body.status).toBe('failed');
			expect(body.splat_url).toBeNull();
		}
		expect(head).not.toHaveBeenCalled();
	});

	it('keeps a done job polling, not failed, when storage cannot be reached to check it', async () => {
		head.mockImplementationOnce(async () => { throw new TypeError('fetch failed'); });
		const { body } = await poll();
		expect(body.status).toBe('running');
		expect(body.splat_url).toBeNull();
	});

	it('refuses to poll a job id that belongs to a different lane', async () => {
		const { res, body } = await poll(packedJob('trellis'));
		expect(res.statusCode).toBe(400);
		expect(body.error).toBe('invalid_job');
		expect(status).not.toHaveBeenCalled();
	});
});
