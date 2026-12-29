// Virtual cameras ringed around the subject, in the canonical frame (+Y up,
// floor at y = 0, subject at the origin). Each camera carries the pose used to
// render it with three.js and the 3x4 projection that maps a canonical point to
// the pixel MediaPipe reports, so triangulation and rendering agree exactly.
//
// Pixel convention: origin at the top-left of the image, u right, v down, which
// is what MediaPipe's normalised landmarks use once multiplied by the image size.

import { cross, normalize, sub } from './geometry.js';

export const LEVEL_VIEWS = 8;
export const HIGH_VIEWS = 4;

/**
 * Ring of views around a subject.
 * @param {{ height: number, radius: number }} subject canonical height and radius
 * @param {{ size?: number, fovDeg?: number, levelViews?: number, highViews?: number, highElevationDeg?: number }} [opts]
 * @returns {Camera[]}
 *
 * @typedef {{ id: string, azimuthDeg: number, elevationDeg: number, position: number[], target: number[], up: number[],
 *   fovDeg: number, width: number, height: number, near: number, far: number, P: number[][] }} Camera
 */
export function ringCameras(subject, { size = 640, fovDeg = 40, levelViews = LEVEL_VIEWS, highViews = HIGH_VIEWS, highElevationDeg = 22 } = {}) {
	const H = subject.height;
	const R = Math.max(subject.radius, H * 0.3);
	const target = [0, H * 0.5, 0];
	const half = (fovDeg * Math.PI) / 360;
	// Fit the full height plus 8% margin, and keep the nearest point of the subject's radius in front of the lens.
	const dist = (H * 0.54) / Math.tan(half) + R * 0.5;
	const cams = [];
	const push = (azimuthDeg, elevationDeg, id) => {
		const az = (azimuthDeg * Math.PI) / 180, el = (elevationDeg * Math.PI) / 180;
		const position = [
			target[0] + dist * Math.cos(el) * Math.sin(az),
			target[1] + dist * Math.sin(el),
			target[2] + dist * Math.cos(el) * Math.cos(az),
		];
		cams.push(makeCamera({ id, azimuthDeg, elevationDeg, position, target, fovDeg, width: size, height: size, near: dist * 0.05, far: dist * 4 }));
	};
	for (let k = 0; k < levelViews; k++) push((360 * k) / levelViews, 0, `level-${k}`);
	for (let k = 0; k < highViews; k++) push(45 + (360 * k) / highViews, highElevationDeg, `high-${k}`);
	return cams;
}

/** Build a camera record (look-at pose plus projection) from its parameters. */
export function makeCamera({ id, azimuthDeg = 0, elevationDeg = 0, position, target, up = [0, 1, 0], fovDeg, width, height, near, far }) {
	const zAxis = normalize(sub(position, target));
	const xAxis = normalize(cross(up, zAxis));
	const yAxis = cross(zAxis, xAxis);
	const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
	const aspect = width / height;
	// Camera-from-world: rows are the camera axes, translation -R * position.
	const Rcw = [xAxis, yAxis, zAxis];
	const t = Rcw.map((row) => -(row[0] * position[0] + row[1] * position[1] + row[2] * position[2]));
	const K = [
		[(width / 2) * (f / aspect), 0, -width / 2],
		[0, -(height / 2) * f, -height / 2],
		[0, 0, -1],
	];
	const P = K.map((krow) => [0, 1, 2, 3].map((c) => {
		let s = 0;
		for (let k = 0; k < 3; k++) s += krow[k] * (c < 3 ? Rcw[k][c] : t[k]);
		return s;
	}));
	return { id, azimuthDeg, elevationDeg, position, target, up, fovDeg, width, height, near, far, P };
}

/** Project a canonical point to pixels. Returns null behind the camera. */
export function project(P, X) {
	const w = P[2][0] * X[0] + P[2][1] * X[1] + P[2][2] * X[2] + P[2][3];
	if (w <= 1e-9) return null;
	return [
		(P[0][0] * X[0] + P[0][1] * X[1] + P[0][2] * X[2] + P[0][3]) / w,
		(P[1][0] * X[0] + P[1][1] * X[1] + P[1][2] * X[2] + P[1][3]) / w,
	];
}
