// Orientation of a raw full-body splat scan.
//
// Scanning apps write splats in whatever frame their reconstruction used:
// Y-down, Y-up and Z-up all occur, and the subject can sit anywhere in a room
// capture. This module guesses the canonical frame from geometry alone:
//
//   1. robust centre and extent from the opaque splats (drops the far-field shell
//      that unbounded 3DGS training leaves at hundreds of metres),
//   2. the floor as the largest RANSAC plane, its normal pointing to the side the
//      scene stands on (the person, furniture and walls are all above the floor),
//   3. the subject as the densest column standing on that floor, its height and
//      radius measured from the splats in that column.
//
// When there is no floor (a scan already cropped to the person) the up axis is
// the major principal axis of the subject, because a standing person is taller
// than they are wide or deep.
//
// The guess is only the starting frame: pose landmarks triangulated from views
// rendered in this frame then fix the up direction exactly (ankles to shoulders)
// and the facing (shoulder line), see refineOrientationFromLandmarks().
//
// Canonical frame: +Y up, the subject faces +Z, the floor is y = 0 and the
// subject column sits at x = z = 0. Units stay those of the scan.

import {
	axisAngle, cross, dot, makeRng, mat3MulVec, normalize, pca, quantile, ransacPlane, similarityMatrix, sub,
} from './geometry.js';

const SAMPLE_CAP = 80000;

/**
 * Indices of up to `cap` finite splats with opacity >= minOpacity, spread evenly over the whole file:
 * many formats store splats in spatial order, so a sample that stops early misses part of the scene.
 */
export function sampleSplats(positions, opacities, { cap = SAMPLE_CAP, minOpacity = 0.2 } = {}) {
	const count = positions.length / 3;
	const usable = new Uint32Array(count);
	let n = 0;
	for (let i = 0; i < count; i++) {
		if (opacities && !(opacities[i] >= minOpacity)) continue;
		if (Number.isFinite(positions[i * 3] + positions[i * 3 + 1] + positions[i * 3 + 2])) usable[n++] = i;
	}
	if (n <= cap) return usable.slice(0, n);
	return Uint32Array.from({ length: cap }, (_, k) => usable[Math.floor((k * n) / cap)]);
}

/** Coordinate-wise median centre and the distance quantiles of a sample. */
function robustCentre(positions, idx) {
	const xs = new Float64Array(idx.length), ys = new Float64Array(idx.length), zs = new Float64Array(idx.length);
	idx.forEach((i, k) => { xs[k] = positions[i * 3]; ys[k] = positions[i * 3 + 1]; zs[k] = positions[i * 3 + 2]; });
	const c = [quantile(xs, 0.5), quantile(ys, 0.5), quantile(zs, 0.5)];
	const d = new Float64Array(idx.length);
	idx.forEach((i, k) => { d[k] = Math.hypot(positions[i * 3] - c[0], positions[i * 3 + 1] - c[1], positions[i * 3 + 2] - c[2]); });
	return { centre: c, d50: quantile(d, 0.5), d90: quantile(d, 0.9), distances: d };
}

function perpendicularBasis(up) {
	const ref = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
	const e1 = normalize(cross(ref, up));
	const e2 = cross(up, e1);
	return [e1, e2];
}

/**
 * Find the densest column standing on the floor: a 2D histogram of the splats
 * above the floor, projected onto the floor plane, blurred, and its peak taken.
 */
function subjectColumn(positions, idx, up, floorD, extent) {
	const [e1, e2] = perpendicularBasis(up);
	const h = [], u = [], v = [], ids = [];
	for (const i of idx) {
		const p = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
		const height = dot(up, p) + floorD;
		if (height <= extent * 0.01) continue;
		h.push(height); u.push(dot(e1, p)); v.push(dot(e2, p)); ids.push(i);
	}
	if (ids.length < 100) return null;
	const G = 64;
	const u0 = quantile(u, 0.02), u1 = quantile(u, 0.98), v0 = quantile(v, 0.02), v1 = quantile(v, 0.98);
	const span = Math.max(u1 - u0, v1 - v0, 1e-6);
	const cell = span / G;
	const grid = new Float64Array(G * G);
	for (let k = 0; k < ids.length; k++) {
		const gx = Math.floor((u[k] - u0) / cell), gy = Math.floor((v[k] - v0) / cell);
		if (gx < 0 || gy < 0 || gx >= G || gy >= G) continue;
		// Weight by height so a tall standing column beats a dense low table top.
		grid[gy * G + gx] += h[k];
	}
	const blurred = new Float64Array(G * G);
	const R = 2;
	for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
		let s = 0;
		for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
			const xx = x + dx, yy = y + dy;
			if (xx >= 0 && yy >= 0 && xx < G && yy < G) s += grid[yy * G + xx] * Math.exp(-(dx * dx + dy * dy) / (2 * R));
		}
		blurred[y * G + x] = s;
	}
	let best = 0;
	for (let k = 1; k < blurred.length; k++) if (blurred[k] > blurred[best]) best = k;
	let cu = u0 + ((best % G) + 0.5) * cell;
	let cv = v0 + (Math.floor(best / G) + 0.5) * cell;

	// Grow the column: radius from height, height from the splats inside the radius.
	let radius = span * 0.12;
	let height = 0;
	for (let iter = 0; iter < 4; iter++) {
		const inside = [];
		let su = 0, sv = 0;
		for (let k = 0; k < ids.length; k++) {
			if (Math.hypot(u[k] - cu, v[k] - cv) <= radius) { inside.push(h[k]); su += u[k]; sv += v[k]; }
		}
		if (inside.length < 50) break;
		cu = su / inside.length; cv = sv / inside.length;
		height = quantile(inside, 0.995);
		radius = Math.max(height * 0.55, cell * 2);
	}
	const base = [0, 0, 0];
	for (let a = 0; a < 3; a++) base[a] = e1[a] * cu + e2[a] * cv - up[a] * floorD;
	return { base, height, radius };
}

