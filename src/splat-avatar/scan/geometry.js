// Small numeric toolkit for the splat scan to avatar pipeline: a seeded PRNG,
// a symmetric eigen solver, PCA, RANSAC plane fitting and robust statistics.
// Pure JS with no DOM, so it runs in the page, in the scan worker and in vitest.

/** Deterministic PRNG (mulberry32). Same seed, same sequence, so fits are reproducible. */
export function makeRng(seed = 0x5eed) {
	let a = seed >>> 0;
	return function rng() {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * Eigen decomposition of a symmetric n x n matrix by cyclic Jacobi rotations.
 * @param {number[][]} input row-major, symmetric
 * @returns {{ values: number[], vectors: number[][] }} sorted ascending; vectors[k] is the unit eigenvector for values[k]
 */
export function symmetricEigen(input) {
	const n = input.length;
	const a = input.map((row) => row.slice());
	const v = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
	for (let sweep = 0; sweep < 64; sweep++) {
		let off = 0;
		for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
		if (off < 1e-22) break;
		for (let p = 0; p < n; p++) {
			for (let q = p + 1; q < n; q++) {
				if (Math.abs(a[p][q]) < 1e-300) continue;
				const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
				const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
				const c = 1 / Math.sqrt(t * t + 1);
				const s = t * c;
				for (let k = 0; k < n; k++) {
					const akp = a[k][p];
					const akq = a[k][q];
					a[k][p] = c * akp - s * akq;
					a[k][q] = s * akp + c * akq;
				}
				for (let k = 0; k < n; k++) {
					const apk = a[p][k];
					const aqk = a[q][k];
					a[p][k] = c * apk - s * aqk;
					a[q][k] = s * apk + c * aqk;
				}
				for (let k = 0; k < n; k++) {
					const vkp = v[k][p];
					const vkq = v[k][q];
					v[k][p] = c * vkp - s * vkq;
					v[k][q] = s * vkp + c * vkq;
				}
			}
		}
	}
	const order = Array.from({ length: n }, (_, i) => i).sort((i, j) => a[i][i] - a[j][j]);
	return {
		values: order.map((i) => a[i][i]),
		vectors: order.map((i) => v.map((row) => row[i])),
	};
}

/** Principal axes of a set of points given as indices into a flat xyz array. Axes sorted by variance, largest first. */
export function pca(positions, indices) {
	const n = indices.length;
	let mx = 0, my = 0, mz = 0;
	for (const i of indices) { mx += positions[i * 3]; my += positions[i * 3 + 1]; mz += positions[i * 3 + 2]; }
	mx /= n; my /= n; mz /= n;
	let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
	for (const i of indices) {
		const x = positions[i * 3] - mx, y = positions[i * 3 + 1] - my, z = positions[i * 3 + 2] - mz;
		xx += x * x; xy += x * y; xz += x * z; yy += y * y; yz += y * z; zz += z * z;
	}
	const { values, vectors } = symmetricEigen([[xx / n, xy / n, xz / n], [xy / n, yy / n, yz / n], [xz / n, yz / n, zz / n]]);
	return { mean: [mx, my, mz], axes: vectors.slice().reverse(), variances: values.slice().reverse() };
}

/** Value at quantile q (0..1) of a numeric array (copied, not mutated). */
export function quantile(values, q) {
	if (!values.length) return NaN;
	const sorted = Float64Array.from(values).sort();
	const pos = Math.min(sorted.length - 1, Math.max(0, q * (sorted.length - 1)));
	const lo = Math.floor(pos);
	const hi = Math.ceil(pos);
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function median(values) {
	return quantile(values, 0.5);
}

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const mid = (a, b) => lerp(a, b, 0.5);
export function normalize(a) {
	const l = length(a);
	return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}
/** Angle in degrees between two vectors. */
export function angleDeg(a, b) {
	const la = length(a), lb = length(b);
	if (!la || !lb) return NaN;
	return (Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (la * lb)))) * 180) / Math.PI;
}
/** Interior angle at b (degrees) of the polyline a-b-c. */
export function jointAngleDeg(a, b, c) {
	return angleDeg(sub(a, b), sub(c, b));
}

/**
 * RANSAC plane fit over a subset of points.
 * @param {Float32Array|number[]} positions flat xyz
 * @param {Uint32Array|number[]} indices candidate points
 * @param {{ threshold: number, iterations?: number, rng?: () => number, accept?: (normal: number[]) => boolean }} opts
 * @returns {{ normal: number[], d: number, inliers: number } | null} plane n.p + d = 0, refined by least squares on its inliers
 */
