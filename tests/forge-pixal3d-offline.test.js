/**
 * "Match my photo" (Pixal3D) when its worker cannot be reached at all.
 *
 * On 2026-12-05 the Pixal3D worker sat behind internal-only ingress, so every
 * submit got Google's front-end 404. Forge read that as a passing blip and told
 * the person the engine was "busy or warming up" and to try again in a moment.
 * A retry could never work, and each one cooled the lane for only 90 seconds,
 * so the engine picker went straight back to offering it. Pixal3D is opt-in and
 * never fails over (TRELLIS reads one photo; quietly swapping would return a
 * single-view model under a multi-view claim), so the honest answer is that the
 * engine is offline, not retryable, with the engines that can serve instead.
 *
 * Drives the real api/forge.js handler and stubs only the boundaries: the gcp
 * worker call, the creation store, the lane-health store and the rate limiter.
 */

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

// DNS boundary: the SSRF guard resolves every image address. Reserved test
// names answer NXDOMAIN here instead of asking the machine's resolver.
vi.mock('node:dns', async (orig) => (await import('./_helpers/reserved-dns.js')).dnsModule(await orig()));
vi.mock('node:dns/promises', async (orig) => (await import('./_helpers/reserved-dns.js')).dnsPromisesModule(await orig()));

vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'pixal3d-offline-user' }),
}));

beforeAll(() => {
	Object.assign(process.env, {
		APP_ORIGIN: 'https://three.ws',
		MODEL_TRELLIS_URL: 'https://trellis.example.run.app',
		MODEL_PIXAL3D_URL: 'https://pixal3d.example.run.app',
		GCP_RECONSTRUCTION_KEY: 'test-gcp-key',
		NVIDIA_API_KEY: 'nvapi-test',
		JWT_SECRET: 'test-jwt-secret-at-least-32-characters-long',
	});
});

const gcpSubmit = vi.fn();
vi.mock('../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({ submit: gcpSubmit }),
}));

vi.mock('../api/_lib/forge-store.js', () => ({
	hashClient: (v) => `client:${v || 'anon'}`,
	hashIp: (v) => `ip:${v}`,
	createCreation: vi.fn(async () => 'creation-pixal3d-offline'),
	materializeCreation: vi.fn(async ({ glbUrl }) => ({ id: 'creation-pixal3d-offline', glbUrl })),
	markFailed: vi.fn(async () => {}),
	findByJob: vi.fn(async () => null),
	runWithCreationContext: (_facts, fn) => fn(),
}));

const coolLaneAfterSubmitFailure = vi.fn(async () => {});
vi.mock('../api/_lib/forge-lane-health.js', async (orig) => ({
	...(await orig()),
	laneHealthSnapshot: vi.fn(async () => ({ statusMap: {}, byId: {} })),
	markLaneUnhealthy: vi.fn(async () => {}),
	coolLaneAfterSubmitFailure,
}));

vi.mock('../api/_lib/forge-image-validate.js', () => ({ validateForgeImage: vi.fn(async () => ({ ok: true })) }));

vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	// The refund helper was renamed (refundOnServerFailure to refundUnlessServed);
	// the handler is exercised under either name. The stub response has no
	// `once`, so neither ever schedules a refund here.
	const refund = actual.refundUnlessServed || actual.refundOnServerFailure;
	return {
		...actual,
		refundUnlessServed: refund,
		refundOnServerFailure: refund,
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateFree: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
		clientIp: () => '203.0.113.9',
	};
});

// Photo bytes are not needed: a photo set Forge cannot read is kept whole.
vi.mock('../api/_lib/ssrf-guard.js', async (orig) => ({
	...(await orig()),
	fetchSafePublicUrl: vi.fn(async () => new Response('not found', { status: 404 })),
}));

const { default: handler } = await import('../api/forge.js');

function makeReq(body) {
	return {
		method: 'POST',
		url: '/api/forge',
		headers: { 'content-type': 'application/json', 'x-forge-client': 'tester' },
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

const PHOTOS = ['https://cdn.example/front.png', 'https://cdn.example/right.png', 'https://cdn.example/back.png'];
const MATCH_MY_PHOTO = { image_urls: PHOTOS, view_labels: ['front', 'right', 'back'], path: 'image', backend: 'pixal3d', skip_validation: true };

const refusedByFrontEnd = () =>
	Object.assign(new Error('gcp service returned 404'), { code: 'provider_error', status: 502, providerStatus: 404, frontEndRefusal: true });

beforeEach(() => {
	gcpSubmit.mockReset();
	coolLaneAfterSubmitFailure.mockClear();
});

describe('Match my photo with an unreachable worker', () => {
	it('says the engine is offline, never "try again in a moment", and pauses it for the long window', async () => {
		const err = refusedByFrontEnd();
		gcpSubmit.mockRejectedValue(err);
		const res = await submit(MATCH_MY_PHOTO);
		expect(gcpSubmit).toHaveBeenCalledTimes(1);
		expect(gcpSubmit.mock.calls[0][0].mode).toBe('pixal3d');
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('lane_offline');
		expect(res.body.backend).toBe('pixal3d');
		expect(res.body.retryable).toBe(false);
		expect(res.body.retry_after).toBeUndefined();
		expect(res.headers['retry-after']).toBeUndefined();
		expect(res.body.message).not.toMatch(/try again in a moment|warming up/i);
		expect(Array.isArray(res.body.retry_backends)).toBe(true);
		expect(res.body.retry_backends).not.toContain('pixal3d');
		expect(coolLaneAfterSubmitFailure).toHaveBeenCalledWith('pixal3d', err);
	});

	it('still answers a passing worker failure as busy and retryable', async () => {
		const err = Object.assign(new Error('worker 503'), { code: 'provider_error', status: 502, providerStatus: 503 });
		gcpSubmit.mockRejectedValue(err);
		const res = await submit(MATCH_MY_PHOTO);
		expect(res.statusCode).toBe(503);
		expect(res.body.error).toBe('lane_unavailable');
		expect(res.body.retryable).toBe(true);
		expect(res.body.retry_after).toBe(30);
		expect(coolLaneAfterSubmitFailure).toHaveBeenCalledWith('pixal3d', err);
	});
});
