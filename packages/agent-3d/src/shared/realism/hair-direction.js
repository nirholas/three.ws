/**
 * Strand direction for hair meshes.
 *
 * A Kajiya-Kay highlight needs the direction a strand runs, per vertex. Hair
 * assets almost never ship glTF tangents that follow the strands (tangents come
 * from the normal map's UV frame, and hair cards usually have no normal map), so
 * the direction is derived from the UV layout. Cards and hair caps are laid out
 * root to tip along one UV axis, and the other axis runs across the strands.
 *
 * Which axis is which is decided by a vote over the triangles:
 *
 *  1. Geometry vote (always available when the mesh has UVs). For every triangle
 *     the 3D vectors dP/du and dP/dv are computed. Hair hangs, so the axis whose
 *     3D direction is closer to vertical on the area-weighted majority of the
 *     triangles is the strand axis. The sign of the vote says whether the axis
 *     grows towards the tip (down) or the root, so the tangent always points from
 *     root to tip.
 *  2. Texture vote (used only when the geometry vote is a near tie and the
 *     alpha or colour texture can be read). Strand textures are streaks that
 *     vary little along the strand and a lot across it, so the axis with the
 *     lower mean gradient is the strand axis.
 *  3. Gravity (a mesh with no UVs, or whose UV axes are a tie that the texture
 *     cannot break, as on the shipped volumetric hair caps). The tangent is the
 *     downward direction projected onto the surface, which is the right answer
 *     for hanging hair.
 *
 * Output is a per-vertex `strandTangent` attribute in the geometry's own space
 * (so skinning transforms it with the same bone matrices as the normals), cached
 * per geometry. A mesh whose direction cannot be decided at all (no normals, no
 * positions) gets `null` and the caller keeps isotropic sheen for it.
 */

import { BufferAttribute, Vector3 } from 'three';

export const STRAND_ATTRIBUTE = 'strandTangent';

/** Below this vote margin the geometry vote is a tie and the texture is asked. */
export const TIE_MARGIN = 0.12;

const log = (...args) => globalThis.console?.debug?.('[realism:hair]', ...args);

const cache = new WeakMap(); // geometry -> result

const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _e1 = new Vector3();
const _e2 = new Vector3();
const _n = new Vector3();
const _pu = new Vector3();
const _pv = new Vector3();

function triangleCount(geometry) {
	const index = geometry.index;
	return index ? Math.floor(index.count / 3) : Math.floor(geometry.attributes.position.count / 3);
}

function vertexIndex(geometry, tri, corner) {
	const i = tri * 3 + corner;
	return geometry.index ? geometry.index.getX(i) : i;
}

/**
 * Per-triangle frame: unit dP/du and dP/dv, the triangle area and normal.
 * Returns false for a degenerate triangle or a degenerate UV mapping.
 */
function triangleFrame(geometry, tri, out) {
	const pos = geometry.attributes.position;
	const uv = geometry.attributes.uv;
	const i0 = vertexIndex(geometry, tri, 0);
	const i1 = vertexIndex(geometry, tri, 1);
	const i2 = vertexIndex(geometry, tri, 2);
	_a.fromBufferAttribute(pos, i0);
	_b.fromBufferAttribute(pos, i1);
	_c.fromBufferAttribute(pos, i2);
	_e1.subVectors(_b, _a);
	_e2.subVectors(_c, _a);
	_n.crossVectors(_e1, _e2);
	const area2 = _n.length();
	if (area2 < 1e-14) return false;
	out.area = area2 * 0.5;
	out.normal = _n.clone().multiplyScalar(1 / area2);
	if (!uv) return true;
	const du1 = uv.getX(i1) - uv.getX(i0);
	const dv1 = uv.getY(i1) - uv.getY(i0);
	const du2 = uv.getX(i2) - uv.getX(i0);
	const dv2 = uv.getY(i2) - uv.getY(i0);
	const det = du1 * dv2 - du2 * dv1;
	if (Math.abs(det) < 1e-14) return false;
	const r = 1 / det;
	_pu.copy(_e1).multiplyScalar(dv2 * r).addScaledVector(_e2, -dv1 * r);
	_pv.copy(_e2).multiplyScalar(du1 * r).addScaledVector(_e1, -du2 * r);
	out.pu = _pu.clone();
	out.pv = _pv.clone();
	return true;
}

