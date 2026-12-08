/**
 * The lane-health probe of our own Audio2Face-3D worker
 * (api/_lib/nvidia-lanes.js, lane `audio2face_selfhost`, worker workers/model-a2f).
 *
 * It sits beside the hosted `audio2face` lane on /api/nvidia/stats and /nvidia.
 * The probe animates real speech through the same request /api/a2f sends, so
 * an ok means the GPU, the SDK and the TensorRT engine all answered. The GPU
 * name and region are read from the worker's own answer and host, never mapped
 * by hand, and a probe that started a cold instance says so.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';

const worker = { status: 200, body: null, calls: [] };
globalThis.fetch = vi.fn(async (url, init = {}) => {
	worker.calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
	return new Response(JSON.stringify(worker.body), { status: worker.status, headers: { 'content-type': 'application/json' } });
});

const { laneById, NVIDIA_LANES, probeAudio2FaceSelfhost } = await import('../api/_lib/nvidia-lanes.js');
const { HOSTED_A2F_NAMES } = await import('../api/_lib/a2f-selfhost.js');

const HOST = 'three-ws-a2f-640161447216.europe-west4.run.app';

// "Hello there." as Magpie returns it for the probe: a 16 kHz mono s16 WAV.
function wav16k(seconds = 0.9) {
	const n = Math.round(seconds * 16000);
	const b = Buffer.alloc(44 + n * 2);
	b.write('RIFF', 0);
	b.writeUInt32LE(36 + n * 2, 4);
	b.write('WAVE', 8);
	b.write('fmt ', 12);
	b.writeUInt32LE(16, 16);
	b.writeUInt16LE(1, 20);
	b.writeUInt16LE(1, 22);
	b.writeUInt32LE(16000, 24);
	b.writeUInt32LE(32000, 28);
	b.writeUInt16LE(2, 32);
	b.writeUInt16LE(16, 34);
	b.write('data', 36);
	b.writeUInt32LE(n * 2, 40);
	for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 200 * i) / 16000)), 44 + i * 2);
	return b;
}
const synthesize = async () => ({ audio: wav16k() });

function answer({ requests = 7, seconds = 0.9 } = {}) {
	const frames = [];
	for (let i = 0; i < Math.round(seconds * 30); i++) frames.push({ t: i / 30, w: HOSTED_A2F_NAMES.map(() => 0.1) });
	return {
		ok: true,
		fps: 30,
		blendShapeNames: HOSTED_A2F_NAMES,
		frames,
		durationSec: seconds,
		model: 'audio2face-3d-v2.3.1-james',
		gpu: 'NVIDIA L4',
		tensorrt: '10.13.3',
		engine: { key: 'nvidia-l4-trt10.13.3-james-v2.3.1', source: 'bucket' },
		timings: { inferenceMs: 61, totalMs: 70 },
		instance: { requests, uptimeSec: 300 },
	};
}

beforeEach(() => {
	process.env.A2F_SELFHOST_URL = `https://${HOST}`;
	process.env.A2F_SELFHOST_KEY = 'worker-shared-key';
	worker.status = 200;
	worker.body = answer();
	worker.calls = [];
});
afterEach(() => {
	delete process.env.A2F_SELFHOST_URL;
	delete process.env.A2F_SELFHOST_KEY;
});

describe('audio2face_selfhost lane', () => {
	it('is registered beside the hosted Audio2Face lane as a GPU lane', () => {
		const ids = NVIDIA_LANES.map((l) => l.id);
		expect(ids.indexOf('audio2face_selfhost')).toBe(ids.indexOf('audio2face') + 1);
		const lane = laneById('audio2face_selfhost');
		expect(lane.kind).toBe('gpu');
		expect(lane.everyMinutes).toBe(360);
		expect(lane.model()).toBe('audio2face-3d-v2.3.1-james');
		expect(lane.technology).toMatch(/Audio2Face-3D SDK/);
		// It is not a forge backend: no job rows are joined to it.
		expect(lane.jobBackend).toBeUndefined();
	});

	it('reports unconfigured, without any network call, while A2F_SELFHOST_URL is unset', async () => {
		delete process.env.A2F_SELFHOST_URL;
		const r = await laneById('audio2face_selfhost').probe();
		expect(r.status).toBe('unconfigured');
		expect(worker.calls).toHaveLength(0);
	});

	it('times one real animate call and reads the GPU and region from the worker', async () => {
		const r = await probeAudio2FaceSelfhost({ synthesize });
		expect(r).toMatchObject({
			status: 'ok',
			model: 'audio2face-3d-v2.3.1-james',
			gpu_name: 'NVIDIA L4',
			worker_host: HOST,
			region: 'europe-west4',
			detail: null,
		});
		expect(Number.isFinite(r.latency_ms)).toBe(true);
		expect(worker.calls).toHaveLength(1);
		expect(worker.calls[0].url).toBe(`https://${HOST}/animate`);
		expect(worker.calls[0].init.headers.authorization).toBe('Bearer worker-shared-key');
		// The probe's 0.9 s of speech, as 16 kHz samples.
		expect(Buffer.from(worker.calls[0].body.audio, 'base64').length).toBe(0.9 * 16000 * 2);
	});

	it('says when the probe paid for a cold start', async () => {
		worker.body = answer({ requests: 1 });
		const r = await probeAudio2FaceSelfhost({ synthesize });
		expect(r.status).toBe('ok');
		expect(r.detail).toMatch(/Cold start/);
		expect(r.detail).toMatch(/bucket/);
	});

	it('reports down with the HTTP status when the worker fails', async () => {
		worker.status = 503;
		worker.body = { error: 'engine_build_failed' };
		const r = await probeAudio2FaceSelfhost({ synthesize });
		expect(r).toMatchObject({ status: 'down', http_status: 503, region: 'europe-west4' });
	});

	it('reports degraded, without calling the worker, when the speech input cannot be made', async () => {
		const r = await probeAudio2FaceSelfhost({
			synthesize: async () => {
				throw Object.assign(new Error('no key'), { code: 'not_configured' });
			},
		});
		expect(r.status).toBe('degraded');
		expect(worker.calls).toHaveLength(0);
	});
});
