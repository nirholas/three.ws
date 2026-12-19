// Turn "this box on the back view" into the UV-space mask Magic Brush paints.
//
// A critique names a fault by view and region ("back view, upper half"). The
// region retexture worker (workers/texture, /retexture_region) needs the same
// place as a mask in the model's own UV layout: white where it may repaint.
// This module bridges the two without a browser:
//
//   1. Read the GLB and put every triangle in world space (bind pose, the pose
//      the turntable renders).
//   2. Rebuild the turntable's camera exactly: the same framing function the
//      render page runs (avatar-render.js computeCameraFraming, full-body
//      preset, 28 degree vertical FOV, square frame) at the view's angles.
//   3. Z-buffer every triangle into a small frame, so only surface the camera
//      actually sees inside the box counts (the far side of the model and
//      anything hidden behind a nearer part stay untouched).
//   4. Rasterize the visible triangles of the material the worker paints
//      (picked exactly like glb_region.pick_target) into a UV mask, dilated a
//      few texels so the seam the worker feathers is covered.

import { computeCameraFraming, SCENE_PRESETS } from './avatar-render.js';
import { VIEW_ANGLES } from './3d-vision.js';

const FOV_DEG = 28;
const DEPTH_RES = 256;
const DEFAULT_MASK_SIZE = 1024;
const DILATE_TEXELS = 3;

/** Thrown when the box cannot become a mask (no UVs, nothing visible there). */
export class RegionMaskError extends Error {
	constructor(message, code = 'region_mask_empty') {
		super(message);
		this.code = code;
	}
}

// The worker's target primitive (glb_region.pick_target): scene order, only
// primitives with TEXCOORD_0, preferring one with a base colour texture, then
// the most vertices, then the first. Its material is the one that gets painted.
function pickTargetMaterial(doc) {
	const root = doc.getRoot();
	const scene = root.getDefaultScene() || root.listScenes()[0];
	const order = [];
	const seen = new Set();
	const walk = (node) => {
		if (seen.has(node)) return;
		seen.add(node);
		const mesh = node.getMesh();
		if (mesh && !order.includes(mesh)) order.push(mesh);
		for (const c of node.listChildren()) walk(c);
	};
	for (const n of scene ? scene.listChildren() : root.listNodes()) walk(n);
	let best = null;
	let i = 0;
	for (const mesh of order) {
		for (const prim of mesh.listPrimitives()) {
			const uv = prim.getAttribute('TEXCOORD_0');
			if (!uv) continue;
			const material = prim.getMaterial();
			const key = [material?.getBaseColorTexture() ? 1 : 0, prim.getAttribute('POSITION')?.getCount() || 0, -i++];
			if (!best || key[0] > best.key[0] || (key[0] === best.key[0] && (key[1] > best.key[1] || (key[1] === best.key[1] && key[2] > best.key[2])))) {
				best = { key, material };
			}
		}
	}
	if (!best) throw new RegionMaskError('This model has no UV map, so a region cannot be repainted on it.', 'no_uvs');
	return best.material;
}