/**
 * Decide which UV axis runs along the strands.
 *
 * @param {import('three').BufferGeometry} geometry
 * @param {{ up?: Vector3 }} [opts] `up` in geometry space (default +Y)
 * @returns {{ axis: 'u'|'v', tipSign: 1|-1, margin: number, triangles: number }|null}
 *   `tipSign` multiplies dP/d(axis) so the tangent points from root to tip.
 *   `margin` is the vote margin in [0, 1]. `null` when the mesh has no usable UVs.
 */
export function voteStrandAxis(geometry, { up = new Vector3(0, 1, 0) } = {}) {
	if (!geometry?.attributes?.position || !geometry.attributes.uv) return null;
	const tris = triangleCount(geometry);
	let scoreU = 0;
	let scoreV = 0;
	let signU = 0;
	let signV = 0;
	let used = 0;
	const f = {};
	for (let t = 0; t < tris; t++) {
		if (!triangleFrame(geometry, t, f) || !f.pu) continue;
		const lu = f.pu.length();
		const lv = f.pv.length();
		if (lu < 1e-12 || lv < 1e-12) continue;
		const cu = f.pu.dot(up) / lu;
		const cv = f.pv.dot(up) / lv;
		scoreU += f.area * Math.abs(cu);
		scoreV += f.area * Math.abs(cv);
		signU += f.area * cu;
		signV += f.area * cv;
		used++;
	}
	if (!used || scoreU + scoreV < 1e-18) return null;
	const axis = scoreV >= scoreU ? 'v' : 'u';
	const sign = axis === 'v' ? signV : signU;
	return {
		axis,
		// Increasing coordinate climbs when the signed sum is positive, so the tip
		// (down) is the other way.
		tipSign: sign > 0 ? -1 : 1,
		margin: Math.abs(scoreU - scoreV) / (scoreU + scoreV),
		triangles: used,
	};
}

/**
 * Which image axis the strands run along, from mean absolute gradients.
 *
 * @param {{ data: ArrayLike<number>, width: number, height: number }} image RGBA
 *   pixels (an ImageData-shaped object). Alpha is used when it varies, else luma.
 * @returns {{ axis: 'u'|'v', margin: number }|null}
 */
export function textureStreakAxis(image) {
	if (!image?.data || !(image.width > 2) || !(image.height > 2)) return null;
	const { data, width, height } = image;
	let alphaRange = 0;
	let lo = 255;
	let hi = 0;
	for (let i = 3; i < data.length; i += 4) {
		if (data[i] < lo) lo = data[i];
		if (data[i] > hi) hi = data[i];
	}
	alphaRange = hi - lo;
	const channel = (x, y) => {
		const i = (y * width + x) * 4;
		if (alphaRange > 32) return data[i + 3];
		return data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
	};
	let gx = 0;
	let gy = 0;
	for (let y = 0; y < height - 1; y++) {
		for (let x = 0; x < width - 1; x++) {
			const c = channel(x, y);
			gx += Math.abs(channel(x + 1, y) - c);
			gy += Math.abs(channel(x, y + 1) - c);
		}
	}
	if (gx + gy < 1e-6) return null;
	// Image x is the U axis, image y is V. A strand streak varies little along
	// itself: the axis with the smaller gradient is the strand axis.
	return { axis: gy <= gx ? 'v' : 'u', margin: Math.abs(gx - gy) / (gx + gy) };
}

/** Read a texture's pixels at low resolution, or null when that is not possible. */
export function readTexturePixels(texture, size = 64) {
	const image = texture?.image;
	if (!image || !(image.width > 0) || typeof globalThis.document === 'undefined') return null;
	try {
		const canvas = globalThis.document.createElement('canvas');
		canvas.width = size;
		canvas.height = size;
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		ctx.drawImage(image, 0, 0, size, size);
		return ctx.getImageData(0, 0, size, size);
	} catch (err) {
		log('texture not readable', err?.message || err);
		return null;
	}
}

/**
 * Build the per-vertex tangent array from a decided axis.
 *
 * @param {import('three').BufferGeometry} geometry
 * @param {{ axis: 'u'|'v'|'gravity', tipSign?: number }} decision
 * @param {Vector3} up
 * @returns {Float32Array|null}
 */
