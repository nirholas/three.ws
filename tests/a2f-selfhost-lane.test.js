/**
 * The self-hosted Audio2Face-3D lane in POST /api/a2f (api/_lib/a2f-selfhost.js,
 * worker in workers/model-a2f/).
 *
 * What is pinned here is the order of the lanes and the shape of the answer:
 *   1. The hosted NVIDIA function stays first. Ours answers only after it has
 *      failed, and the browser gets the same track shape either way.
 *   2. When the hosted breaker already says the function is down, the hosted
 *      call is never made: the request goes straight to ours.
 *   3. With A2F_SELFHOST_URL unset, the endpoint behaves exactly as before.
 *
 * The hosted gRPC call and our worker's HTTP endpoint are the two network
 * boundaries; both are replaced with in-process stand-ins that answer the way
 * the real services do. The live round trip is scripts/nvidia-a2f-selfhost-eval.mjs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';

process.env.NVIDIA_API_KEY = 'nvapi-test-key';

vi.mock('../api/_lib/rate-limit.js', () => {
	const ok = vi.fn(async () => ({ success: true, reset: Date.now() + 1000, limit: 100, remaining: 99 }));
	return {
		limits: { a2fUser: ok, a2fIp: ok, a2fSegment: ok, digitalHumanKiosk: ok },
		clientIp: () => '203.0.113.7',
	};
});
vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getSessionUser: async () => null,
	authenticateBearer: async () => null,
	extractBearer: () => null,
}));
vi.mock('../api/_lib/cache.js', async (orig) => ({
	...(await orig()),
	cacheSetIfAbsent: async () => true,
}));
const hosted = vi.hoisted(() => ({ impl: null, calls: [], sessions: 0 }));
vi.mock('../api/_lib/a2f-nvidia.js', async (orig) => ({
	...(await orig()),
	animateNvidiaA2F: (args) => {
		hosted.calls.push(args);
		return hosted.impl(args);
	},
	// The streamed path's hosted session: the function is down.
	openA2fSession: async () => {
		hosted.sessions++;
		throw Object.assign(new Error('14 UNAVAILABLE: no healthy upstream'), { code: 'provider_unreachable' });
	},
}));
// Magpie streaming synthesis: one second of speech at 22.05 kHz in 10 chunks.
vi.mock('../api/_lib/tts-nvidia.js', async (orig) => ({
	...(await orig()),
	nvidiaTtsConfigured: () => true,
	synthesizeNvidiaTtsStream: async ({ onChunk }) => {
		for (let i = 0; i < 10; i++) {
			const b = Buffer.alloc(2205 * 2);
			for (let j = 0; j < 2205; j++) b.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 180 * (i * 2205 + j)) / 22050)), j * 2);
			onChunk(b);
			await new Promise((r) => setImmediate(r));
		}
		return { voiceName: 'Magpie-Multilingual.EN-US.Aria', sampleRateHz: 22050 };
	},
}));

const { default: handler } = await import('../api/a2f.js');
const { a2fBreaker, validateA2fTrack } = await import('../api/_lib/a2f-fallback.js');
const { a2fSelfhostBreaker, HOSTED_A2F_NAMES } = await import('../api/_lib/a2f-selfhost.js');
const { NVCF_FUNCTIONS_URL } = await import('../api/_lib/a2f-nvidia.js');

const WORKER = 'https://a2f-worker.test.run.app';
const SECONDS = 1;
const RATE = 16000;

// One second of a 220 Hz tone with a syllable-rate envelope: real speech-like
// amplitude so the fallback track is not flat.
function pcm16k(seconds = SECONDS) {
	const n = Math.round(seconds * RATE);
	const b = Buffer.alloc(n * 2);
	for (let i = 0; i < n; i++) {
		const env = 0.5 + 0.5 * Math.sin((2 * Math.PI * 4 * i) / RATE);
		b.writeInt16LE(Math.round(12000 * env * Math.sin((2 * Math.PI * 220 * i) / RATE)), i * 2);
	}
	return b;
}

// The pose names the SDK's James blendshape solve reports (bs_skin.npz
// poseNames, ARKit set, camelCase) in the solve's own order, which is not the
// hosted function's order.
const SDK_SKIN_NAMES = [
	'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight',
	'cheekPuff', 'cheekSquintLeft', 'cheekSquintRight', 'eyeBlinkLeft', 'eyeBlinkRight',
	'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft',
	'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft', 'eyeSquintRight',
	'eyeWideLeft', 'eyeWideRight', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight', 'mouthClose',
	'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel',
	'mouthLeft', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight',
	'mouthPucker', 'mouthRight', 'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower',
	'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight', 'mouthStretchLeft', 'mouthStretchRight',
	'mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight', 'tongueOut',
];
const SDK_TONGUE_NAMES = ['tongueTipUp', 'tongueTipDown', 'tongueRollUp', 'tongueWide'];

// What workers/model-a2f answers for `seconds` of audio: 30 fps, weights per
// SDK pose, jaw opening with the syllables. The tongue solve over-drives a
// channel (its bsWeightMultipliers reach 3.0) the way the real solve does.
function workerAnswer(seconds = SECONDS) {
	const names = [...SDK_SKIN_NAMES, ...SDK_TONGUE_NAMES];
	const count = Math.round(seconds * 30);
	const jaw = names.indexOf('jawOpen');
	const frames = [];
	for (let i = 0; i < count; i++) {
		const w = names.map((_, c) => (c >= SDK_SKIN_NAMES.length ? 1.6 : 0.01));
		w[jaw] = 0.35 + 0.3 * Math.sin((2 * Math.PI * 4 * i) / 30);
		frames.push({ t: i / 30, w });
	}
	return {
		ok: true,
		fps: 30,
		blendShapeNames: names,
		frames,
		durationSec: seconds,
		model: 'audio2face-3d-v2.3.1-james',
		gpu: 'NVIDIA L4',
		tensorrt: '10.13.3',
		engine: { key: 'nvidia-l4-trt10.13.3-james-v2.3.1', source: 'bucket' },
		timings: { inferenceMs: 84, totalMs: 97 },
	};
}

const worker = { status: 200, body: null, calls: [] };

function makeRes() {
	return {
		statusCode: 200,
		headers: {},
		body: null,
		headersSent: false,
		writableEnded: false,
		setHeader(n, v) {
			this.headers[String(n).toLowerCase()] = v;
		},
		getHeader(n) {
			return this.headers[String(n).toLowerCase()];
		},
		end(b) {
			this.body = b ?? null;
			this.writableEnded = true;
		},
	};
}
function makeReq({ method = 'POST', url = `/api/a2f?rate=${RATE}`, body = pcm16k(), type = 'audio/pcm' } = {}) {
	const req = Readable.from(body ? [body] : []);
	req.method = method;
	req.url = url;
	req.query = {};
	req.headers = { 'content-type': type, host: 'three.ws', 'x-forwarded-proto': 'https' };
	return req;
}
async function call(opts) {
	const res = makeRes();
	await handler(makeReq(opts), res);
	const text = res.body == null ? '' : String(res.body);
	return { res, status: res.statusCode, data: text ? JSON.parse(text) : null };
}

const hostedDown = () =>
	Promise.reject(Object.assign(new Error('14 UNAVAILABLE: no healthy upstream'), { code: 'provider_unreachable' }));

beforeEach(() => {
	process.env.NVIDIA_API_KEY = 'nvapi-test-key';
	process.env.A2F_SELFHOST_URL = WORKER;
	process.env.A2F_SELFHOST_KEY = 'worker-shared-key';
	a2fBreaker.reset();
	a2fSelfhostBreaker.reset();
	hosted.calls.length = 0;
	hosted.sessions = 0;
	hosted.impl = hostedDown;
	worker.status = 200;
	worker.body = null;
	worker.calls.length = 0;
	globalThis.fetch = vi.fn(async (url, init = {}) => {
		// After an unreachable hosted session the function-id healer reads NVCF's
		// function list (api/_lib/a2f-nvidia.js). That is not a worker call: answer
		// an empty list so the healer keeps the pinned id.
		if (String(url).startsWith(NVCF_FUNCTIONS_URL)) {
			return new Response(JSON.stringify({ functions: [] }), {
				status: 200,
				headers: { 'content-type': 'application/json' },
			});
		}
		worker.calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
		const body = worker.body ?? workerAnswer();
		return new Response(JSON.stringify(body), {
			status: worker.status,
			headers: { 'content-type': 'application/json' },
		});
	});
});
afterEach(() => {
	delete process.env.A2F_SELFHOST_URL;
	delete process.env.A2F_SELFHOST_KEY;
});

describe('the hosted lane errors: our service answers with the same frame shape', () => {
	it('answers 200 from the self-hosted worker with the hosted track shape', async () => {
		const { res, status, data } = await call();
		expect(status).toBe(200);
		expect(hosted.calls).toHaveLength(1);
		expect(res.headers['x-a2f-source']).toBe('selfhost');
		const a = data.animation;
		expect(a.source).toBe('selfhost');
		// Every key the browser reads from a hosted track is present.
		for (const k of ['fps', 'frameCount', 'durationSec', 'blendShapeNames', 'frames', 'sampleRateHz', 'model', 'functionId', 'healedFrom', 'emotion']) {
			expect(a).toHaveProperty(k);
		}
		expect(a.fps).toBe(30);
		expect(a.sampleRateHz).toBe(16000);
		// Same names, same order as the hosted function: a turn that switches
		// lanes mid-way keeps one track in the browser.
		expect(a.blendShapeNames).toEqual(HOSTED_A2F_NAMES);
		expect(a.frames).toHaveLength(30);
		expect(a.frameCount).toBe(30);
		for (const f of a.frames) {
			expect(Object.keys(f).sort()).toEqual(['t', 'w']);
			expect(f.w).toHaveLength(HOSTED_A2F_NAMES.length);
			for (const v of f.w) expect(v >= 0 && v <= 1).toBe(true);
		}
		expect(validateA2fTrack(a, SECONDS)).toEqual({ ok: true });
		// The weights moved to their hosted columns, not left in SDK order.
		const jaw = HOSTED_A2F_NAMES.indexOf('JawOpen');
		expect(a.frames[0].w[jaw]).toBeCloseTo(0.35, 3);
		// Head rotation is not something the SDK's regression model predicts.
		expect(a.frames[0].w[HOSTED_A2F_NAMES.indexOf('HeadYaw')]).toBe(0);
		expect(a.rescuedFrom).toEqual({ reason: 'provider_failed', code: 'provider_unreachable' });
		expect(a.worker).toMatchObject({ gpu: 'NVIDIA L4', engine: 'bucket' });
		expect(res.headers['server-timing']).toMatch(/a2f-selfhost;dur=\d+/);
	});

	it('sends the worker the exact 16 kHz samples and the shared key', async () => {
		const audio = pcm16k();
		await call({ body: audio });
		expect(worker.calls).toHaveLength(1);
		const [{ url, init, body }] = worker.calls;
		expect(url).toBe(`${WORKER}/animate`);
		expect(init.method).toBe('POST');
		expect(init.headers.authorization).toBe('Bearer worker-shared-key');
		expect(body.sampleRateHz).toBe(16000);
		expect(Buffer.from(body.audio, 'base64').equals(audio)).toBe(true);
	});

	it('passes the requested emotion on, scaled by its strength, and reports it back', async () => {
		const { data } = await call({ url: `/api/a2f?rate=${RATE}&emotion=joy&emotionStrength=0.5` });
		const sent = worker.calls[0].body.emotion;
		expect(sent.joy).toBeGreaterThan(0);
		expect(sent.joy).toBeLessThanOrEqual(0.5);
		expect(data.animation.emotion.dominant).toBe('joy');
		expect(data.animation.emotion.names).toContain('joy');
	});

	it('also rescues a hosted track that fails validation', async () => {
		hosted.impl = async () => ({ fps: 30, blendShapeNames: ['JawOpen'], frames: [], durationSec: 1 });
		const { data } = await call();
		expect(data.animation.source).toBe('selfhost');
		expect(data.animation.rescuedFrom).toMatchObject({ reason: 'malformed_track', code: 'malformed_track' });
	});

	it('falls back to the amplitude track, naming both failures, when ours fails too', async () => {
		worker.status = 503;
		worker.body = { error: 'warming_up' };
		const { res, status, data } = await call();
		expect(status).toBe(200);
		expect(res.headers['x-a2f-source']).toBe('fallback');
		expect(data.animation.fallback).toEqual({
			reason: 'provider_failed',
			code: 'provider_unreachable',
			selfhost: { code: 'provider_unreachable' },
		});
	});

	it('answers the hosted error, as before, when the caller opts out of the fallback and ours fails', async () => {
		worker.status = 500;
		worker.body = { error: 'cuda_error' };
		const { status, data } = await call({ url: `/api/a2f?rate=${RATE}&fallback=0` });
		expect(status).toBe(502);
		expect(data.error).toBe('provider_unreachable');
	});

	it('never calls ours when the hosted lane answers', async () => {
		hosted.impl = async () => ({ ...workerAnswer(), blendShapeNames: HOSTED_A2F_NAMES, frames: workerAnswer().frames.map((f) => ({ t: f.t, w: HOSTED_A2F_NAMES.map(() => 0.2) })) });
		const { res, data } = await call();
		expect(data.animation.source).toBe('nvidia');
		expect(res.headers['x-a2f-source']).toBe('nvidia');
		expect(worker.calls).toHaveLength(0);
	});
});

describe('the hosted lane is marked down: hosted is not attempted', () => {
	it('goes straight to our service while the hosted breaker is open', async () => {
		for (let i = 0; i < 3; i++) a2fBreaker.failure('provider_unreachable');
		expect(a2fBreaker.allow()).toBe(false);
		const { res, data } = await call();
		expect(hosted.calls).toHaveLength(0);
		expect(worker.calls).toHaveLength(1);
		expect(res.headers['x-a2f-source']).toBe('selfhost');
		expect(data.animation.rescuedFrom).toMatchObject({ reason: 'breaker_open', code: 'provider_unreachable' });
	});

	it('goes straight to our service when the hosted lane has no key at all', async () => {
		delete process.env.NVIDIA_API_KEY;
		const { status, data } = await call();
		expect(status).toBe(200);
		expect(hosted.calls).toHaveLength(0);
		expect(data.animation.source).toBe('selfhost');
		expect(data.animation.rescuedFrom).toMatchObject({ reason: 'not_configured' });
	});

	it('stops calling ours too after it keeps failing, and says so', async () => {
		worker.status = 503;
		worker.body = { error: 'warming_up' };
		for (let i = 0; i < 3; i++) await call();
		expect(worker.calls).toHaveLength(3);
		const { data } = await call();
		expect(worker.calls).toHaveLength(3);
		expect(data.animation.fallback.selfhost).toEqual({ code: 'breaker_open' });
	});
});

describe('with A2F_SELFHOST_URL unset, /api/a2f behaves exactly as before', () => {
	beforeEach(() => {
		delete process.env.A2F_SELFHOST_URL;
		delete process.env.A2F_SELFHOST_KEY;
	});

	it('answers the amplitude fallback on a hosted failure and never calls a worker', async () => {
		const { res, status, data } = await call();
		expect(status).toBe(200);
		expect(res.headers['x-a2f-source']).toBe('fallback');
		expect(data.animation.fallback).toEqual({ reason: 'provider_failed', code: 'provider_unreachable' });
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('answers the breaker-open fallback with the same fields as before', async () => {
		for (let i = 0; i < 3; i++) a2fBreaker.failure('timeout');
		const { data } = await call();
		expect(hosted.calls).toHaveLength(0);
		expect(Object.keys(data.animation.fallback).sort()).toEqual(['code', 'reason', 'retryAfterSec']);
		expect(data.animation.fallback).toMatchObject({ reason: 'breaker_open', code: 'timeout' });
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('answers the malformed-track fallback with the same fields as before', async () => {
		hosted.impl = async () => ({ fps: 30, blendShapeNames: ['JawOpen'], frames: [], durationSec: 1 });
		const { data } = await call();
		expect(Object.keys(data.animation.fallback).sort()).toEqual(['code', 'message', 'reason']);
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('still refuses with 503 not_configured when there is no NVIDIA key', async () => {
		delete process.env.NVIDIA_API_KEY;
		const { status, data } = await call();
		expect(status).toBe(503);
		expect(data.error).toBe('not_configured');
	});

	it('sends the hosted lane the same request it always got', async () => {
		await call({ url: `/api/a2f?rate=${RATE}&emotion=joy` });
		expect(hosted.calls).toHaveLength(1);
		expect(Object.keys(hosted.calls[0]).sort()).toEqual(['emotion', 'pcm', 'sampleRateHz', 'timeoutMs']);
		expect(hosted.calls[0].sampleRateHz).toBe(16000);
	});

	it('keeps the capability answer free of any self-hosted field', async () => {
		const { data } = await call({ method: 'GET', url: '/api/a2f', body: null, type: undefined });
		expect(data).not.toHaveProperty('selfhost');
		expect(data.configured).toBe(true);
	});
});

describe('capability probe with the worker configured', () => {
	it('reports the self-hosted lane and its breaker', async () => {
		const { data } = await call({ method: 'GET', url: '/api/a2f', body: null, type: undefined });
		expect(data.selfhost).toMatchObject({ configured: true, model: 'audio2face-3d-v2.3.1-james' });
		expect(data.selfhost.breaker.state).toBe('closed');
		// The probe never wakes the GPU worker (min instances 0, no keep-warm).
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});
});

// Server-sent events from the streamed path, parsed back into { type, data }.
async function stream(body) {
	const chunks = [];
	const res = {
		statusCode: 200,
		headers: {},
		writableEnded: false,
		headersSent: false,
		setHeader(n, v) {
			this.headers[String(n).toLowerCase()] = v;
		},
		getHeader(n) {
			return this.headers[String(n).toLowerCase()];
		},
		writeHead(status, headers) {
			this.statusCode = status;
			Object.assign(this.headers, headers);
			this.headersSent = true;
		},
		flushHeaders() {},
		on() {},
		write(c) {
			chunks.push(String(c));
		},
		end(c) {
			if (c) chunks.push(String(c));
			this.writableEnded = true;
		},
	};
	await handler(makeReq({ url: '/api/a2f', body: Buffer.from(JSON.stringify(body)), type: 'application/json' }), res);
	return chunks
		.join('')
		.split('\n\n')
		.filter(Boolean)
		.map((block) => {
			const type = /^event: (.+)$/m.exec(block)?.[1];
			const data = /^data: (.+)$/m.exec(block)?.[1];
			return { type, data: data ? JSON.parse(data) : null };
		});
}

describe('the streamed digital-human line', () => {
	it('animates from our worker when the hosted session fails, and still records the hosted failure', async () => {
		const events = await stream({ text: 'Hello there.', stream: true });
		const types = events.map((e) => e.type);
		expect(hosted.sessions).toBe(1);
		expect(types).not.toContain('degraded');
		expect(events.find((e) => e.type === 'header').data).toMatchObject({ source: 'selfhost', fps: 30 });
		expect(events.find((e) => e.type === 'header').data.blendShapeNames).toEqual(HOSTED_A2F_NAMES);
		const done = events.find((e) => e.type === 'done').data;
		expect(done).toMatchObject({ lane: 'selfhost', hostedFailed: 'provider_unreachable', degraded: null });
		// A rescued line is not a healthy hosted line.
		expect(a2fBreaker.state().failures).toBe(1);
		expect(worker.calls).toHaveLength(1);
	});

	it('skips the hosted session entirely while its breaker is open', async () => {
		for (let i = 0; i < 3; i++) a2fBreaker.failure('provider_unreachable');
		const events = await stream({ text: 'Hello there.', stream: true });
		expect(hosted.sessions).toBe(0);
		expect(events.map((e) => e.type)).not.toContain('degraded');
		expect(events.find((e) => e.type === 'done').data).toMatchObject({ lane: 'selfhost', hostedFailed: 'skipped' });
	});

	it('degrades exactly as before when the variable is unset', async () => {
		delete process.env.A2F_SELFHOST_URL;
		const events = await stream({ text: 'Hello there.', stream: true });
		const degraded = events.filter((e) => e.type === 'degraded');
		expect(degraded).toHaveLength(1);
		expect(degraded[0].data).toEqual({ stage: 'a2f', code: 'provider_unreachable', message: '14 UNAVAILABLE: no healthy upstream' });
		const done = events.find((e) => e.type === 'done').data;
		expect(done).not.toHaveProperty('lane');
		expect(done.degraded).toBe('provider_unreachable');
		expect(globalThis.fetch).not.toHaveBeenCalled();
	});

	it('does not call our worker for a line the caller asked not to animate', async () => {
		const events = await stream({ text: 'Hello there.', stream: true, animate: false });
		expect(worker.calls).toHaveLength(0);
		expect(events.find((e) => e.type === 'degraded').data.code).toBe('skipped');
	});
});
