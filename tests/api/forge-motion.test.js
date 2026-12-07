/**
 * Tests for the text→animation endpoint (api/forge-motion.js).
 *
 * The GPU motion worker is stubbed at the provider boundary (createRegenProvider
 * from api/_providers/gcp.js), so this exercises the endpoint's own logic:
 * validation, the queued-job submit, and the poll shape that surfaces the
 * retargetable AnimationClip URL. The worker's diffusion + SMPL→clip conversion
 * are covered by the worker's own Python tests.
 */

import { describe, it, expect, vi } from 'vitest';
import { Readable } from 'node:stream';

// Making or uploading needs an account (api/_lib/creator-account.js). These
// cases exercise what happens past that gate, so the caller is signed in. The
// gate itself has its own suite in tests/creation-endpoints-auth.test.js.
vi.mock('../../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => ({ id: 'creator-test-user' }),
}));

// Stub the GCP provider so no real Cloud Run service is needed.
const submit = vi.fn(async () => ({ extJobId: 'a'.repeat(24), eta: 30 }));
const status = vi.fn(async () => ({
	status: 'done',
	resultClipUrl: 'https://storage.googleapis.com/bucket/motion-clips/mdm/x.json',
	frames: 120,
	fps: 30,
}));
let supportsText2Motion = true;

vi.mock('../../api/_providers/gcp.js', () => ({
	createRegenProvider: () => ({
		supportsMode: (m) => m === 'text2motion' && supportsText2Motion,
		submit,
		status,
	}),
}));

// The worker's clip, as the lane writes it: every bone at the source rest
// (identity) except the neck, which turns HumanML3D's "head forward" into "up".
const SOURCE_BONES = [
	'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
	'LeftShoulder', 'LeftArm', 'LeftForeArm', 'LeftHand',
	'RightShoulder', 'RightArm', 'RightForeArm', 'RightHand',
	'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
	'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase',
];
const workerClip = () => {
	const times = [0, 1 / 30, 2 / 30];
	const neck = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
	return {
		name: 'waving',
		duration: 2 / 30,
		tracks: [
			...SOURCE_BONES.map((bone) => ({
				type: 'quaternion',
				name: `${bone}.quaternion`,
				times,
				values: times.flatMap(() => (bone === 'Neck' ? neck : [0, 0, 0, 1])),
			})),
			{ type: 'vector', name: 'Hips.position', times, values: times.flatMap(() => [0, 0.98, 0]) },
		],
	};
};
let clipFetchFails = false;
vi.mock('../../api/_lib/upstream-fetch.js', () => ({
	fetchUpstream: vi.fn(async () => {
		if (clipFetchFails) throw new Error('storage unreachable');
		return { ok: true, json: async () => workerClip() };
	}),
}));

vi.mock('../../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		clientIp: () => '203.0.113.9',
		limits: {
			...actual.limits,
			mcp3dGenerate: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateFree: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
			mcp3dGenerateFreeRefund: vi.fn(async () => undefined),
			mcp3dStatus: vi.fn(async () => ({ success: true, reset: Date.now() + 1000 })),
		},
	};
});

const { default: handler } = await import('../../api/forge-motion.js');
const { limits } = await import('../../api/_lib/rate-limit.js');
const { EventEmitter } = await import('node:events');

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

// A response that fires 'finish' like Node's does, so a refund hooked on it
// (refundUnlessServed in api/_lib/rate-limit.js) runs as it does live.
function makeEmittingRes() {
	const res = Object.assign(new EventEmitter(), makeRes());
	res.end = function end(b) {
		this.body = b ?? null;
		this.emit('finish');
	};
	return res;
}
const settle = () => new Promise((r) => setImmediate(r));

function makeReq({ method = 'POST', url = '/api/forge-motion', headers = {}, body = null } = {}) {
	const payload = body == null ? '' : typeof body === 'string' ? body : JSON.stringify(body);
	const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
	stream.method = method;
	stream.url = url;
	stream.headers = { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers };
	return stream;
}

