/**
 * The lane of our own reference-image engine (api/_lib/nvidia-lanes.js, lane
 * `image_selfhost`, worker workers/model-image).
 *
 * The engine scales to zero and is the last rung of the image ladder, so its
 * probe must never be what starts it: a sleeping engine is reported idle from
 * Cloud Monitoring's instance count without a request. A running one is read
 * on /health, which names the GPU and the model it loaded; the region comes
 * from the worker's own host. Unset MODEL_IMAGE_URL and the lane says so.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

process.env.DATABASE_URL ||= 'postgres://pglite.test/db';
process.env.GCP_RECONSTRUCTION_KEY = 'worker-shared-key';

const warmth = vi.hoisted(() => ({ value: true, asked: [] }));
vi.mock('../api/_lib/worker-warmth.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		isWorkerWarm: async (url) => {
			warmth.asked.push(url);
			return warmth.value;
		},
	};
});

const worker = { status: 200, body: null, calls: [] };
globalThis.fetch = vi.fn(async (url, init = {}) => {
	worker.calls.push({ url: String(url), init });
	return new Response(JSON.stringify(worker.body), { status: worker.status, headers: { 'content-type': 'application/json' } });
});

const { laneById, NVIDIA_LANES, probeImageEngine } = await import('../api/_lib/nvidia-lanes.js');

const URL_EAST4 = 'https://model-image-640161447216.us-east4.run.app';

beforeEach(() => {
	process.env.MODEL_IMAGE_URL = URL_EAST4;
	warmth.value = true;
	warmth.asked.length = 0;
	worker.status = 200;
	worker.body = { ok: true, ready: true, model: 'sana-sprint-1.6b', gpu_name: 'NVIDIA L4', load_error: null };
	worker.calls.length = 0;
});

describe('image_selfhost lane', () => {
	it('is registered as a GPU lane that shows its shadow runs', () => {
		const lane = laneById('image_selfhost');
		expect(lane).toBeTruthy();
		expect(lane.kind).toBe('gpu');
		expect(lane.shadowLane).toBe('image_selfhost_shadow');
		expect(lane.everyMinutes).toBeGreaterThanOrEqual(360);
		// Next to the hosted image rung it backs.
		const ids = NVIDIA_LANES.map((l) => l.id);
		expect(ids.indexOf('image_selfhost')).toBe(ids.indexOf('nim_flux') + 1);
	});

	it('reports unconfigured, and sends nothing, when MODEL_IMAGE_URL is unset', async () => {
		delete process.env.MODEL_IMAGE_URL;
		const r = await probeImageEngine();
		expect(r.status).toBe('unconfigured');
		expect(r.detail).toMatch(/MODEL_IMAGE_URL/);
		expect(worker.calls).toHaveLength(0);
		expect(warmth.asked).toHaveLength(0);
	});

	it('never wakes a sleeping engine: zero instances is reported idle without a request', async () => {
		warmth.value = false;
		const r = await probeImageEngine();
		expect(warmth.asked).toEqual([URL_EAST4]);
		expect(worker.calls).toHaveLength(0);
		expect(r.status).toBe('ok');
		expect(r.detail).toMatch(/scaled to zero/i);
		expect(r.latency_ms ?? null).toBeNull();
		expect(r.region).toBe('us-east4');
	});

	it('reads a running engine on /health: GPU, model, host and region', async () => {
		const r = await probeImageEngine();
		expect(worker.calls).toHaveLength(1);
		expect(worker.calls[0].url).toBe(`${URL_EAST4}/health`);
		expect(worker.calls[0].init.headers.authorization).toBe('Bearer worker-shared-key');
		expect(r).toMatchObject({
			status: 'ok',
			http_status: 200,
			model: 'sana-sprint-1.6b',
			gpu_name: 'NVIDIA L4',
			worker_host: 'model-image-640161447216.us-east4.run.app',
			region: 'us-east4',
		});
		expect(Number.isFinite(r.latency_ms)).toBe(true);
	});

	it('also reads /health when Monitoring cannot say (no project configured)', async () => {
		warmth.value = null;
		const r = await probeImageEngine();
		expect(worker.calls).toHaveLength(1);
		expect(r.status).toBe('ok');
	});

	it('is down when the engine latched a model load failure', async () => {
		worker.body = { ok: false, ready: false, model: 'sana-sprint-1.6b', gpu_name: 'NVIDIA L4', load_error: 'CUDA out of memory' };
		const r = await probeImageEngine();
		expect(r.status).toBe('down');
		expect(r.detail).toMatch(/CUDA out of memory/);
		expect(r.gpu_name).toBe('NVIDIA L4');
	});

	it('is degraded while the weights are still loading', async () => {
		worker.body = { ok: true, ready: false, model: 'sana-sprint-1.6b', gpu_name: 'NVIDIA L4', load_error: null };
		const r = await probeImageEngine();
		expect(r.status).toBe('degraded');
		expect(r.detail).toMatch(/loading/i);
	});

	it('is down on a 5xx and when the engine cannot be reached', async () => {
		worker.status = 503;
		worker.body = { detail: 'unavailable' };
		expect(await probeImageEngine()).toMatchObject({ status: 'down', http_status: 503 });

		globalThis.fetch.mockImplementationOnce(async () => {
			throw new TypeError('fetch failed');
		});
		const r = await probeImageEngine();
		expect(r.status).toBe('down');
		expect(r.detail).toMatch(/unreachable/i);
	});
});