/**
 * Geometric orientation guess.
 * @param {{ positions: Float32Array, opacities?: Float32Array }} scan payload-space centres
 * @param {{ seed?: number }} [opts]
 * @returns {{
 *   up: number[], forward: number[], floor: {normal:number[], d:number, inlierFraction:number} | null,
 *   base: number[], height: number, radius: number, extent: number,
 *   matrix: number[], method: 'floor' | 'principal-axis'
 * }} matrix maps payload space to the canonical frame (column-major 4x4)
 */
export function estimateOrientation(scan, { seed = 1 } = {}) {
	const idx = sampleSplats(scan.positions, scan.opacities);
	if (idx.length < 500) throw Object.assign(new Error('too few opaque splats to orient the scan'), { code: 'too_few_splats' });
	const { centre, d50, distances } = robustCentre(scan.positions, idx);
	// Keep the near field: unbounded 3DGS scenes put background shells at 100x the subject distance.
	const near = [];
	idx.forEach((i, k) => { if (distances[k] <= d50 * 3) near.push(i); });
	const extent = quantile(Array.from(near, (i) => Math.hypot(scan.positions[i * 3] - centre[0], scan.positions[i * 3 + 1] - centre[1], scan.positions[i * 3 + 2] - centre[2])), 0.95);
	const rng = makeRng(seed);

	const plane = ransacPlane(scan.positions, near, { threshold: extent * 0.012, iterations: 500, rng });
	let up = null, floor = null, column = null, method = 'principal-axis';
	if (plane && plane.inliers / near.length >= 0.06) {
		// Orient the normal toward the side holding most of the off-plane splats.
		let above = 0, below = 0;
		for (const i of near) {
			const s = plane.normal[0] * scan.positions[i * 3] + plane.normal[1] * scan.positions[i * 3 + 1] + plane.normal[2] * scan.positions[i * 3 + 2] + plane.d;
			if (s > extent * 0.02) above++;
			else if (s < -extent * 0.02) below++;
		}
		const sign = above >= below ? 1 : -1;
		const n = [plane.normal[0] * sign, plane.normal[1] * sign, plane.normal[2] * sign];
		const d = plane.d * sign;
		const col = subjectColumn(scan.positions, near, n, d, extent);
		// A floor must hold a standing column at least a quarter of the scene extent tall,
		// otherwise the plane is a wall or a table and the principal axis is safer.
		if (col && col.height > extent * 0.25 && Math.min(above, below) <= Math.max(above, below) * 0.25) {
			up = n;
			floor = { normal: n, d, inlierFraction: plane.inliers / near.length };
			column = col;
			method = 'floor';
		}
	}
	if (!up) {
		const fit = pca(scan.positions, near);
		up = fit.axes[0];
		// Sign: a standing body carries more of its width in the upper half (shoulders,
		// arms, head) than in the legs. Landmarks correct this when it is wrong.
		let upper = 0, lower = 0;
		const [e1, e2] = perpendicularBasis(up);
		for (const i of near) {
			const p = sub([scan.positions[i * 3], scan.positions[i * 3 + 1], scan.positions[i * 3 + 2]], fit.mean);
			const w = Math.hypot(dot(p, e1), dot(p, e2));
			if (dot(p, up) > 0) upper += w; else lower += w;
		}
		if (lower > upper) up = [-up[0], -up[1], -up[2]];
		const hs = near.map((i) => dot(up, [scan.positions[i * 3], scan.positions[i * 3 + 1], scan.positions[i * 3 + 2]]));
		const lo = quantile(hs, 0.002), hi = quantile(hs, 0.998);
		const base = [0, 0, 0];
		for (let a = 0; a < 3; a++) base[a] = fit.mean[a] + up[a] * (lo - dot(up, fit.mean));
		column = { base, height: hi - lo, radius: (hi - lo) * 0.55 };
	}
	if (!(column.height > 0)) throw Object.assign(new Error('the splats fill no volume'), { code: 'no_volume' });
	const forward = perpendicularBasis(up)[1];
	return {
		up, forward, floor, base: column.base, height: column.height, radius: column.radius, extent,
		matrix: frameMatrix(up, forward, column.base), method,
	};
}

