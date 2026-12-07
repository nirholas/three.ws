// Framing for the Forge viewer.
//
// <model-viewer> frames every model the same way: it targets the bounding-box
// centre, wraps the model in a bounding sphere and parks the camera at
// `0deg 75deg 105%` of the distance that fits that sphere in a 30 degree field of
// view (widening the field of view when the window is narrower than the model).
// That never clips at any orbit and it scales cleanly from a 2 mm part to a
// 400 m building, so near/far and the zoom limits are left to model-viewer.
//
// What it does not handle is shape. Seen from 15 degrees above the horizon,
// a flat model (a coin, a rug, a plate) is an edge-on sliver, and a long model
// that runs along Z (a sword, a pen, a train) points straight at the camera.
// framingOrbitFor() picks the starting orbit from the model's proportions so the
// broad face is what the first frame shows; every ordinary model keeps the
// model-viewer default exactly. projectFraming() is the same framing math
// worked by hand: it projects the box corners for a given orbit and viewport
// and reports how much of the frame the model fills, which is what
// tests/forge-viewer-framing.test.js pins for extreme proportions.

export const DEFAULT_THETA_DEG = 0;
export const DEFAULT_PHI_DEG = 75;
// model-viewer's DEFAULT_FOV_DEG and the 105% radius of DEFAULT_CAMERA_ORBIT.
export const FRAMED_FOV_DEG = 30;
export const RADIUS_FACTOR = 1.05;

const rad = (deg) => (deg * Math.PI) / 180;

function finiteSize(size) {
	const x = Math.abs(Number(size?.x));
	const y = Math.abs(Number(size?.y));
	const z = Math.abs(Number(size?.z));
	if (![x, y, z].every(Number.isFinite) || Math.max(x, y, z) <= 0) return null;
	return { x, y, z };
}

/**
 * Starting orbit for a model of the given bounding-box size.
 * @param {{x:number,y:number,z:number}} size model-viewer getDimensions()
 * @returns {{ thetaDeg: number, phiDeg: number, orbit: string }}
 */
export function framingOrbitFor(size) {
	const s = finiteSize(size);
	if (!s) return { thetaDeg: DEFAULT_THETA_DEG, phiDeg: DEFAULT_PHI_DEG, orbit: orbitString(DEFAULT_THETA_DEG, DEFAULT_PHI_DEG) };
	const thetaDeg = s.x < SIDE_ON_BELOW * s.z ? 90 : DEFAULT_THETA_DEG;
	const phiDeg = phiForFlatness(s.y / Math.max(s.x, s.z));
	return { thetaDeg, phiDeg, orbit: orbitString(thetaDeg, phiDeg) };
}

// Height over the larger horizontal extent. At or above FLAT_FROM the model is
// ordinary and keeps 75 degrees; at or below FLAT_FULL it is a coin or a rug and
// the camera looks down at FLAT_PHI_DEG; in between it eases linearly, so a
// slightly flat model gets a slightly higher camera rather than a jump.
const FLAT_FROM = 0.25;
const FLAT_FULL = 0.08;
const FLAT_PHI_DEG = 45;
// Narrower than this share of its depth (X against Z) and the long axis points
// at a front camera, so it is shown side-on instead. A car (0.43) keeps the
// conventional front view; a sword, a pen or a train turns.
const SIDE_ON_BELOW = 0.3;

function phiForFlatness(flatness) {
	if (!(flatness < FLAT_FROM)) return DEFAULT_PHI_DEG;
	if (flatness <= FLAT_FULL) return FLAT_PHI_DEG;
	const t = (flatness - FLAT_FULL) / (FLAT_FROM - FLAT_FULL);
	return Number((FLAT_PHI_DEG + t * (DEFAULT_PHI_DEG - FLAT_PHI_DEG)).toFixed(2));
}

export function orbitString(thetaDeg, phiDeg) {
	return `${Number(thetaDeg.toFixed(2))}deg ${Number(phiDeg.toFixed(2))}deg 105%`;
}

