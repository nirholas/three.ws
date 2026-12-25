/**
 * On-device photo to 3D worker. Everything heavy happens here, off the page:
 *
 *   cutout Blob ─▶ framed tensor ─▶ TripoSR triplane (WebGPU) ─▶ surface ─▶ texture ─▶ GLB
 *
 * Messages in:  { type: 'build', id, photo, cutout: Blob, runtimePath, resolution, texture }
 * Messages out: { type: 'progress', id, stage: 'download'|'start'|'shape'|'surface'|'paint', loaded?, total?, network? }
 *               { type: 'result', id, glb: ArrayBuffer, triangles, photoDetail, timings }
 *               { type: 'error', id, code, message }
 *
 * The sessions stay loaded, so a second photo skips straight to the shape, and
 * the last photo's shape is kept, so another quality level skips that too.
 */

import * as ort from 'onnxruntime-web/webgpu';
import { FEATURES, INPUT_SIZE, buildGlb, extractSurface, frameCutout, modelColors, vertexColors } from './core.js';
import { MODEL_BYTES, MODEL_FILES, loadModelFile } from './model.js';
import { paintTexture, unwrap } from './texture.js';

let sessions = null;
let lastShape = null;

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

async function shapeOf({ photo, cutout, runtimePath }, progress) {
	const image = await readCutout(cutout);
	const input = lastShape?.photo === photo ? null : frameCutout(image);
	const { triplane, decoder } = await getSessions(runtimePath, progress);
	const started = performance.now();
	if (input) {
		progress({ stage: 'shape' });
		const out = await triplane.run({ image: new ort.Tensor('float32', input, [1, 3, INPUT_SIZE, INPUT_SIZE]) });
		lastShape = { photo, planes: out.triplane.data };
	}
	return { image, decoder, planes: lastShape.planes, started };
}

async function encodeTexture({ rgba, size }) {
	const canvas = new OffscreenCanvas(size, size);
	canvas.getContext('2d').putImageData(new ImageData(rgba, size, size), 0, 0);
	const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
	return { bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: 'image/jpeg' };
}

async function build(msg, progress) {
	const t0 = performance.now();
	const { image, decoder, planes, started } = await shapeOf(msg, progress);
	const tShape = performance.now();

	progress({ stage: 'surface', loaded: 0, total: 1 });
	const decode = async (features, n) => {
		const res = await decoder.run({ features: new ort.Tensor('float32', features, [n, FEATURES]) });
		return { density: res.density.data, color: res.color.data };
	};
	const surface = await extractSurface({
		triplane: planes,
		decode,
		resolution: msg.resolution,
		onProgress: (share) => progress({ stage: 'surface', loaded: share, total: 1 }),
	});
	const tSurface = performance.now();

	progress({ stage: 'paint', loaded: 0, total: 1 });
	const colorAt = (positions, onShare) => modelColors({ triplane: planes, decode, positions, onProgress: onShare });
	const onProgress = (share) => progress({ stage: 'paint', loaded: share, total: 1 });
	const mesh = unwrap(surface, msg.texture);
	let finished;
	let photoDetail = false;
	if (mesh) {
		const picture = await paintTexture({ mesh, image, colorAt, size: msg.texture, onProgress });
		photoDetail = picture.usedPhoto;
		finished = { ...mesh, texture: await encodeTexture(picture) };
	} else {
		finished = { ...surface, colors: vertexColors(await colorAt(surface.positions, onProgress)) };
	}
	return {
		glb: buildGlb(finished),
		triangles: finished.indices.length / 3,
		photoDetail,
		timings: {
			loadMs: Math.round(started - t0),
			shapeMs: Math.round(tShape - started),
			surfaceMs: Math.round(tSurface - tShape),
			paintMs: Math.round(performance.now() - tSurface),
		},
	};
}
