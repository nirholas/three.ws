// Surface-sampled splat avatars: turn a skinned, textured mesh avatar into a
// Gaussian-splat payload plus a bone4 binding that is exact by construction.
//
// Every splat is sampled on one triangle of the posed, skinned surface, so its
// skin weights are the barycentric blend of that triangle's three vertex
// weights: no nearest-surface search, no binding error. Each splat is a flat
// disc lying in the surface (thin along the normal), coloured from the base
// colour texture at the interpolated UV, so the skinning runtime's rotation of
// the covariance is visible at every bend.
//
// The result renders through the same path as a scan: writeSplatAvatarGlb()
// packs it with a proxy body, Spark draws it, SplatSkinning animates it. It is
// how three.ws makes splat avatars of its own stock (non-person) avatars for
// docs, screenshots and tests, with no scan of a real person involved
// (scripts/build-splat-avatar-from-glb.mjs).
//
// Pure maths over typed arrays: no three.js scene, no DOM, so it runs in Node,
// a worker or the page.

import { quantizeTop4 } from './binding.js';

/** 3DGS zeroth-order spherical-harmonic constant: colour = 0.5 + SH_C0 * f_dc. */
export const SH_C0 = 0.28209479177387814;

const PLY_PROPERTIES = Object.freeze([
	'x', 'y', 'z', 'nx', 'ny', 'nz',
	'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity',
	'scale_0', 'scale_1', 'scale_2',
	'rot_0', 'rot_1', 'rot_2', 'rot_3',
]);

/** Deterministic PRNG, so one avatar and seed always give the same cloud. */
export function mulberry32(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Unit quaternion (w, x, y, z) that turns +Z onto the unit vector `n`.
 * The disc's thin axis is local Z, so this lays the disc in the surface.
 */
export function quatFromZTo(nx, ny, nz) {
	if (nz < -0.999999) return [0, 1, 0, 0];
	const w = 1 + nz;
	const x = -ny;
	const y = nx;
	const len = Math.hypot(w, x, y);
	return [w / len, x / len, y / len, 0];
}

/**
 * Sample splats over skinned surface parts that share one skin's joint order.
 *
 * @param {object} p
 * @param {Array<{
 *   positions: Float32Array, normals?: Float32Array|null, uvs?: Float32Array|null,
 *   index?: Uint32Array|null, joints: ArrayLike<number>, weights: ArrayLike<number>,
 *   color?: number[], sampleTexel?: ((u: number, v: number) => number[]|null)|null,
 *   alphaCutoff?: number|null, name?: string,
 * }>} p.parts posed world-space vertices with four skin joints and weights each.
 *   `color` is the sRGB RGBA factor (0..1); `sampleTexel(u, v)` returns sRGB RGBA
 *   (0..1) from the base colour texture; a sample below `alphaCutoff` is redrawn.
 * @param {number} p.count splats to produce
 * @param {number} [p.seed=1]
 * @param {number} [p.discScale=0.85] in-plane sigma as a multiple of sqrt(area / count)
 * @param {number} [p.thickness=0.12] normal-axis sigma as a fraction of the in-plane sigma
 * @param {number} [p.opacity=0.96]
 * @returns {{ count: number, centers: Float32Array, normals: Float32Array, colors: Float32Array,
 *   sigma: number, joints: Uint8Array, weights: Uint8Array, partCounts: number[], area: number }}
 */
export function sampleSkinnedSurface({ parts, count, seed = 1, discScale = 0.85, thickness = 0.12, opacity = 0.96 }) {
	if (!Array.isArray(parts) || parts.length === 0) throw new Error('surface splats: no surface parts');
	if (!(count > 0) || !Number.isInteger(count)) throw new Error('surface splats: count must be a positive integer');

	// One flat triangle table over every part, weighted by area.
	const triPart = [];
	const triVerts = [];
	const cum = [];
	let area = 0;
	parts.forEach((part, pi) => {
		const n = part.positions.length / 3;
		if (part.joints.length < n * 4 || part.weights.length < n * 4) {
			throw new Error(`surface splats: part ${part.name || pi} needs four joints and weights per vertex`);
		}
		const idx = part.index || Uint32Array.from({ length: n }, (_, i) => i);
		const P = part.positions;
		for (let t = 0; t + 2 < idx.length; t += 3) {
			const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
			const abx = P[b] - P[a], aby = P[b + 1] - P[a + 1], abz = P[b + 2] - P[a + 2];
			const acx = P[c] - P[a], acy = P[c + 1] - P[a + 1], acz = P[c + 2] - P[a + 2];
			const cx = aby * acz - abz * acy, cy = abz * acx - abx * acz, cz = abx * acy - aby * acx;
			const A = 0.5 * Math.hypot(cx, cy, cz);
			if (!(A > 0)) continue;
			area += A;
			cum.push(area);
			triPart.push(pi);
			triVerts.push(idx[t], idx[t + 1], idx[t + 2]);
		}
	});
	if (!(area > 0)) throw new Error('surface splats: the surface has zero area');

	const sigma = discScale * Math.sqrt(area / count);
	const rnd = mulberry32(seed);
	const centers = new Float32Array(count * 3);
	const normals = new Float32Array(count * 3);
	const colors = new Float32Array(count * 4);
	const joints = new Uint8Array(count * 4);
	const weights = new Uint8Array(count * 4);
	const partCounts = new Array(parts.length).fill(0);
	const map = new Map();
	const pick = (r) => {
		const target = r * area;
		let lo = 0, hi = cum.length - 1;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (cum[mid] < target) lo = mid + 1; else hi = mid;
		}
		return lo;
	};

	const maxDraws = count * 50;
	let draws = 0;
	for (let i = 0; i < count; ) {
		if (++draws > maxDraws) throw new Error('surface splats: almost every sample fell below the alpha cutoff');
		const t = pick(rnd());
		const part = parts[triPart[t]];
		let u = rnd(), v = rnd();
		if (u + v > 1) { u = 1 - u; v = 1 - v; }
		const w = 1 - u - v;
		const ia = triVerts[t * 3], ib = triVerts[t * 3 + 1], ic = triVerts[t * 3 + 2];

		let rgba = part.color || [1, 1, 1, 1];
		if (part.sampleTexel && part.uvs) {
			const U = part.uvs;
			const tu = U[ia * 2] * w + U[ib * 2] * u + U[ic * 2] * v;
			const tv = U[ia * 2 + 1] * w + U[ib * 2 + 1] * u + U[ic * 2 + 1] * v;
			const texel = part.sampleTexel(tu, tv);
			if (texel) {
				const f = part.color || [1, 1, 1, 1];
				rgba = [texel[0] * f[0], texel[1] * f[1], texel[2] * f[2], texel[3] * f[3]];
			}
		}
		if (part.alphaCutoff != null && rgba[3] < part.alphaCutoff) continue;

		const P = part.positions;
		for (let k = 0; k < 3; k++) centers[i * 3 + k] = P[ia * 3 + k] * w + P[ib * 3 + k] * u + P[ic * 3 + k] * v;

		let nx, ny, nz;
		const N = part.normals;
		if (N) {
			nx = N[ia * 3] * w + N[ib * 3] * u + N[ic * 3] * v;
			ny = N[ia * 3 + 1] * w + N[ib * 3 + 1] * u + N[ic * 3 + 1] * v;
			nz = N[ia * 3 + 2] * w + N[ib * 3 + 2] * u + N[ic * 3 + 2] * v;
		}
		let nl = N ? Math.hypot(nx, ny, nz) : 0;
		if (!(nl > 1e-8)) {
			const abx = P[ib * 3] - P[ia * 3], aby = P[ib * 3 + 1] - P[ia * 3 + 1], abz = P[ib * 3 + 2] - P[ia * 3 + 2];
			const acx = P[ic * 3] - P[ia * 3], acy = P[ic * 3 + 1] - P[ia * 3 + 1], acz = P[ic * 3 + 2] - P[ia * 3 + 2];
			nx = aby * acz - abz * acy; ny = abz * acx - abx * acz; nz = abx * acy - aby * acx;
			nl = Math.hypot(nx, ny, nz);
		}
		normals[i * 3] = nx / nl;
		normals[i * 3 + 1] = ny / nl;
		normals[i * 3 + 2] = nz / nl;
		colors.set([rgba[0], rgba[1], rgba[2], Math.min(1, rgba[3]) * opacity], i * 4);

		map.clear();
		for (const [vi, f] of [[ia, w], [ib, u], [ic, v]]) {
			for (let k = 0; k < 4; k++) {
				const wt = part.weights[vi * 4 + k] * f;
				if (wt > 0) {
					const j = part.joints[vi * 4 + k];
					map.set(j, (map.get(j) || 0) + wt);
				}
			}
		}
		quantizeTop4(map, joints, weights, i * 4);
		partCounts[triPart[t]]++;
		i++;
	}

	return { count, centers, normals, colors, sigma, joints, weights, partCounts, area, thickness };
}