function transformPoint(m, x, y, z) {
	return [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
}

// Column-major 4x4 product a * b.
function mul4(a, b) {
	const o = new Array(16);
	for (let c = 0; c < 4; c++) {
		for (let r = 0; r < 4; r++) {
			o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
		}
	}
	return o;
}

// One matrix per joint, jointWorld * inverseBind, which is what three.js
// skins with. A packed (gltfpack) model folds its position dequantization into
// the inverse bind matrices, so a skinned mesh MUST go through them: its node
// transform alone puts it in the wrong place and the wrong size.
function skinMatrices(skin) {
	const joints = skin.listJoints();
	const ibm = skin.getInverseBindMatrices();
	const el = new Array(16);
	return joints.map((j, i) => {
		if (ibm) ibm.getElement(i, el);
		return mul4(j.getWorldMatrix(), ibm ? [...el] : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
	});
}

// World-space position of vertex i of a primitive: skinned through its joints
// when the node has a skin and the primitive carries weights, else through the
// node's world matrix.
function vertexWorld(prim, i, ctx) {
	ctx.pos.getElement(i, ctx.v);
	const [x, y, z] = ctx.v;
	if (!ctx.joints) return transformPoint(ctx.world, x, y, z);
	ctx.jointsAttr.getElement(i, ctx.j);
	ctx.weightsAttr.getElement(i, ctx.w);
	let ox = 0;
	let oy = 0;
	let oz = 0;
	let total = 0;
	for (let k = 0; k < 4; k++) {
		const wk = ctx.w[k];
		if (!wk) continue;
		const m = ctx.joints[ctx.j[k]];
		if (!m) continue;
		const p = transformPoint(m, x, y, z);
		ox += wk * p[0];
		oy += wk * p[1];
		oz += wk * p[2];
		total += wk;
	}
	if (total <= 0) return transformPoint(ctx.world, x, y, z);
	return [ox / total, oy / total, oz / total];
}

/** Every triangle primitive in world space: { positions: Float32Array (xyz per vertex), uvs, indices, paint }. */
export function worldTriangles(doc) {
	const target = pickTargetMaterial(doc);
	const out = [];
	for (const node of doc.getRoot().listNodes()) {
		const mesh = node.getMesh();
		if (!mesh) continue;
		const world = node.getWorldMatrix();
		const skin = node.getSkin();
		const joints = skin ? skinMatrices(skin) : null;
		for (const prim of mesh.listPrimitives()) {
			if (prim.getMode() !== 4) continue;
			const pos = prim.getAttribute('POSITION');
			if (!pos) continue;
			const n = pos.getCount();
			const positions = new Float32Array(n * 3);
			const jointsAttr = prim.getAttribute('JOINTS_0');
			const weightsAttr = prim.getAttribute('WEIGHTS_0');
			const ctx = {
				pos,
				world,
				joints: joints && jointsAttr && weightsAttr ? joints : null,
				jointsAttr,
				weightsAttr,
				v: [0, 0, 0],
				j: [0, 0, 0, 0],
				w: [0, 0, 0, 0],
			};
			for (let i = 0; i < n; i++) {
				const w = vertexWorld(prim, i, ctx);
				positions[i * 3] = w[0];
				positions[i * 3 + 1] = w[1];
				positions[i * 3 + 2] = w[2];
			}
			const idx = prim.getIndices();
			const indices = idx ? Uint32Array.from(idx.getArray()) : Uint32Array.from({ length: n }, (_, i) => i);
			const uvAttr = prim.getAttribute('TEXCOORD_0');
			let uvs = null;
			if (uvAttr) {
				uvs = new Float32Array(uvAttr.getCount() * 2);
				const t = [0, 0];
				for (let i = 0; i < uvAttr.getCount(); i++) {
					uvAttr.getElement(i, t);
					uvs[i * 2] = t[0];
					uvs[i * 2 + 1] = t[1];
				}
			}
			const material = prim.getMaterial();
			out.push({ positions, uvs, indices, paint: Boolean(uvs) && material === target, doubleSided: Boolean(material?.getDoubleSided()) });
		}
	}
	return out;
}

/** The turntable camera for `view` over these primitives: a world-to-clip projector. PURE. */
export function viewProjector(prims, view) {
	const orbit = VIEW_ANGLES[view];
	if (!orbit) throw new RegionMaskError(`Unknown view "${view}".`, 'bad_view');
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (const p of prims) {
		for (let i = 0; i < p.positions.length; i += 3) {
			for (let k = 0; k < 3; k++) {
				const c = p.positions[i + k];
				if (c < min[k]) min[k] = c;
				if (c > max[k]) max[k] = c;
			}
		}
	}
	if (!Number.isFinite(min[0])) throw new RegionMaskError('This model has no geometry to project.', 'no_geometry');
	const box = { min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] } };
	const { position: eye, target } = computeCameraFraming(box, SCENE_PRESETS['full-body'], 1, FOV_DEG, orbit);
	// lookAt basis, as three.js builds it: forward from eye to target, right =
	// forward x up, true up = right x forward. A camera looking straight down
	// (never at these phi values, but guarded) would make right vanish.
	let f = [target.x - eye.x, target.y - eye.y, target.z - eye.z];
	const fl = Math.hypot(...f) || 1;
	f = f.map((c) => c / fl);
	let r = [f[1] * 0 - f[2] * 1, f[2] * 0 - f[0] * 0, f[0] * 1 - f[1] * 0];
	let rl = Math.hypot(...r);
	if (rl < 1e-6) {
		r = [1, 0, 0];
		rl = 1;
	}
	r = r.map((c) => c / rl);
	const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
	const tanHalf = Math.tan((FOV_DEG * Math.PI) / 360);
	return (x, y, z) => {
		const d = [x - eye.x, y - eye.y, z - eye.z];
		const cx = d[0] * r[0] + d[1] * r[1] + d[2] * r[2];
		const cy = d[0] * u[0] + d[1] * u[1] + d[2] * u[2];
		const depth = d[0] * f[0] + d[1] * f[1] + d[2] * f[2];
		if (depth <= 1e-6) return null;
		// Normalised frame coordinates, 0..1 with 0 at the top left like the PNG.
		return { sx: 0.5 + cx / (depth * tanHalf) / 2, sy: 0.5 - cy / (depth * tanHalf) / 2, depth };
	};
}

// Fill one triangle (screen coords in pixels, y down) calling
// plot(x, y, w0, w1, w2). With `cullBack`, a triangle facing away from the
// camera is skipped, as the renderer skips it for a single-sided material:
// glTF's front face winds counter-clockwise, which is a negative area here
// because the y axis points down.
function rasterize(ax, ay, bx, by, cx, cy, w, h, plot, cullBack = false) {
	const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
	if (Math.abs(area) < 1e-12) return;
	if (cullBack && area > 0) return;
	const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
	const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx, cx)));
	const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)));
	const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)));
	for (let y = y0; y <= y1; y++) {
		const py = y + 0.5;
		for (let x = x0; x <= x1; x++) {
			const px = x + 0.5;
			const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
			const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
			const w2 = 1 - w0 - w1;
			if (w0 < 0 || w1 < 0 || w2 < 0) continue;
			plot(x, y, w0, w1, w2);
		}
	}
}

