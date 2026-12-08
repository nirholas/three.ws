/**
 * Kimodo behind the current motion engine (work order 872, api/forge-motion.js).
 *
 * The current engine (workers/model-text2motion) serves every motion request.
 * Kimodo (workers/model-kimodo) is taken only when that engine has failed for
 * the request: its submit errors, or its job ends failed on a poll. With
 * GCP_KIMODO_URL unset the path does not exist and the endpoint answers exactly
 * as it did before Kimodo was wired.
 *
 * Real handler, real GCP provider, real quality gate and clip conversion: only
 * the network is stubbed, one fake worker per Cloud Run URL. Kimodo's clip is
 * tests/fixtures/kimodo-soma-walk-clip.json, the current engine's real walk
 * carried on Kimodo's SOMA skeleton through the Kimodo worker's own converter
 * (scripts/kimodo-soma-fixture.py).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (name) => JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures', name), 'utf8'));
const KIMODO_CLIP = fixture('kimodo-soma-walk-clip.json');
const KIMODO_DANCE = fixture('kimodo-soma-dance-clip.json');
const T2M_CLIP = fixture('text2motion-walk-clip.json');

const auth = { user: { id: 'user-kimodo-test' } };
vi.mock('../api/_lib/auth.js', async (orig) => ({
	...(await orig()),
	getRequestUser: async () => auth.user,
	getSessionUser: async () => auth.user,
}));

const refunds = [];
vi.mock('../api/_lib/rate-limit.js', async (orig) => ({
	...(await orig()),
	limits: new Proxy(
		{},
		{
			get: (_, name) => async (key) => {
				if (String(name).endsWith('Refund')) refunds.push({ name, key });
				return { success: true, reset: Date.now() + 1000 };
			},
		},
	),
	clientIp: () => '203.0.113.9',
	refundUnlessServed: () => {},
}));

const { default: handler } = await import('../api/forge-motion.js');
const { gateMotionClip } = await import('../api/_lib/motion-quality.js');
const { maxUprightGap } = await import('../api/_lib/motion-seed.js');

const T2M_URL = 'https://model-text2motion-test.a.run.app';
const KIMODO_URL = 'https://model-kimodo-test.a.run.app';
const KEY = 'worker-key-test';

function call({ body, url = '/api/forge-motion', method = 'POST' } = {}) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			headers: {},
			headersSent: false,
			setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
			getHeader(k) { return this.headers[k.toLowerCase()]; },
			removeHeader(k) { delete this.headers[k.toLowerCase()]; },
			writeHead(c, h) { this.statusCode = c; Object.entries(h || {}).forEach(([k, v]) => this.setHeader(k, v)); return this; },
			write() { return true; },
			end(b) {
				this.headersSent = true;
				let parsed = null;
				try { parsed = b ? JSON.parse(String(b)) : null; } catch { parsed = null; }
				resolve({ status: this.statusCode, body: parsed, raw: b ? String(b) : '', headers: this.headers });
			},
		};
		Promise.resolve(
			handler(
				{
					method,
					url,
					headers: { host: 'three.ws', origin: 'https://three.ws', 'content-type': 'application/json' },
					body,
					socket: { remoteAddress: '203.0.113.9' },
				},
				res,
			),
		).then(() => { if (!res.headersSent) resolve({ status: res.statusCode, body: null, raw: '', headers: res.headers }); });
	});
}

const poll = (jobId) => call({ method: 'GET', url: `/api/forge-motion?job=${encodeURIComponent(jobId)}` });

// One fake worker per URL, speaking the shared /infer + /tasks contract.
// `t2m` decides how the current engine behaves; Kimodo always answers.
let t2m;
let t2mTask = 0;
let kimodoTask = 0;
let requests;
let kimodoTasks;
const jsonResponse = (status, body) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeNetwork(url, init = {}) {
	const u = String(url);
	requests.push({ url: u, method: init.method || 'GET', headers: init.headers, body: init.body });
	if (u === `${T2M_URL}/infer`) {
		if (t2m.submit === 'down') return jsonResponse(503, { detail: 'Service Unavailable' });
		t2mTask += 1;
		return jsonResponse(202, { task_id: `t2m-task-${t2mTask}`, status: 'queued' });
	}
	if (u.startsWith(`${T2M_URL}/tasks/`)) {
		const id = decodeURIComponent(u.slice(`${T2M_URL}/tasks/`.length));
		if (t2m.poll === 'failed') return jsonResponse(200, { task_id: id, status: 'failed', error: 'CUDA out of memory' });
		if (t2m.poll === 'running') return jsonResponse(200, { task_id: id, status: 'running' });
		return jsonResponse(200, {
			task_id: id,
			status: 'done',
			result_url: `https://storage.googleapis.com/clips/motion-clips/mdm/${id}.json`,
			frames: 30,
			fps: 30,
		});
	}
	if (u === `${KIMODO_URL}/infer`) {
		const body = JSON.parse(init.body);
		kimodoTask += 1;
		const id = body.job_id || `kimodo-task-${kimodoTask}`;
		kimodoTasks.set(id, body);
		return jsonResponse(202, { task_id: id, status: 'queued' });
	}
	if (u.startsWith(`${KIMODO_URL}/tasks/`)) {
		const id = decodeURIComponent(u.slice(`${KIMODO_URL}/tasks/`.length));
		if (!kimodoTasks.has(id)) return jsonResponse(404, { detail: 'task not found' });
		return jsonResponse(200, {
			task_id: id,
			status: 'done',
			model: 'kimodo',
			result_url: `https://storage.googleapis.com/clips/motion-clips/kimodo/${id}.json`,
			frames: 59,
			fps: 15,
		});
	}
	if (u.includes('/motion-clips/kimodo/')) return jsonResponse(200, KIMODO_CLIP);
	if (u.includes('/motion-clips/mdm/')) return jsonResponse(200, T2M_CLIP);
	throw new Error(`unexpected request ${u}`);
}

beforeEach(() => {
	t2m = { submit: 'ok', poll: 'done' };
	requests = [];
	kimodoTasks = new Map();
	refunds.length = 0;
	vi.stubGlobal('fetch', vi.fn(async (url, init) => fakeNetwork(url, init)));
	process.env.GCP_RECONSTRUCTION_KEY = KEY;
	process.env.GCP_TEXT2MOTION_URL = T2M_URL;
	delete process.env.GCP_KIMODO_URL;
});

afterEach(() => {
	vi.unstubAllGlobals();
	delete process.env.GCP_TEXT2MOTION_URL;
	delete process.env.GCP_KIMODO_URL;
});

const t2mSubmits = () => requests.filter((r) => r.url === `${T2M_URL}/infer`);
const kimodoRequests = () => requests.filter((r) => r.url.startsWith(KIMODO_URL));

describe('the request to the current engine', () => {
	it('is byte-for-byte the same with GCP_KIMODO_URL unset and set', async () => {
		const prompt = { prompt: 'a person walks forward', duration_seconds: 4, fps: 30 };
		await call({ body: prompt });
		process.env.GCP_KIMODO_URL = KIMODO_URL;
		await call({ body: prompt });
		const [unset, set] = t2mSubmits();
		expect(unset.body).toBe('{"prompt":"a person walks forward","duration_seconds":4,"fps":30}');
		expect(set.body).toBe(unset.body);
		expect(set.method).toBe(unset.method);
		// Every request carries its own W3C trace id; everything else is identical.
		const fixed = (h) => JSON.stringify({ ...h, traceparent: /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/.test(h.traceparent) });
		expect(fixed(set.headers)).toBe(fixed(unset.headers));
		expect(Object.keys(set.headers)).toEqual(['authorization', 'content-type', 'traceparent']);
		expect(set.headers.authorization).toBe(`Bearer ${KEY}`);
		expect(kimodoRequests()).toEqual([]);
	});

	it('is the only request when the current engine succeeds, and its clip is served as before', async () => {
		process.env.GCP_KIMODO_URL = KIMODO_URL;
		const start = await call({ body: { prompt: 'a person walks forward' } });
		expect(start.status).toBe(202);
		expect(start.body.engine).toBeUndefined();
		const done = await poll(start.body.job_id);
		expect(done.body.status).toBe('done');
		expect(done.body.clip_url).toContain('/motion-clips/mdm/');
		expect(done.body.clip.tracks.length).toBeGreaterThan(20);
		expect(done.body.engine).toBeUndefined();
		expect(kimodoRequests()).toEqual([]);
	});
});

describe('with GCP_KIMODO_URL unset the Kimodo path does not exist', () => {
	it('a failed submit answers exactly as before, and nothing reaches any other worker', async () => {
		t2m.submit = 'down';
		const res = await call({ body: { prompt: 'a person walks forward' } });
		expect(res.status).toBe(503);
		expect(res.body.error).toBe('motion_worker_unavailable');
		expect(requests.every((r) => r.url.startsWith(T2M_URL))).toBe(true);
	});

	it('a job id is the provider envelope itself, and a failed job is failed, refunded, with no second engine', async () => {
		t2m.poll = 'failed';
		const start = await call({ body: { prompt: 'a person walks forward' } });
		expect(start.status).toBe(202);
		const envelope = JSON.parse(Buffer.from(start.body.job_id, 'base64url').toString('utf8'));
		expect(envelope).toEqual({ mode: 'text2motion', taskId: `t2m-task-${t2mTask}`, baseUrl: T2M_URL, resultKey: 'result_url' });
		expect(Object.keys(start.body)).toEqual(['job_id', 'status', 'eta_seconds', 'note']);
		const res = await poll(start.body.job_id);
		expect(res.body).toEqual({
			job_id: start.body.job_id,
			status: 'failed',
			clip_url: null,
			clip: null,
			frames: null,
			fps: null,
			error: 'CUDA out of memory',
		});
		expect(refunds).toHaveLength(1);
		expect(requests.every((r) => r.url.startsWith(T2M_URL))).toBe(true);
	});

	it('a Kimodo job id is refused rather than polled', async () => {
		const forged = Buffer.from(
			JSON.stringify({ mode: 'text2motion_kimodo', taskId: 'x', baseUrl: KIMODO_URL, resultKey: 'result_url' }),
		).toString('base64url');
		const res = await poll(forged);
		expect(res.body.status).toBe('failed');
		expect(kimodoRequests()).toEqual([]);
	});
});

describe('with GCP_KIMODO_URL set, Kimodo answers when the current engine fails', () => {
	beforeEach(() => {
		process.env.GCP_KIMODO_URL = KIMODO_URL;
	});

	it('current engine errors at submit, Kimodo answers and the clip passes the existing quality checks', async () => {
		t2m.submit = 'down';
		const start = await call({ body: { prompt: 'a person walks forward', duration_seconds: 4, fps: 15 } });
		expect(start.status).toBe(202);
		expect(start.body.engine).toBe('kimodo');
		expect(t2mSubmits()).toHaveLength(1);
		const [kimodoSubmit] = kimodoRequests();
		expect(JSON.parse(kimodoSubmit.body)).toEqual({ prompt: 'a person walks forward', duration_seconds: 4, fps: 15 });

		const done = await poll(start.body.job_id);
		expect(done.status).toBe(200);
		expect(done.body.status).toBe('done');
		expect(done.body.engine).toBe('kimodo');
		expect(done.body.clip_url).toContain('/motion-clips/kimodo/');
		// The clip Kimodo served passes the gate the library holds every clip to,
		// and the endpoint says so.
		expect(gateMotionClip(KIMODO_CLIP).pass).toBe(true);
		expect(done.body.quality).toMatchObject({ pass: true, reasons: [] });
		// Converted into the library basis, ready to retarget and play.
		expect(done.body.clip.tracks.filter((t) => t.name.endsWith('.quaternion')).length).toBeGreaterThanOrEqual(20);
		expect(done.body.clip.tracks.some((t) => t.name === 'Hips.position')).toBe(true);
		expect(refunds).toEqual([]);
	});

	it('current engine fails on a poll, Kimodo takes the job over and the charge moves with it', async () => {
		t2m.poll = 'failed';
		const start = await call({ body: { prompt: 'a person waves hello', duration_seconds: 3, fps: 30 } });
		expect(start.status).toBe(202);
		expect(start.body.engine).toBeUndefined();

		const handover = await poll(start.body.job_id);
		expect(handover.body.status).toBe('queued');
		expect(handover.body.engine).toBe('kimodo');
		expect(handover.body.job_id).not.toBe(start.body.job_id);
		expect(handover.body.error).toBeNull();
		const [kimodoSubmit] = kimodoRequests();
		const sent = JSON.parse(kimodoSubmit.body);
		expect(sent).toMatchObject({ prompt: 'a person waves hello', duration_seconds: 3, fps: 30 });
		expect(sent.job_id).toMatch(/^kimodo-fb-[0-9a-f]{32}$/);
		// The failure did not refund: the generation is still being delivered.
		expect(refunds).toEqual([]);

		// Polling the old id again lands on the same Kimodo job, never a second one.
		const again = await poll(start.body.job_id);
		expect(again.body.job_id).toBe(handover.body.job_id);
		expect(new Set(kimodoRequests().filter((r) => r.url.endsWith('/infer')).map((r) => JSON.parse(r.body).job_id)).size).toBe(1);

		const done = await poll(handover.body.job_id);
		expect(done.body.status).toBe('done');
		expect(done.body.engine).toBe('kimodo');
		expect(done.body.quality.pass).toBe(true);
		expect(done.body.clip.tracks.length).toBeGreaterThan(20);
	});

	it('a Kimodo clip that fails the quality gate is failed and refunded, never played', async () => {
		t2m.submit = 'down';
		const still = structuredClone(KIMODO_CLIP);
		for (const track of still.tracks) {
			const width = track.values.length / track.times.length;
			const first = track.values.slice(0, width);
			track.values = track.times.flatMap(() => first);
		}
		const original = fakeNetwork;
		vi.stubGlobal('fetch', vi.fn(async (url, init) =>
			String(url).includes('/motion-clips/kimodo/') ? jsonResponse(200, still) : original(url, init),
		));
		const start = await call({ body: { prompt: 'a person walks forward' } });
		const res = await poll(start.body.job_id);
		expect(res.body.status).toBe('failed');
		expect(res.body.clip).toBeNull();
		expect(res.body.error).toMatch(/quality/);
		expect(res.body.quality.reasons).toContain('motion_too_still');
		expect(refunds).toHaveLength(1);
	});

	it('the gate measures the clip that plays: a dance that skates in it is refused, though the worker basis hides it', async () => {
		// The worker writes rotations against HumanML3D's raw rest directions at
		// the sampler's root height, where no foot ever reads as planted, so the
		// gate run on that clip sees no sliding at all. The clip a visitor gets is
		// libraryReadyClip's, rebased and grounded, and on it this real hip-hop
		// dance skates half a metre on its planted feet. The dance is the current
		// engine's own clip, carried through Kimodo's SOMA skeleton.
		t2m.submit = 'down';
		const raw = gateMotionClip(KIMODO_DANCE);
		expect(raw.pass).toBe(true);
		expect(raw.metrics.plantedFrames).toBe(0);
		const original = fakeNetwork;
		vi.stubGlobal('fetch', vi.fn(async (url, init) =>
			String(url).includes('/motion-clips/kimodo/') ? jsonResponse(200, KIMODO_DANCE) : original(url, init),
		));
		const start = await call({ body: { prompt: 'a dancer performs a bouncing hip-hop groove' } });
		const res = await poll(start.body.job_id);
		expect(res.body.status).toBe('failed');
		expect(res.body.clip).toBeNull();
		expect(res.body.quality.reasons).toContain('foot_slide');
		expect(refunds).toHaveLength(1);
	});

	it('a walk that passes is served as measured, standing on the floor', async () => {
		t2m.submit = 'down';
		const start = await call({ body: { prompt: 'a person walks forward' } });
		const res = await poll(start.body.job_id);
		expect(res.body.status).toBe('done');
		expect(res.body.quality).toMatchObject({ pass: true, reasons: [] });
		const served = { ...res.body.clip, userData: JSON.parse(res.body.clip.userData) };
		const verdict = gateMotionClip(served);
		expect(verdict.pass).toBe(true);
		expect(verdict.metrics.plantedFrames).toBeGreaterThan(0);
		expect(maxUprightGap(served)).toBeGreaterThan(1.2);
		expect(refunds).toEqual([]);
	});

	it('a Kimodo clip that plays upside down is failed and refunded, never played', async () => {
		// The same walk turned over at the hips: every frame is a plausible walk
		// for every other rule, with the head 1.4 m below the feet.
		t2m.submit = 'down';
		const flipped = structuredClone(KIMODO_CLIP);
		const hips = flipped.tracks.find((t) => t.name === 'Hips.quaternion');
		for (let i = 0; i < hips.values.length; i += 4) {
			const [x, y, z, w] = hips.values.slice(i, i + 4);
			hips.values.splice(i, 4, -y, x, w, -z);
		}
		const original = fakeNetwork;
		vi.stubGlobal('fetch', vi.fn(async (url, init) =>
			String(url).includes('/motion-clips/kimodo/') ? jsonResponse(200, flipped) : original(url, init),
		));
		const start = await call({ body: { prompt: 'a person walks forward' } });
		const res = await poll(start.body.job_id);
		expect(res.body.status).toBe('failed');
		expect(res.body.clip).toBeNull();
		expect(res.body.quality.reasons).toContain('upside_down');
		expect(refunds).toHaveLength(1);
	});

	it('a forged fallback id is refused, and nothing is sent to Kimodo', async () => {
		t2m.poll = 'failed';
		const start = await call({ body: { prompt: 'a person walks forward' } });
		const payload = JSON.parse(Buffer.from(start.body.job_id.slice(4), 'base64url').toString('utf8'));
		payload.p = 'a different prompt nobody paid for';
		const forged = `kf1-${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
		const res = await poll(forged);
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('invalid_job');
		expect(kimodoRequests()).toEqual([]);
	});

	it('both engines down answers with the current engine\'s error', async () => {
		t2m.submit = 'down';
		const original = fakeNetwork;
		vi.stubGlobal('fetch', vi.fn(async (url, init) =>
			String(url).startsWith(KIMODO_URL) ? jsonResponse(503, { detail: 'Service Unavailable' }) : original(url, init),
		));
		const res = await call({ body: { prompt: 'a person walks forward' } });
		expect(res.status).toBe(503);
		expect(res.body.error).toBe('motion_worker_unavailable');
	});
});

describe('the motion library seeder with GCP_KIMODO_URL set', () => {
	it('still proves a wrapped job ran on the current engine, and never seeds a Kimodo clip', async () => {
		process.env.GCP_KIMODO_URL = KIMODO_URL;
		const { assertSelfHostedLane } = await import('../api/_lib/motion-seed.js');
		const { innerJobId } = await import('../api/_lib/motion-fallback.js');
		const start = await call({ body: { prompt: 'a person walks forward' } });
		expect(() => assertSelfHostedLane(start.body.job_id)).toThrow(/not a provider envelope/);
		expect(assertSelfHostedLane(innerJobId(start.body.job_id)).host).toBe('model-text2motion-test.a.run.app');
		const plain = Buffer.from(JSON.stringify({ mode: 'text2motion', taskId: 't', baseUrl: T2M_URL })).toString('base64url');
		expect(innerJobId(plain)).toBe(plain);
		const seeder = readFileSync(path.join(ROOT, 'scripts/gcp/seed-motion.mjs'), 'utf8');
		expect(seeder).toMatch(/assertSelfHostedLane\(innerJobId\(data\.job_id\)\)/);
		expect(seeder).toMatch(/data\.engine === 'kimodo'/);
	});
});
