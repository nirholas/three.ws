// Paint the reference picture onto a shape that came back without colour.
//
// Several reconstruction lanes return geometry only (the Hunyuan3D Spaces'
// shape_generation, TripoSG, any BYOK shape endpoint), and a grey model reads as a
// failed one. Forge always holds the picture that model was built from, so the
// colour is already here: find the camera the picture was taken from, bake its
// pixels onto the surface it saw, and carry them round to the side it did not
// (src/photo-paint/pose.js and bake.js, which hold the method).
//
// It only ever touches a static model with no texture, no vertex colours and at
// most one flat material colour, and only when the shape demonstrably lines up
// with the picture (MIN_OVERLAP). Everything else is returned untouched with the
// reason. No vendor, no GPU: the cutout is the same U2-Netp model the photo check
// on /forge runs in the browser, on ONNX Runtime's WASM backend.
//
// Several seconds of pure CPU, so callers in the API process use
// paintGlbInWorker(), which runs paintGlb() on a worker thread under a deadline.

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { MODEL_SIZE, buildInputTensor, normalizeMask, detectCutout, alphaChannel } from '../../src/forge-photo-prep/core.js';
import { fitPose } from '../../src/photo-paint/pose.js';
import { bakePhoto } from '../../src/photo-paint/bake.js';

/**
 * Outline overlap (0..1) between the picture and the fitted shape below which the
 * two are clearly not the same object. Calibration and its limits:
 * src/photo-paint/README.md.
 */
export const MIN_OVERLAP = 0.82;
/** Triangles kept for painting. The texture carries the detail past this point. */
const MAX_TRIANGLES = 200_000;
const PHOTO_MAX_SIDE = 1024;
/** Wall clock allowed on the worker thread before the bare shape ships as it is. */
export const PAINT_TIMEOUT_MS = 40_000;
/** Paint jobs running at once in one process; the rest wait their turn. */
const MAX_PARALLEL = 2;

const MATTE_MODEL = Object.freeze({
	file: new URL('../../public/models/photo-prep/u2netp.309c8469.onnx', import.meta.url),
	sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8',
});

/** Why a model must not be painted, or null when it is a bare static shape. */
export function paintBlocker(doc) {
	const root = doc.getRoot();
	if (root.listAnimations().length || root.listSkins().length) return 'animated';
	const prims = root.listMeshes().flatMap((m) => m.listPrimitives());
	if (!prims.length) return 'no_geometry';
	const colors = new Set();
	for (const prim of prims) {
		if (prim.getMode() !== 4) return 'not_triangles';
		if (prim.listTargets().length) return 'animated';
		if (prim.getAttribute('COLOR_0')) return 'has_color';
		const mat = prim.getMaterial();
		if (mat?.getBaseColorTexture() || mat?.getEmissiveTexture()) return 'has_texture';
		colors.add(mat ? mat.getBaseColorFactor().map((v) => v.toFixed(2)).join() : 'none');
	}
	return colors.size > 1 ? 'has_color' : null;
}

/** Every triangle in the scene as one indexed, world-space surface. */
function collectSurface(doc) {
	const parts = [];
	let vertices = 0;
	let corners = 0;
	for (const node of doc.getRoot().listNodes()) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		for (const prim of mesh.listPrimitives()) {
			const pos = prim.getAttribute('POSITION');
			const idx = prim.getIndices();
			if (!pos) continue;
			const count = idx ? idx.getCount() : pos.getCount();
			parts.push({ pos, idx, count, m: node.getWorldMatrix() });
			vertices += pos.getCount();
			corners += count;
		}
	}
	const positions = new Float32Array(vertices * 3);
	const indices = new Uint32Array(corners);
	let base = 0;
	let at = 0;
	const p = [0, 0, 0];
	for (const { pos, idx, count, m } of parts) {
		for (let i = 0; i < pos.getCount(); i++) {
			pos.getElement(i, p);
			const o = (base + i) * 3;
			positions[o] = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
			positions[o + 1] = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
			positions[o + 2] = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
		}
		for (let i = 0; i < count; i++) indices[at + i] = base + (idx ? idx.getScalar(i) : i);
		base += pos.getCount();
		at += count;
	}
	return { positions, indices };
}