/**
 * The triangles of the painted material visible inside `box` on `view`.
 * Returns [{ prim, tri }] (prim index into `prims`, triangle index). PURE.
 */
export function visibleTrianglesInBox(prims, view, box, { res = DEPTH_RES } = {}) {
	const project = viewProjector(prims, view);
	const depth = new Float32Array(res * res).fill(Infinity);
	const owner = new Int32Array(res * res).fill(-1);
	const ids = [];
	for (let p = 0; p < prims.length; p++) {
		const { positions, indices, doubleSided } = prims[p];
		const proj = new Array(positions.length / 3);
		for (let i = 0; i < proj.length; i++) proj[i] = project(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
		for (let t = 0; t < indices.length; t += 3) {
			const a = proj[indices[t]];
			const b = proj[indices[t + 1]];
			const c = proj[indices[t + 2]];
			if (!a || !b || !c) continue;
			const id = ids.length;
			ids.push({ prim: p, tri: t / 3 });
			rasterize(a.sx * res, a.sy * res, b.sx * res, b.sy * res, c.sx * res, c.sy * res, res, res, (x, y, w0, w1, w2) => {
				const z = w0 * a.depth + w1 * b.depth + w2 * c.depth;
				const k = y * res + x;
				if (z < depth[k]) {
					depth[k] = z;
					owner[k] = id;
				}
			}, !doubleSided);
		}
	}
	const [bx0, by0, bx1, by1] = box;
	const xs = Math.floor(bx0 * res);
	const xe = Math.ceil(bx1 * res);
	const ys = Math.floor(by0 * res);
	const ye = Math.ceil(by1 * res);
	const hit = new Set();
	for (let y = Math.max(0, ys); y < Math.min(res, ye); y++) {
		for (let x = Math.max(0, xs); x < Math.min(res, xe); x++) {
			const o = owner[y * res + x];
			if (o >= 0 && prims[ids[o].prim].paint) hit.add(o);
		}
	}
	return [...hit].map((o) => ids[o]);
}

/** Rasterize the triangles' UVs into a size x size 0/255 mask (glTF UV: v 0 is the top row). PURE. */
export function uvMask(prims, tris, size = DEFAULT_MASK_SIZE) {
	const mask = new Uint8Array(size * size);
	for (const { prim, tri } of tris) {
		const { uvs, indices } = prims[prim];
		const i0 = indices[tri * 3];
		const i1 = indices[tri * 3 + 1];
		const i2 = indices[tri * 3 + 2];
		// Repeat-wrapped UVs land back in the atlas; 0..1 (1 included, the far
		// edge) is used as is, or an edge triangle would fold onto the near edge.
		const wrap = (v) => (v >= 0 && v <= 1 ? v : v - Math.floor(v));
		const pts = [i0, i1, i2].map((i) => [wrap(uvs[i * 2]) * size, wrap(uvs[i * 2 + 1]) * size]);
		rasterize(pts[0][0], pts[0][1], pts[1][0], pts[1][1], pts[2][0], pts[2][1], size, size, (x, y) => {
			mask[y * size + x] = 255;
		});
	}
	return dilate(mask, size, DILATE_TEXELS);
}

function dilate(mask, size, r) {
	let cur = mask;
	for (let pass = 0; pass < r; pass++) {
		const next = new Uint8Array(cur);
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				if (cur[y * size + x]) continue;
				if ((x > 0 && cur[y * size + x - 1]) || (x < size - 1 && cur[y * size + x + 1]) || (y > 0 && cur[(y - 1) * size + x]) || (y < size - 1 && cur[(y + 1) * size + x])) {
					next[y * size + x] = 255;
				}
			}
		}
		cur = next;
	}
	return cur;
}

/**
 * Build the Magic Brush mask for one region of one view.
 * @param {import('@gltf-transform/core').Document} doc  the model, already read
 * @param {{ view: string, box: number[], size?: number }} region
 * @returns {Promise<{ maskB64: string, triangles: number, coverage: number }>}
 */
export async function regionMaskFromView(doc, { view, box, size = DEFAULT_MASK_SIZE }) {
	const prims = worldTriangles(doc);
	const tris = visibleTrianglesInBox(prims, view, box);
	if (!tris.length) {
		throw new RegionMaskError(`Nothing of the model's painted surface is visible in that part of the ${view} view.`);
	}
	const mask = uvMask(prims, tris, size);
	let lit = 0;
	for (let i = 0; i < mask.length; i++) if (mask[i]) lit++;
	const { default: sharp } = await import('sharp');
	const png = await sharp(Buffer.from(mask), { raw: { width: size, height: size, channels: 1 } }).toColourspace('b-w').png().toBuffer();
	return { maskB64: png.toString('base64'), triangles: tris.length, coverage: lit / mask.length };
}