/**
 * Where a box lands on screen under model-viewer's framing.
 *
 * Mirrors model-viewer 4.4 (ModelScene.updateFraming / idealCameraDistance /
 * adjustedFoV): the target is the box centre, the bounding sphere is the
 * half-diagonal, the camera sits at RADIUS_FACTOR times the distance that fits
 * the sphere in FRAMED_FOV_DEG, and the vertical field of view widens when the
 * viewport is narrower than the model needs.
 *
 * @param {{ size: {x:number,y:number,z:number}, thetaDeg: number, phiDeg: number, aspect: number }} input
 * @returns {{ fillX: number, fillY: number, midX: number, midY: number, clipped: boolean, fovDeg: number, radius: number }}
 *   fillX/fillY: the share of the viewport width/height the model spans (0..1);
 *   midX/midY: the NDC midpoint of the model's screen extent (0 is centred).
 */
export function projectFraming({ size, thetaDeg, phiDeg, aspect }) {
	const s = finiteSize(size);
	if (!s) throw new Error('projectFraming: size must have a positive finite extent');
	const hx = s.x / 2;
	const hy = s.y / 2;
	const hz = s.z / 2;
	const corners = [];
	for (const x of [-hx, hx]) for (const y of [-hy, hy]) for (const z of [-hz, hz]) corners.push([x, y, z]);

	const halfFov = rad(FRAMED_FOV_DEG / 2);
	const sphere = Math.hypot(hx, hy, hz);
	const ideal = sphere / Math.sin(halfFov);
	let maxAspect = 0;
	for (const [x, y, z] of corners) maxAspect = Math.max(maxAspect, Math.hypot(x, z) / (ideal - Math.abs(y)));
	const idealAspect = maxAspect / Math.tan(halfFov);
	const tanV = Math.tan(halfFov) * Math.max(1, idealAspect / aspect);
	const radius = RADIUS_FACTOR * ideal;

	// Camera on the orbit sphere around the target (the origin here), looking at it.
	const th = rad(thetaDeg);
	const ph = rad(phiDeg);
	const eye = [radius * Math.sin(ph) * Math.sin(th), radius * Math.cos(ph), radius * Math.sin(ph) * Math.cos(th)];
	const fwd = normalize([-eye[0], -eye[1], -eye[2]]);
	// At the poles the world up is parallel to the view; model-viewer never lets
	// phi reach 0 or 180, but keep the basis defined for any input.
	const worldUp = Math.abs(fwd[1]) > 0.9999 ? [0, 0, -1] : [0, 1, 0];
	const right = normalize(cross(fwd, worldUp));
	const up = cross(right, fwd);

	let minX = Infinity;
	let maxX = -Infinity;
	let minY = Infinity;
	let maxY = -Infinity;
	for (const c of corners) {
		const rel = [c[0] - eye[0], c[1] - eye[1], c[2] - eye[2]];
		const depth = dot(rel, fwd);
		const ndcX = dot(rel, right) / depth / (tanV * aspect);
		const ndcY = dot(rel, up) / depth / tanV;
		minX = Math.min(minX, ndcX);
		maxX = Math.max(maxX, ndcX);
		minY = Math.min(minY, ndcY);
		maxY = Math.max(maxY, ndcY);
	}
	return {
		fillX: (maxX - minX) / 2,
		fillY: (maxY - minY) / 2,
		midX: (maxX + minX) / 2,
		midY: (maxY + minY) / 2,
		clipped: minX < -1 || maxX > 1 || minY < -1 || maxY > 1,
		fovDeg: (2 * Math.atan(tanV) * 180) / Math.PI,
		radius,
	};
}

function dot(a, b) {
	return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross(a, b) {
	return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function normalize(v) {
	const l = Math.hypot(v[0], v[1], v[2]);
	return [v[0] / l, v[1] / l, v[2] / l];
}