/** Weld by position (normals and UV seams split vertices the baker needs joined) and bound the size. */
async function prepareSurface({ positions, indices }) {
	const { MeshoptSimplifier } = await import('meshoptimizer');
	await MeshoptSimplifier.ready;
	const remap = new Uint32Array(positions.length / 3);
	const first = new Map();
	const kept = [];
	for (let v = 0; v < remap.length; v++) {
		const key = `${positions[v * 3]},${positions[v * 3 + 1]},${positions[v * 3 + 2]}`;
		let n = first.get(key);
		if (n === undefined) {
			n = kept.length;
			kept.push(v);
			first.set(key, n);
		}
		remap[v] = n;
	}
	const welded = new Float32Array(kept.length * 3);
	kept.forEach((v, n) => welded.set(positions.subarray(v * 3, v * 3 + 3), n * 3));
	const solid = [];
	for (let t = 0; t < indices.length; t += 3) {
		const a = remap[indices[t]];
		const b = remap[indices[t + 1]];
		const c = remap[indices[t + 2]];
		if (a !== b && b !== c && a !== c) solid.push(a, b, c);
	}
	let idx = Uint32Array.from(solid);
	if (idx.length / 3 > MAX_TRIANGLES) {
		[idx] = MeshoptSimplifier.simplify(idx, welded, 3, MAX_TRIANGLES * 3, 0.002);
	}
	// Drop vertices simplification left behind, so nothing downstream averages them in.
	const live = new Int32Array(kept.length).fill(-1);
	const out = [];
	for (let i = 0; i < idx.length; i++) {
		const v = idx[i];
		if (live[v] < 0) {
			live[v] = out.length / 3;
			out.push(welded[v * 3], welded[v * 3 + 1], welded[v * 3 + 2]);
		}
		idx[i] = live[v];
	}
	return { positions: Float32Array.from(out), indices: idx };
}

let _matte = null;
/** One matting session per thread. A failed load is not cached. */
function matteSession() {
	_matte ??= (async () => {
		const bytes = await readFile(MATTE_MODEL.file);
		const got = createHash('sha256').update(bytes).digest('hex');
		if (got !== MATTE_MODEL.sha256) throw new Error(`matte model hash mismatch: ${got.slice(0, 12)}`);
		const mod = await import('onnxruntime-web');
		const ort = mod.default ?? mod;
		ort.env.wasm.numThreads = 1;
		ort.env.logLevel = 'error';
		const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
		return { ort, session };
	})().catch((err) => {
		_matte = null;
		throw err;
	});
	return _matte;
}

/** The picture as RGBA pixels, a subject mask and its luminance. */
export async function readPhoto(image) {
	const { default: sharp } = await import('sharp');
	const { data, info } = await sharp(image)
		.rotate()
		.resize(PHOTO_MAX_SIDE, PHOTO_MAX_SIDE, { fit: 'inside', withoutEnlargement: true })
		.toColourspace('srgb')
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	const { width, height } = info;
	const small = await sharp(data, { raw: { width, height, channels: 4 } })
		.resize(MODEL_SIZE, MODEL_SIZE, { fit: 'fill' })
		.raw()
		.toBuffer();
	let mask;
	if (detectCutout(small).cutout) mask = alphaChannel(data);
	else {
		const { ort, session } = await matteSession();
		const input = new ort.Tensor('float32', buildInputTensor(small), [1, 3, MODEL_SIZE, MODEL_SIZE]);
		const result = await session.run({ [session.inputNames[0]]: input });
		const matte = normalizeMask(result[session.outputNames[0]].data);
		mask = await sharp(Buffer.from(matte.buffer), { raw: { width: MODEL_SIZE, height: MODEL_SIZE, channels: 1 } })
			.resize(width, height, { fit: 'fill', kernel: 'cubic' })
			.extractChannel(0)
			.raw()
			.toBuffer();
	}
	const gray = new Uint8Array(width * height);
	for (let i = 0; i < gray.length; i++) {
		gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
	}
	return { data, mask, gray, width, height };
}

/**
 * Paint a bare GLB from its reference picture.
 *
 * @param {Uint8Array} glb
 * @param {Uint8Array} image encoded picture (PNG, JPEG, WebP, AVIF)
 * @returns {Promise<{painted:boolean, reason:string|null, buffer:Uint8Array, stats?:object}>}
 *   `buffer` is the input when `painted` is false.
 */
