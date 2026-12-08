/**
 * "Match my photo" (Pixal3D) on the ChatGPT surface (api/gpt-forge.js).
 *
 * Ported 2026-12-07 from b4460babd7 and 28e9843c4b, which fixed api/forge.js
 * only. pixal3d is a self-host image lane in the shared table
 * (api/_lib/forge-tiers.js), so the clone accepted an explicit pick, but its
 * request builder had no pixal3d branch: the job went out as `mode: 'trellis'`
 * to the TRELLIS v1 worker, read only the first photo, and came back labelled
 * Pixal3D. A busy or unreachable worker was also failed over to TRELLIS, the
 * same single-view mislabel. These tests pin the clone to the original: the
 * pixal3d request, the health gate that says so when it routes elsewhere, the
 * four-photo cap, and the honest 503 answers that never fail over.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// DNS boundary: the SSRF guard resolves every image address. Reserved test
// names answer NXDOMAIN here instead of asking the machine's resolver.
vi.mock('node:dns', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsModule(await orig()));
vi.mock('node:dns/promises', async (orig) => (await import('../_helpers/reserved-dns.js')).dnsPromisesModule(await orig()));

vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'gpt-pixal3d-user' }),
	getSessionUser: async () => ({ id: 'gpt-pixal3d-user' }),
}));

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		MODEL_PIXAL3D_URL: 'https://pixal3d.example.run.app',
		MODEL_TRELLIS_URL: 'https://trellis.example.run.app',
		GCP_RECONSTRUCTION_KEY: 'test-gcp-key',
		NVIDIA_API_KEY: 'nvapi-test',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	});
});

const gcpSubmit = vi.fn();
vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({ submit: gcpSubmit, supportsMode: () => true }),
}));

vi.mock('../../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: vi.fn(async () => 'creation-gpt-pixal3d'),
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-gpt-pixal3d', glbUrl })),
	markFailed: vi.fn(async () => {}),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));

const coolLaneAfterSubmitFailure = vi.fn(async () => {});
vi.mock('../../api/_lib/forge-lane-health.js', async (orig) => ({
	...(await orig()),
	laneHealthSnapshot: vi.fn(async () => ({ statusMap: {}, byId: {} })),
	markLaneUnhealthy: vi.fn(async () => {}),
	coolLaneAfterSubmitFailure,
}));

vi.mock('../../api/_lib/forge-image-validate.js', () => ({ validateForgeImage: vi.fn(async () => ({ ok: true })) }));

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateFree: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
		clientIp: () => '203.0.113.9',
	};
});

// Photo bytes are not needed: a photo set Forge cannot read is kept whole.
vi.mock('../../api/_lib/ssrf-guard.js', async (orig) => ({
	...(await orig()),
	fetchSafePublicUrl: vi.fn(async () => new Response('not found', { status: 404 })),
}));

const gate = vi.hoisted(() => ({ gated: false }));
vi.mock('../../api/_lib/forge-pixal3d-guard.js', async (importActual) => ({
	...(await importActual()),
	pixal3dLaneHealth: vi.fn(async () => ({
		gated: gate.gated,
		reason: 'Match my photo finished 2 of its last 11 jobs, so new photos are made with the standard engine until it recovers.',
	})),
}));

const { default: handler } = await import('../../api/gpt-forge.js');
const { validateForgeImage } = await import('../../api/_lib/forge-image-validate.js');

function makeReq(body) {
	return {
		method: 'POST',
		url: '/api/gpt-forge',
		headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', 'x-forge-client': 'tester' },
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
		setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; },
		getHeader(name) { return this.headers[String(name).toLowerCase()]; },
		end(body) { this.body = body ? JSON.parse(body) : null; },
	};
}

async function submit(body) {
	const res = makeRes();
	await handler(makeReq(body), res);
	return res;
}

const PHOTOS = ['https://cdn.example/front.png', 'https://cdn.example/right.png', 'https://cdn.example/back.png'];
const MATCH_MY_PHOTO = { image_urls: PHOTOS, view_labels: ['front', 'right', 'back'], path: 'image', tier: 'standard', backend: 'pixal3d', skip_validation: true };

beforeEach(() => {
	gcpSubmit.mockReset();
	gcpSubmit.mockImplementation(async ({ params }) => ({ extJobId: 'gcpjob-gpt-pixal3d', viewsUsed: params.images.length, multiview: params.images.length > 1 }));
	coolLaneAfterSubmitFailure.mockClear();
	gate.gated = false;
});

describe('gpt-forge Match my photo request', () => {
	it('sends every photo and its label to the pixal3d worker, not a single-view trellis job', async () => {
		const res = await submit(MATCH_MY_PHOTO);
		expect(res.statusCode).toBe(200);
		expect(res.body.backend).toBe('pixal3d');
		expect(res.body.lane_fallback).toBeUndefined();
		expect(gcpSubmit).toHaveBeenCalledTimes(1);
		const sent = gcpSubmit.mock.calls[0][0];
		expect(sent.mode).toBe('pixal3d');
		expect(sent.params.images).toEqual(PHOTOS);
		expect(sent.params.view_labels).toEqual(['front', 'right', 'back']);
	});

	it('routes to the standard lane and says so when the lane is unhealthy', async () => {
		gate.gated = true;
		const res = await submit({ ...MATCH_MY_PHOTO, image_urls: [PHOTOS[0]], view_labels: undefined });
		expect(res.statusCode).toBe(200);
		expect(res.body.backend).toBe('trellis_selfhost');
		expect(res.body.lane_fallback).toMatchObject({ from: 'pixal3d', to: 'trellis_selfhost' });
		expect(gcpSubmit.mock.calls[0][0].mode).toBe('trellis');
	});

	it('refuses more than four photos before any worker call', async () => {
		const res = await submit({ ...MATCH_MY_PHOTO, image_urls: [...PHOTOS, 'https://cdn.example/left.png', 'https://cdn.example/top.png'], view_labels: undefined });
		expect(res.statusCode).toBe(400);
		expect(res.body.error).toBe('invalid_image_urls');
		expect(gcpSubmit).not.toHaveBeenCalled();
	});

	it('refuses labels that do not line up with the photos', async () => {
		const res = await submit({ ...MATCH_MY_PHOTO, view_labels: ['front'] });
		expect(res.statusCode).toBe(400);
		expect(res.body.error).toBe('invalid_view_labels');
		expect(gcpSubmit).not.toHaveBeenCalled();
	});

	// Ported from 88f60e7d82: when a secondary photo fails its check and is
	// dropped, each surviving photo keeps its own label. Before, the labels kept
	// their original positions, so the back photo went to the worker tagged
	// "right" and was fused onto the wrong side.
	it('keeps each surviving photo on its own label when an unusable photo is dropped', async () => {
		validateForgeImage.mockImplementation(async (url) =>
			url === PHOTOS[1] ? { ok: false, issue: 'blank', message: 'This photo is blank.' } : { ok: true },
		);
		try {
			const res = await submit({ ...MATCH_MY_PHOTO, skip_validation: undefined });
			expect(res.statusCode).toBe(200);
			const sent = gcpSubmit.mock.calls[0][0];
			expect(sent.params.images).toEqual([PHOTOS[0], PHOTOS[2]]);
			expect(sent.params.view_labels).toEqual(['front', 'back']);
		} finally {
			validateForgeImage.mockImplementation(async () => ({ ok: true }));
		}
	});
});

describe('gpt-forge Match my photo with a worker that cannot take it', () => {
	it('says the engine is offline and not retryable when the front end refuses it, without failing over', async () => {
		const err = Object.assign(new Error('gcp service returned 404'), { code: 'provider_error', status: 502, providerStatus: 404, frontEndRefusal: true });
		gcpSubmit.mockRejectedValue(err);
		const res = await submit(MATCH_MY_PHOTO);
		expect(gcpSubmit).toHaveBeenCalledTimes(1);
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('lane_offline');
		expect(res.body.retryable).toBe(false);
		expect(res.body.retry_after).toBeUndefined();
		expect(res.body.message).not.toMatch(/try again in a moment|warming up/i);
		expect(res.body.retry_backends).not.toContain('pixal3d');
		expect(coolLaneAfterSubmitFailure).toHaveBeenCalledWith('pixal3d', err);
	});

	it('answers a passing worker failure as busy with a stated wait, without failing over', async () => {
		const err = Object.assign(new Error('worker 503'), { code: 'provider_error', status: 502, providerStatus: 503 });
		gcpSubmit.mockRejectedValue(err);
		const res = await submit(MATCH_MY_PHOTO);
		expect(gcpSubmit).toHaveBeenCalledTimes(1);
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('lane_unavailable');
		expect(res.body.retryable).toBe(true);
		expect(res.body.retry_after).toBe(30);
		expect(res.headers['retry-after']).toBe('30');
	});
});

describe('gpt-forge catalog', () => {
	it('carries the measured health of Match my photo, so a caller knows when photos are routed elsewhere', async () => {
		gate.gated = true;
		const res = makeRes();
		await handler({ method: 'GET', url: '/api/gpt-forge?catalog', headers: { origin: 'http://localhost:3000', host: 'three.ws' } }, res);
		expect(res.statusCode).toBe(200);
		const entry = res.body.backends.find((b) => b.id === 'pixal3d');
		expect(entry.configured).toBe(true);
		expect(entry.health).toMatchObject({ gated: true });
	});
});