describe('POST /api/forge-motion', () => {
	it('accepts a prompt and returns a queued job', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { prompt: 'waving confidently', duration_seconds: 5 } }), res);
		expect(res.statusCode).toBe(202);
		const body = JSON.parse(res.body);
		expect(body.job_id).toBe('a'.repeat(24));
		expect(body.status).toBe('queued');
		expect(body.eta_seconds).toBe(30);
		// The provider received the clamped duration + prompt.
		expect(submit).toHaveBeenCalledWith(
			expect.objectContaining({ mode: 'text2motion', params: expect.objectContaining({ prompt: 'waving confidently' }) }),
		);
	});

	it('clamps an over-long duration to the 10s cap', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { prompt: 'a long dance', duration_seconds: 99 } }), res);
		expect(res.statusCode).toBe(202);
		const call = submit.mock.calls.at(-1)[0];
		expect(call.params.duration_seconds).toBe(10);
	});

	it('rejects a too-short prompt', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { prompt: 'x' } }), res);
		expect(res.statusCode).toBe(400);
		expect(JSON.parse(res.body).error).toBe('invalid_prompt');
	});

	it('refuses an empty or nonsense prompt in plain words without spending the allowance', async () => {
		for (const prompt of ['', '   ', '!!!!!!', '12345', 'aaaaaaa', '?? ??']) {
			limits.mcp3dGenerateFree.mockClear();
			submit.mockClear();
			const res = makeRes();
			await handler(makeReq({ body: { prompt } }), res);
			expect(res.statusCode, `prompt ${JSON.stringify(prompt)}`).toBe(400);
			const body = JSON.parse(res.body);
			expect(body.error).toBe('invalid_prompt');
			expect(body.message).toMatch(/describe|motion|movement/i);
			expect(limits.mcp3dGenerateFree).not.toHaveBeenCalled();
			expect(submit).not.toHaveBeenCalled();
		}
	});

	it('hands the allowance back when the motion job cannot start', async () => {
		limits.mcp3dGenerateFreeRefund.mockClear();
		submit.mockRejectedValueOnce(new Error('worker 500'));
		const res = makeEmittingRes();
		await handler(makeReq({ body: { prompt: 'a person jumps for joy' } }), res);
		await settle();
		expect(res.statusCode).toBe(502);
		expect(limits.mcp3dGenerateFreeRefund).toHaveBeenCalledWith('user:creator-test-user');
	});

	it('says the generator is offline, not "try again", when Google refuses the worker URL', async () => {
		limits.mcp3dGenerateFreeRefund.mockClear();
		submit.mockRejectedValueOnce(
			Object.assign(
				new Error("gcp text2motion service refused the request at Google's front end (not reachable from this service)"),
				{ code: 'provider_error', status: 502, providerStatus: 404, frontEndRefusal: true },
			),
		);
		const res = makeEmittingRes();
		await handler(makeReq({ body: { prompt: 'a person waves hello' } }), res);
		await settle();
		expect(res.statusCode).toBe(503);
		const body = JSON.parse(res.body);
		expect(body.error).toBe('motion_offline');
		expect(body.message).toMatch(/offline/i);
		expect(body.message).toMatch(/Nothing was used from your allowance/);
		expect(body.message).not.toMatch(/Google|front end|gcp/i);
		expect(body.retry_after_seconds).toBe(1800);
		expect(res.headers['retry-after']).toBe('1800');
		expect(limits.mcp3dGenerateFreeRefund).toHaveBeenCalledWith('user:creator-test-user');
	});

	it('says the GPU is waking, with a minute to wait, when the worker is down or cold', async () => {
		for (const err of [
			Object.assign(new Error('fetch failed'), { code: 'provider_unreachable', status: 502 }),
			Object.assign(new Error('gcp text2motion 503: model loading'), { code: 'provider_error', status: 502, providerStatus: 503 }),
		]) {
			limits.mcp3dGenerateFreeRefund.mockClear();
			submit.mockRejectedValueOnce(err);
			const res = makeEmittingRes();
			await handler(makeReq({ body: { prompt: 'a person waves hello' } }), res);
			await settle();
			expect(res.statusCode).toBe(503);
			const body = JSON.parse(res.body);
			expect(body.error).toBe('motion_worker_unavailable');
			expect(body.message).toMatch(/Nothing was used from your allowance/);
			expect(body.message).not.toMatch(/fetch failed|model loading/);
			expect(res.headers['retry-after']).toBe('60');
			expect(limits.mcp3dGenerateFreeRefund).toHaveBeenCalledWith('user:creator-test-user');
		}
	});

	it('hands the allowance back when the worker is not configured', async () => {
		limits.mcp3dGenerateFreeRefund.mockClear();
		supportsText2Motion = false;
		try {
			const res = makeEmittingRes();
			await handler(makeReq({ body: { prompt: 'a graceful bow' } }), res);
			await settle();
			expect(res.statusCode).toBe(503);
			expect(limits.mcp3dGenerateFreeRefund).toHaveBeenCalledWith('user:creator-test-user');
		} finally {
			supportsText2Motion = true;
		}
	});

	it('keeps the charge for a job that started', async () => {
		limits.mcp3dGenerateFreeRefund.mockClear();
		const res = makeEmittingRes();
		await handler(makeReq({ body: { prompt: 'a person bows' } }), res);
		await settle();
		expect(res.statusCode).toBe(202);
		expect(limits.mcp3dGenerateFreeRefund).not.toHaveBeenCalled();
	});

	it('says plainly that a non-human subject plays as a person', async () => {
		const res = makeRes();
		await handler(makeReq({ body: { prompt: 'a dog wagging its tail' } }), res);
		expect(res.statusCode).toBe(202);
		expect(JSON.parse(res.body).note).toMatch(/human/i);
		const plain = makeRes();
		await handler(makeReq({ body: { prompt: 'a person waves hello' } }), plain);
		expect(JSON.parse(plain.body).note ?? null).toBeNull();
	});

	it('503s when the worker is not configured', async () => {
		supportsText2Motion = false;
		const res = makeRes();
		await handler(makeReq({ body: { prompt: 'a graceful bow' } }), res);
		expect(res.statusCode).toBe(503);
		expect(JSON.parse(res.body).error).toBe('unconfigured');
		supportsText2Motion = true;
	});
});

