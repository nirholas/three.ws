// Page side of on-device photo to 3D: can this device run it, and one build at a
// time in a worker that is replaced when it crashes or the visitor stops it.

import { RUNTIME_PATH } from '../forge-photo-prep/client.js';
import { resolveQuality } from './quality.js';

// The largest single weight tensor and the triplane buffers fit well inside this.
const MIN_BUFFER_BYTES = 256 * 1024 * 1024;
const MIN_MEMORY_GB = 4;

/**
 * Why a device cannot run the model, or null when it can. Pure, so the rule is
 * testable: `caps` is what detectSupport() reads from the browser.
 */
export function supportProblem(caps) {
	if (!caps.worker || !caps.offscreenCanvas) return 'browser';
	if (caps.mobile) return 'phone';
	if (!caps.gpu) return 'webgpu';
	if (!caps.adapter) return 'gpu';
	if (caps.maxBuffer < MIN_BUFFER_BYTES) return 'gpu_small';
	if (caps.deviceMemory && caps.deviceMemory < MIN_MEMORY_GB) return 'memory';
	return null;
}

export async function detectSupport(g = globalThis) {
	const gpu = g.navigator?.gpu;
	const adapter = gpu ? await gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null) : null;
	const nav = g.navigator || {};
	return supportProblem({
		worker: typeof g.Worker === 'function',
		offscreenCanvas: typeof g.OffscreenCanvas === 'function',
		gpu: Boolean(gpu),
		// A software adapter answers like a graphics card but takes many minutes.
		adapter: Boolean(adapter) && !(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter),
		// iPadOS names itself a Mac; only it has a multi-touch screen.
		mobile: /Android|iPhone|iPad|Mobile/i.test(nav.userAgent || '') || (/Macintosh/.test(nav.userAgent || '') && nav.maxTouchPoints > 1),
		maxBuffer: adapter?.limits?.maxStorageBufferBindingSize || 0,
		deviceMemory: nav.deviceMemory,
	});
}

let worker = null;
let active = null;
let nextId = 1;
// One number per cutout, so the worker knows a photo it has already worked out.
const photoIds = new WeakMap();

function finish(settle) {
	const job = active;
	active = null;
	if (job) settle(job);
}

function dropWorker() {
	worker?.terminate();
	worker = null;
}

function getWorker() {
	if (worker) return worker;
	worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
	worker.onmessage = ({ data }) => {
		if (!active || data?.id !== active.id) return;
		if (data.type === 'progress') active.onProgress?.(data);
		else if (data.type === 'result') finish((job) => job.resolve(data));
		else finish((job) => job.reject(Object.assign(new Error(data.message), { code: data.code })));
	};
	worker.onerror = (e) => {
		dropWorker();
		finish((job) => job.reject(Object.assign(new Error(e.message || 'The 3D worker stopped.'), { code: 'worker_crashed' })));
	};
	return worker;
}

/**
 * Build a GLB from a transparent cutout at a level from quality.js. Resolves
 * { glb, triangles, photoDetail, timings }; `photoDetail` says whether the
 * photo's own pixels are on the front.
 */
export function buildOnDevice(cutout, { quality, onProgress, signal } = {}) {
	return new Promise((resolve, reject) => {
		if (active) {
			reject(new Error('A model is already being built.'));
			return;
		}
		const id = nextId++;
		active = { id, resolve, reject, onProgress };
		signal?.addEventListener('abort', () => {
			if (active?.id !== id) return;
			dropWorker();
			finish((job) => job.reject(new DOMException('Stopped.', 'AbortError')));
		}, { once: true });
		if (!photoIds.has(cutout)) photoIds.set(cutout, id);
		const { resolution, texture } = resolveQuality(quality);
		getWorker().postMessage({ type: 'build', id, photo: photoIds.get(cutout), cutout, runtimePath: RUNTIME_PATH, resolution, texture });
	});
}