export function ransacPlane(positions, indices, { threshold, iterations = 400, rng = makeRng(7), accept = null }) {
	const n = indices.length;
	if (n < 3) return null;
	let best = null;
	const p = (i) => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
	// Score on a fixed subsample so each hypothesis costs the same on big clouds.
	const scoreSet = n > 20000 ? Array.from({ length: 20000 }, (_, k) => indices[Math.floor((k * n) / 20000)]) : indices;
	for (let it = 0; it < iterations; it++) {
		const a = p(indices[Math.floor(rng() * n)]);
		const b = p(indices[Math.floor(rng() * n)]);
		const c = p(indices[Math.floor(rng() * n)]);
		const normal = normalize(cross(sub(b, a), sub(c, a)));
		if (!normal[0] && !normal[1] && !normal[2]) continue;
		if (accept && !accept(normal)) continue;
		const d = -dot(normal, a);
		let count = 0;
		for (const i of scoreSet) {
			if (Math.abs(normal[0] * positions[i * 3] + normal[1] * positions[i * 3 + 1] + normal[2] * positions[i * 3 + 2] + d) < threshold) count++;
		}
		if (!best || count > best.count) best = { normal, d, count };
	}
	if (!best) return null;
	// Least-squares refinement on all inliers of the best hypothesis.
	const inl = [];
	for (const i of indices) {
		if (Math.abs(best.normal[0] * positions[i * 3] + best.normal[1] * positions[i * 3 + 1] + best.normal[2] * positions[i * 3 + 2] + best.d) < threshold) inl.push(i);
	}
	if (inl.length < 3) return null;
	const fit = pca(positions, inl);
	let normal = fit.axes[2];
	if (dot(normal, best.normal) < 0) normal = scale(normal, -1);
	const d = -dot(normal, fit.mean);
	let inliers = 0;
	for (const i of indices) {
		if (Math.abs(normal[0] * positions[i * 3] + normal[1] * positions[i * 3 + 1] + normal[2] * positions[i * 3 + 2] + d) < threshold) inliers++;
	}
	return { normal, d, inliers };
}

/**
 * Rotation matrix (row-major 3x3) that maps unit vector `from` onto unit vector `to` by the shortest arc.
 */
export function rotationBetween(from, to) {
	const f = normalize(from);
	const t = normalize(to);
	const c = dot(f, t);
	if (c > 1 - 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
	if (c < -1 + 1e-12) {
		// 180 degrees: rotate about any axis perpendicular to f.
		const axis = normalize(Math.abs(f[0]) < 0.9 ? cross(f, [1, 0, 0]) : cross(f, [0, 1, 0]));
		return axisAngle(axis, Math.PI);
	}
	const axis = normalize(cross(f, t));
	return axisAngle(axis, Math.acos(c));
}

/** Row-major 3x3 rotation about a unit axis. */
export function axisAngle(axis, angle) {
	const [x, y, z] = axis;
	const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
	return [
		[t * x * x + c, t * x * y - s * z, t * x * z + s * y],
		[t * x * y + s * z, t * y * y + c, t * y * z - s * x],
		[t * x * z - s * y, t * y * z + s * x, t * z * z + c],
	];
}

export function mat3MulVec(m, v) {
	return [
		m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
		m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
		m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
	];
}

export function mat3Mul(a, b) {
	const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
	for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
	return out;
}

/**
 * Rigid-plus-uniform-scale transform as a column-major 4x4 (three.js / glTF order):
 * p' = s * R (p - origin)
 */
export function similarityMatrix(rowMajorR, origin, s = 1) {
	const R = rowMajorR;
	const t = mat3MulVec(R, origin);
	return [
		s * R[0][0], s * R[1][0], s * R[2][0], 0,
		s * R[0][1], s * R[1][1], s * R[2][1], 0,
		s * R[0][2], s * R[1][2], s * R[2][2], 0,
		-s * t[0], -s * t[1], -s * t[2], 1,
	];
}

/** Apply a column-major 4x4 to a point. */
export function applyMat4(m, p) {
	return [
		m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
		m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
		m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
	];
}

/** Multiply column-major 4x4 matrices: a * b. */
export function mulMat4(a, b) {
	const out = new Array(16).fill(0);
	for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
		let s = 0;
		for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
		out[c * 4 + r] = s;
	}
	return out;
}

/** Transform a flat xyz array by a column-major 4x4 into a new Float32Array. */
export function transformPositions(positions, m) {
	const n = positions.length / 3;
	const out = new Float32Array(positions.length);
	for (let i = 0; i < n; i++) {
		const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
		out[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
		out[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
		out[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
	}
	return out;
}