/** Payload-to-canonical matrix for a given up, forward and floor base point. */
export function frameMatrix(up, forward, base) {
	const y = normalize(up);
	const z = normalize(sub(forward, scaleVec(y, dot(forward, y))));
	const x = cross(y, z);
	// Rows are the canonical axes expressed in payload space.
	const R = [x, y, z];
	return similarityMatrix(R, base, 1);
}

function scaleVec(v, s) {
	return [v[0] * s, v[1] * s, v[2] * s];
}

/** Rotate a frame about its own up axis by `degrees` (the manual turn control). */
export function turnFrame(frame, degrees) {
	const R = axisAngle(normalize(frame.up), (degrees * Math.PI) / 180);
	const forward = mat3MulVec(R, frame.forward);
	return { ...frame, forward, matrix: frameMatrix(frame.up, forward, frame.base) };
}

/** Flip a frame upside down (the manual flip control and the automatic retry). */
export function flipFrame(frame) {
	const up = [-frame.up[0], -frame.up[1], -frame.up[2]];
	const base = [0, 1, 2].map((a) => frame.base[a] + frame.up[a] * frame.height);
	return { ...frame, up, base, floor: null, method: 'flipped', matrix: frameMatrix(up, frame.forward, base) };
}

/**
 * Rebuild the frame from triangulated landmarks given in the CURRENT canonical
 * frame. Up runs from the ankle midpoint to the shoulder midpoint, forward is the
 * shoulder line crossed with up (MediaPipe's left is the subject's own left).
 *
 * @param {object} frame the frame the landmarks were triangulated in
 * @param {Record<string, number[]>} lm canonical-space landmarks by name
 * @param {{ keepFloor?: boolean }} [opts]
 * @returns {{ frame: object, upCorrectionDeg: number, turnDeg: number }}
 */
export function refineOrientationFromLandmarks(frame, lm, { keepFloor = true } = {}) {
	const need = ['left_shoulder', 'right_shoulder', 'left_hip', 'right_hip'];
	for (const k of need) if (!lm[k]) throw new Error(`landmark ${k} missing`);
	const shoulders = midpoint(lm.left_shoulder, lm.right_shoulder);
	const feet = lm.left_ankle && lm.right_ankle ? midpoint(lm.left_ankle, lm.right_ankle) : midpoint(lm.left_hip, lm.right_hip);
	const bodyUpCanon = normalize(sub(shoulders, feet));
	const across = sub(lm.left_shoulder, lm.right_shoulder);
	const upCorrectionDeg = (Math.acos(Math.max(-1, Math.min(1, bodyUpCanon[1]))) * 180) / Math.PI;

	// Back to payload space: the inverse of the frame rotation is its transpose.
	const Rt = frameRotationTranspose(frame.matrix);
	let up = normalize(mat3MulVec(Rt, bodyUpCanon));
	// With a measured floor and a small correction, trust the floor normal (a person can lean).
	if (keepFloor && frame.floor && upCorrectionDeg < 20) up = frame.up;
	const acrossPayload = mat3MulVec(Rt, across);
	const forward = normalize(cross(acrossPayload, up));
	const turnDeg = (Math.atan2(dot(cross(frame.forward, forward), frame.up), dot(frame.forward, forward)) * 180) / Math.PI;

	// Re-base: the floor point under the hip midpoint, so the subject stands at x = z = 0.
	const hipsCanon = midpoint(lm.left_hip, lm.right_hip);
	const hipsPayload = applyInverse(frame.matrix, hipsCanon);
	let floorHeightCanon = 0;
	if (!frame.floor) {
		const lowest = ['left_heel', 'right_heel', 'left_foot_index', 'right_foot_index', 'left_ankle', 'right_ankle'].map((k) => lm[k]).filter(Boolean);
		if (lowest.length) floorHeightCanon = Math.min(...lowest.map((p) => p[1]));
	}
	const floorPointPayload = applyInverse(frame.matrix, [hipsCanon[0], floorHeightCanon, hipsCanon[2]]);
	const along = dot(sub(hipsPayload, floorPointPayload), up);
	const base = [0, 1, 2].map((a) => hipsPayload[a] - up[a] * along);
	return {
		frame: { ...frame, up, forward, base, matrix: frameMatrix(up, forward, base), method: `${frame.method}+landmarks` },
		upCorrectionDeg,
		turnDeg,
	};
}

function midpoint(a, b) {
	return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

function frameRotationTranspose(m) {
	// Column-major element (row i, col j) is m[j * 4 + i] = R[i][j], so row r of R^T is m[r * 4 .. r * 4 + 2].
	return [0, 1, 2].map((r) => [m[r * 4], m[r * 4 + 1], m[r * 4 + 2]]);
}

/** Inverse-apply a rigid column-major 4x4 to a point. */
export function applyInverse(m, p) {
	const t = [p[0] - m[12], p[1] - m[13], p[2] - m[14]];
	// Upper 3x3 is orthonormal: inverse is the transpose.
	return [
		m[0] * t[0] + m[1] * t[1] + m[2] * t[2],
		m[4] * t[0] + m[5] * t[1] + m[6] * t[2],
		m[8] * t[0] + m[9] * t[1] + m[10] * t[2],
	];
}