export function buildTangentArray(geometry, decision, up = new Vector3(0, 1, 0)) {
	const pos = geometry.attributes.position;
	const count = pos.count;
	const acc = new Float32Array(count * 3);
	const tris = triangleCount(geometry);
	const f = {};
	const dir = new Vector3();
	for (let t = 0; t < tris; t++) {
		if (!triangleFrame(geometry, t, f)) continue;
		if (decision.axis === 'gravity') {
			dir.copy(up).negate();
		} else {
			const src = decision.axis === 'v' ? f.pv : f.pu;
			if (!src) continue;
			dir.copy(src).multiplyScalar(decision.tipSign);
		}
		// Keep the tangent in the triangle's plane, unit length, so a long thin
		// triangle does not outweigh a short one by its edge length.
		dir.addScaledVector(f.normal, -dir.dot(f.normal));
		const len = dir.length();
		if (len < 1e-9) continue;
		dir.multiplyScalar(f.area / len);
		for (let corner = 0; corner < 3; corner++) {
			const v = vertexIndex(geometry, t, corner) * 3;
			acc[v] += dir.x;
			acc[v + 1] += dir.y;
			acc[v + 2] += dir.z;
		}
	}
	const normals = geometry.attributes.normal;
	const out = new Float32Array(count * 3);
	const t = new Vector3();
	const n = new Vector3();
	for (let i = 0; i < count; i++) {
		t.set(acc[i * 3], acc[i * 3 + 1], acc[i * 3 + 2]);
		if (normals) {
			n.fromBufferAttribute(normals, i);
			t.addScaledVector(n, -t.dot(n));
		}
		if (t.lengthSq() < 1e-18) {
			// A vertex whose triangles were all degenerate: fall back to gravity.
			t.copy(up).negate();
			if (normals) t.addScaledVector(n, -t.dot(n));
		}
		if (t.lengthSq() < 1e-18) t.set(0, -1, 0);
		t.normalize();
		out[i * 3] = t.x;
		out[i * 3 + 1] = t.y;
		out[i * 3 + 2] = t.z;
	}
	return out;
}

/**
 * Resolve and cache the strand tangents of one hair geometry.
 *
 * Adds the `strandTangent` attribute to the geometry (a no-op on later calls)
 * and returns how the direction was decided.
 *
 * @param {import('three').BufferGeometry} geometry
 * @param {{ textures?: Array<import('three').Texture|null>, name?: string, readPixels?: Function }} [opts]
 * @returns {{ source: 'uv-geometry'|'uv-texture'|'gravity', axis: string, tipSign: number, margin: number }|null}
 */
export function resolveStrandTangents(geometry, { textures = [], name = '', readPixels = readTexturePixels } = {}) {
	if (!geometry?.attributes?.position) return null;
	if (cache.has(geometry)) return cache.get(geometry);

	let result = null;
	const vote = voteStrandAxis(geometry);
	let decision = null;
	if (vote) {
		decision = { axis: vote.axis, tipSign: vote.tipSign };
		result = { source: 'uv-geometry', axis: vote.axis, tipSign: vote.tipSign, margin: vote.margin };
		if (vote.margin < TIE_MARGIN) {
			for (const tex of textures) {
				const pixels = tex ? readPixels(tex) : null;
				const streak = pixels ? textureStreakAxis(pixels) : null;
				if (streak && streak.margin >= TIE_MARGIN) {
					decision = { axis: streak.axis, tipSign: vote.tipSign };
					result = { source: 'uv-texture', axis: streak.axis, tipSign: vote.tipSign, margin: streak.margin };
					break;
				}
			}
			if (result.source === 'uv-geometry' && geometry.attributes.normal) {
				// Volumetric hair (a cap or a shell) often has a UV layout that
				// follows no strand axis at all. Neither the triangles nor the
				// texture can say which axis it is, so hang the strands.
				decision = { axis: 'gravity' };
				result = { source: 'gravity', axis: 'gravity', tipSign: 1, margin: vote.margin };
			}
		}
	} else if (geometry.attributes.normal) {
		decision = { axis: 'gravity' };
		result = { source: 'gravity', axis: 'gravity', tipSign: 1, margin: 0 };
	}

	if (!decision) {
		log(`no strand direction for "${name}", isotropic sheen only`);
		cache.set(geometry, null);
		return null;
	}
	const array = buildTangentArray(geometry, decision);
	if (!array) {
		cache.set(geometry, null);
		return null;
	}
	geometry.setAttribute(STRAND_ATTRIBUTE, new BufferAttribute(array, 3));
	log(`"${name}" strand axis ${result.axis} (${result.source}, margin ${result.margin.toFixed(2)})`);
	cache.set(geometry, result);
	return result;
}

/** Drop the cached decision (tests, and a geometry that was edited). */
export function forgetStrandTangents(geometry) {
	cache.delete(geometry);
	geometry?.deleteAttribute?.(STRAND_ATTRIBUTE);
}