describe('GET /api/forge-motion?job=', () => {
	it('returns the retargetable clip URL when done', async () => {
		const res = makeRes();
		await handler(makeReq({ method: 'GET', url: `/api/forge-motion?job=${'a'.repeat(24)}` }), res);
		expect(res.statusCode).toBe(200);
		const body = JSON.parse(res.body);
		expect(body.status).toBe('done');
		expect(body.clip_url).toMatch(/motion-clips\/mdm/);
		expect(body.frames).toBe(120);
		expect(body.fps).toBe(30);
	});

	it('hands back the clip already converted to the library basis', async () => {
		const res = makeRes();
		await handler(makeReq({ method: 'GET', url: `/api/forge-motion?job=${'a'.repeat(24)}` }), res);
		const body = JSON.parse(res.body);
		// userData has to be a JSON string here, not an object: the client runs
		// this clip straight through three.js's AnimationClip.parse(), which
		// hands userData to JSON.parse() unchanged.
		expect(typeof body.clip.userData).toBe('string');
		expect(JSON.parse(body.clip.userData).basis).toBe('canonical-rest-v2');
		const { forwardKinematicsFrame } = await import('../../api/_lib/motion-seed.js');
		const w = forwardKinematicsFrame(body.clip, 0);
		// Head over the neck and arms hanging, not thrown back and raised.
		expect(w.Head[1] - w.Neck[1]).toBeGreaterThan(0.1);
		expect(w.LeftArm[1] - w.LeftHand[1]).toBeGreaterThan(0.4);
	});

	it('falls back to the raw clip URL when the conversion cannot run', async () => {
		clipFetchFails = true;
		try {
			const res = makeRes();
			await handler(makeReq({ method: 'GET', url: `/api/forge-motion?job=${'a'.repeat(24)}` }), res);
			const body = JSON.parse(res.body);
			expect(res.statusCode).toBe(200);
			expect(body.clip).toBeNull();
			expect(body.clip_url).toMatch(/motion-clips\/mdm/);
		} finally {
			clipFetchFails = false;
		}
	});

	it('400s without a job id', async () => {
		const res = makeRes();
		await handler(makeReq({ method: 'GET', url: '/api/forge-motion' }), res);
		expect(res.statusCode).toBe(400);
		expect(JSON.parse(res.body).error).toBe('missing_job');
	});

	it('400s on a malformed job id', async () => {
		const res = makeRes();
		await handler(makeReq({ method: 'GET', url: '/api/forge-motion?job=short' }), res);
		expect(res.statusCode).toBe(400);
		expect(JSON.parse(res.body).error).toBe('invalid_job');
	});
});