export async function paintGlb(glb, image) {
	const { Document, NodeIO } = await import('@gltf-transform/core');
	const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
	const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
	const doc = await io.readBinary(glb instanceof Uint8Array ? glb : new Uint8Array(glb));
	const blocker = paintBlocker(doc);
	if (blocker) return { painted: false, reason: blocker, buffer: glb };

	const [surface, photo] = await Promise.all([prepareSurface(collectSurface(doc)), readPhoto(image)]);
	if (surface.indices.length < 12) return { painted: false, reason: 'no_geometry', buffer: glb };
	const fit = fitPose(surface, photo);
	if (!fit) return { painted: false, reason: 'no_subject', buffer: glb };
	const overlap = Number(fit.iou.toFixed(3));
	if (fit.iou < MIN_OVERLAP) return { painted: false, reason: 'shape_mismatch', buffer: glb, stats: { overlap } };

	const size = Math.max(photo.width, photo.height) > 640 ? 2048 : 1024;
	const baked = bakePhoto(surface, photo, fit, { size });
	const { default: sharp } = await import('sharp');
	const jpeg = await sharp(Buffer.from(baked.texture.data.buffer), { raw: { width: size, height: size, channels: 4 } })
		.removeAlpha()
		.jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
		.toBuffer();

	const root = doc.getRoot();
	const name = root.listMeshes()[0].getName() || 'model';
	const generator = root.getAsset().generator;
	const out = new Document();
	if (generator) out.getRoot().getAsset().generator = generator;
	const buffer = out.createBuffer();
	const accessor = (type, array) => out.createAccessor().setType(type).setArray(array).setBuffer(buffer);
	const material = out
		.createMaterial(name)
		.setBaseColorTexture(out.createTexture('baseColor').setImage(new Uint8Array(jpeg)).setMimeType('image/jpeg'))
		.setMetallicFactor(0)
		.setRoughnessFactor(0.8);
	const indices = baked.positions.length / 3 <= 65_535 ? Uint16Array.from(baked.indices) : baked.indices;
	const prim = out
		.createPrimitive()
		.setAttribute('POSITION', accessor('VEC3', baked.positions))
		.setAttribute('NORMAL', accessor('VEC3', baked.normals))
		.setAttribute('TEXCOORD_0', accessor('VEC2', baked.uvs))
		.setIndices(accessor('SCALAR', indices))
		.setMaterial(material);
	out.createScene(name).addChild(out.createNode(name).setMesh(out.createMesh(name).addPrimitive(prim)));
	return {
		painted: true,
		reason: null,
		buffer: await io.writeBinary(out),
		stats: {
			overlap,
			yaw: Math.round(((fit.pose.yaw % 360) + 360) % 360),
			pitch: Math.round(fit.pose.pitch),
			seen_share: Number(baked.stats.seenShare.toFixed(3)),
			mirrored: baked.stats.symmetric,
			texture_size: size,
			triangles: indices.length / 3,
		},
	};
}

let running = 0;
const waiting = [];
async function turn(deadline) {
	if (running < MAX_PARALLEL) {
		running++;
		return true;
	}
	return new Promise((resolve) => {
		const entry = { resolve };
		entry.timer = setTimeout(() => {
			waiting.splice(waiting.indexOf(entry), 1);
			resolve(false);
		}, Math.max(0, deadline - Date.now()));
		waiting.push(entry);
	});
}
function release() {
	const next = waiting.shift();
	if (!next) {
		running--;
		return;
	}
	clearTimeout(next.timer);
	next.resolve(true);
}

/**
 * paintGlb() on a worker thread, so a save never stalls the API's event loop.
 * Rejects when the thread fails; resolves `{ painted: false, reason: 'timeout' }`
 * when the deadline passes, waiting for a turn included.
 */
export async function paintGlbInWorker(glb, image, { timeoutMs = PAINT_TIMEOUT_MS } = {}) {
	const deadline = Date.now() + timeoutMs;
	const late = { painted: false, reason: 'timeout', buffer: glb };
	if (!(await turn(deadline))) return late;
	const worker = new Worker(new URL('./glb-photo-paint-worker.mjs', import.meta.url), {
		workerData: { glb: new Uint8Array(glb), image: new Uint8Array(image) },
	});
	let timer;
	try {
		const result = await new Promise((resolve, reject) => {
			timer = setTimeout(() => resolve(null), Math.max(1, deadline - Date.now()));
			worker.once('message', (m) => (m.error ? reject(new Error(m.error)) : resolve(m)));
			worker.once('error', reject);
			worker.once('exit', (code) => reject(new Error(`paint worker exited early (${code})`)));
		});
		if (!result) return late;
		return { ...result, buffer: result.painted ? Buffer.from(result.buffer) : glb };
	} finally {
		clearTimeout(timer);
		worker.removeAllListeners();
		worker.on('error', () => {});
		await worker.terminate();
		release();
	}
}