/**
 * Write a sampled cloud as a binary little-endian 3DGS PLY (degree-0 SH), the
 * layout Spark and every 3DGS tool reads.
 */
export function writeGaussianPly({ count, centers, normals, colors, sigma, thickness = 0.12 }) {
	const header = `ply\nformat binary_little_endian 1.0\nelement vertex ${count}\n${PLY_PROPERTIES.map((p) => `property float ${p}`).join('\n')}\nend_header\n`;
	const head = new TextEncoder().encode(header);
	const stride = PLY_PROPERTIES.length * 4;
	const out = new Uint8Array(head.length + count * stride);
	out.set(head, 0);
	const view = new DataView(out.buffer, head.length);
	const logT = Math.log(sigma);
	const logN = Math.log(sigma * thickness);
	const logit = (a) => {
		const c = Math.min(0.9999, Math.max(0.0001, a));
		return Math.log(c / (1 - c));
	};
	for (let i = 0; i < count; i++) {
		const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2];
		const q = quatFromZTo(nx, ny, nz);
		const row = [
			centers[i * 3], centers[i * 3 + 1], centers[i * 3 + 2], nx, ny, nz,
			(colors[i * 4] - 0.5) / SH_C0, (colors[i * 4 + 1] - 0.5) / SH_C0, (colors[i * 4 + 2] - 0.5) / SH_C0,
			logit(colors[i * 4 + 3]),
			logT, logT, logN,
			q[0], q[1], q[2], q[3],
		];
		for (let k = 0; k < row.length; k++) view.setFloat32(i * stride + k * 4, row[k], true);
	}
	return out;
}
