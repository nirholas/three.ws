/**
 * On-device photo to 3D worker. Everything heavy happens here, off the page:
 *
 *   cutout Blob ─▶ framed tensor ─▶ TripoSR triplane (WebGPU) ─▶ surface ─▶ GLB
 *
 * Messages in:  { type: 'build', id, cutout: Blob, runtimePath, resolution }
 * Messages out: { type: 'progress', id, stage: 'download'|'start'|'shape'|'surface', loaded?, total?, network? }
 *               { type: 'result', id, glb: ArrayBuffer, triangles, timings }
 *               { type: 'error', id, code, message }
 *
 * The sessions stay loaded, so a second photo skips straight to the shape.
 */

import * as ort from 'onnxruntime-web/webgpu';
import { FEATURES, INPUT_SIZE, buildGlb, extractSurface, frameCutout } from './core.js';
import { MODEL_BYTES, MODEL_FILES, loadModelFile } from './model.js';

let sessions = null;

self.onmessage = async ({ data: msg }) => {
	if (msg?.type !== 'build') return;
	const post = (data, transfer) => self.postMessage({ id: msg.id, ...data }, transfer || []);
	try {
		const { glb, ...rest } = await build(msg, (p) => post({ type: 'progress', ...p }));
		post({ type: 'result', glb: glb.buffer, ...rest }, [glb.buffer]);
	} catch (err) {
		post({ type: 'error', code: err?.code || 'run_failed', message: err?.message || String(err) });
	}
};

function getSessions(runtimePath, progress) {
	if (!sessions) {
		sessions = loadSessions(runtimePath, progress);
		sessions.catch(() => { sessions = null; });
	}
	return sessions;
}

async function loadSessions(runtimePath, progress) {
	ort.env.wasm.wasmPaths = runtimePath;
	ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
	ort.env.logLevel = 'error';
	let loaded = 0;
	const onBytes = (n, fromCache) => {
		loaded += n;
		progress({ stage: 'download', loaded, total: MODEL_BYTES, network: !fromCache });
	};
	const graph = await loadModelFile(MODEL_FILES.graph, onBytes);
	const decoder = await loadModelFile(MODEL_FILES.decoder, onBytes);
	const weights = await loadModelFile(MODEL_FILES.weights, onBytes);
	progress({ stage: 'start' });
	// 3 is errors only: at the default, normal placement notes reach the console as errors.
	const options = { executionProviders: ['webgpu'], logSeverityLevel: 3 };
	return {
		triplane: await ort.InferenceSession.create(graph, {
			...options,
			externalData: [{ path: MODEL_FILES.weights.name, data: weights }],
		}),
		decoder: await ort.InferenceSession.create(decoder, options),
	};
}

async function readCutout(blob) {
	const bitmap = await createImageBitmap(blob);
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(bitmap, 0, 0);
	bitmap.close();
	return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

async function build({ cutout, runtimePath, resolution }, progress) {
	const t0 = performance.now();
	const input = frameCutout(await readCutout(cutout));
	const { triplane, decoder } = await getSessions(runtimePath, progress);
	const tLoaded = performance.now();

	progress({ stage: 'shape' });
	const image = new ort.Tensor('float32', input, [1, 3, INPUT_SIZE, INPUT_SIZE]);
	const out = await triplane.run({ image });
	const planes = out.triplane.data;
	const tShape = performance.now();

	progress({ stage: 'surface', loaded: 0, total: 1 });
	const decode = async (features, n) => {
		const res = await decoder.run({ features: new ort.Tensor('float32', features, [n, FEATURES]) });
		return { density: res.density.data, color: res.color.data };
	};
	const mesh = await extractSurface({
		triplane: planes,
		decode,
		resolution,
		onProgress: (share) => progress({ stage: 'surface', loaded: share, total: 1 }),
	});
	const glb = buildGlb(mesh);
	return {
		glb,
		triangles: mesh.indices.length / 3,
		timings: {
			loadMs: Math.round(tLoaded - t0),
			shapeMs: Math.round(tShape - tLoaded),
			surfaceMs: Math.round(performance.now() - tShape),
		},
	};
}
