// Multi-view triangulation of 2D pose landmarks with RANSAC.
//
// Each landmark is triangulated by the direct linear transform (DLT) from the
// views that saw it. RANSAC over view pairs throws out views where the detector
// put the point somewhere else (occlusion, a hand mistaken for a foot). A second
// pass fixes the left/right swaps pose detectors make on back views: for each
// view it compares the reprojection error of the paired landmarks as reported
// and mirrored, and mirrors the view when that fits the other views better.

import { symmetricEigen } from './geometry.js';
import { project } from './cameras.js';
import { POSE_LANDMARKS, MIRROR } from './landmarks.js';

/**
 * Linear DLT triangulation, conditioned by scaling pixels to roughly unit range.
 * @param {{ P: number[][], u: number, v: number, w?: number, size: number }[]} obs
 * @returns {number[] | null}
 */
export function triangulateDLT(obs) {
	if (obs.length < 2) return null;
	const A = [];
	for (const o of obs) {
		const s = 1 / o.size;
		const w = o.w ?? 1;
		const P0 = o.P[0].map((x) => x * s), P1 = o.P[1].map((x) => x * s), P2 = o.P[2];
		const u = o.u * s, v = o.v * s;
		A.push([0, 1, 2, 3].map((c) => w * (u * P2[c] - P0[c])));
		A.push([0, 1, 2, 3].map((c) => w * (v * P2[c] - P1[c])));
	}
	const AtA = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => A.reduce((s, row) => s + row[i] * row[j], 0)));
	const { vectors } = symmetricEigen(AtA);
	const X = vectors[0];
	if (Math.abs(X[3]) < 1e-12) return null;
	return [X[0] / X[3], X[1] / X[3], X[2] / X[3]];
}

/** Pixel reprojection error of X in one observation (Infinity behind the camera). */
export function reprojectionError(o, X) {
	const p = project(o.P, X);
	return p ? Math.hypot(p[0] - o.u, p[1] - o.v) : Infinity;
}

/**
 * RANSAC triangulation of one point over all view pairs.
 * @param {{ P: number[][], u: number, v: number, w?: number, size: number }[]} obs
 * @param {{ threshold: number }} opts inlier threshold in pixels
 * @returns {{ point: number[], inliers: number[], error: number } | null}
 */
export function ransacTriangulate(obs, { threshold }) {
	if (obs.length < 2) return null;
	let best = null;
	for (let a = 0; a < obs.length; a++) {
		for (let b = a + 1; b < obs.length; b++) {
			const X = triangulateDLT([obs[a], obs[b]]);
			if (!X) continue;
			const inliers = [];
			let err = 0;
			for (let k = 0; k < obs.length; k++) {
				const e = reprojectionError(obs[k], X);
				if (e < threshold) { inliers.push(k); err += e; }
			}
			if (inliers.length < 2) continue;
			if (!best || inliers.length > best.inliers.length || (inliers.length === best.inliers.length && err < best.err)) best = { inliers, err };
		}
	}
	if (!best) return null;
	const point = triangulateDLT(best.inliers.map((k) => obs[k]));
	if (!point) return null;
	const errors = best.inliers.map((k) => reprojectionError(obs[k], point));
	return { point, inliers: best.inliers, error: errors.reduce((s, e) => s + e, 0) / errors.length };
}

/**
 * Triangulate every pose landmark from per-view detections.
 *
 * @param {{ camera: { P: number[][], width: number, height: number }, landmarks: { x: number, y: number, visibility?: number, presence?: number }[] | null }[]} views
 *   landmarks are MediaPipe-normalised (0..1, top-left origin) in POSE_LANDMARKS order, or null when nobody was detected
 * @param {{ minVisibility?: number, thresholdFrac?: number }} [opts]
 * @returns {{
 *   points: Record<string, number[]>,
 *   detail: Record<string, { views: number, inliers: number, error: number }>,
 *   viewsWithPose: number, swapped: number[], meanError: number, threshold: number
 * }}
 */
export function triangulateLandmarks(views, { minVisibility = 0.5, thresholdFrac = 0.025 } = {}) {
	const size = Math.max(...views.map((v) => Math.max(v.camera.width, v.camera.height)));
	const threshold = size * thresholdFrac;
	const active = views.map((v, i) => ({ ...v, index: i })).filter((v) => Array.isArray(v.landmarks) && v.landmarks.length === POSE_LANDMARKS.length);
	const swapped = new Set();

	const obsFor = (lmIndex) => {
		const out = [];
		for (const v of active) {
			const src = swapped.has(v.index) ? MIRROR[lmIndex] : lmIndex;
			const l = v.landmarks[src];
			const vis = Math.min(l.visibility ?? 1, l.presence ?? 1);
			if (vis < minVisibility) continue;
			out.push({ P: v.camera.P, u: l.x * v.camera.width, v: l.y * v.camera.height, size, w: vis, view: v.index });
		}
		return out;
	};
	const solve = () => {
		const points = {}, detail = {};
		POSE_LANDMARKS.forEach((name, li) => {
			const obs = obsFor(li);
			const r = ransacTriangulate(obs, { threshold });
			detail[name] = { views: obs.length, inliers: r ? r.inliers.length : 0, error: r ? r.error : Infinity };
			if (r) points[name] = r.point;
		});
		return { points, detail };
	};

	let result = solve();
	for (let pass = 0; pass < 2; pass++) {
		let changed = false;
		for (const v of active) {
			let asIs = 0, mirrored = 0, n = 0;
			POSE_LANDMARKS.forEach((name, li) => {
				if (MIRROR[li] === li) return;
				const X = result.points[name];
				if (!X) return;
				const cur = swapped.has(v.index) ? MIRROR[li] : li;
				const alt = MIRROR[cur];
				const lc = v.landmarks[cur], la = v.landmarks[alt];
				if (Math.min(lc.visibility ?? 1, la.visibility ?? 1) < minVisibility * 0.6) return;
				const o = { P: v.camera.P, u: 0, v: 0 };
				asIs += Math.min(threshold * 4, reprojectionError({ ...o, u: lc.x * v.camera.width, v: lc.y * v.camera.height }, X));
				mirrored += Math.min(threshold * 4, reprojectionError({ ...o, u: la.x * v.camera.width, v: la.y * v.camera.height }, X));
				n++;
			});
			if (n >= 6 && mirrored < asIs * 0.6) {
				if (swapped.has(v.index)) swapped.delete(v.index); else swapped.add(v.index);
				changed = true;
			}
		}
		if (!changed) break;
		result = solve();
	}
	const errs = Object.values(result.detail).filter((d) => Number.isFinite(d.error)).map((d) => d.error);
	return {
		...result,
		viewsWithPose: active.length,
		swapped: [...swapped].sort((a, b) => a - b),
		meanError: errs.length ? errs.reduce((s, e) => s + e, 0) / errs.length : Infinity,
		threshold,
	};
}
