// A made-up person, so no test needs a scan of a real one: a skinned body built
// from tubes on a mixamorig skeleton. It stands on y = 0, faces +Z and has its
// left side at +X. With default options it serves as the template body; with
// others it is the person being scanned.

import { sampleSkinnedSurface, writeGaussianPly } from '../../src/surface-splats.js';
import { buildProxyGlb } from '../../src/scan/proxy-glb.js';
import { vertexNormals } from '../../src/scan/proxy-fit.js';
import { POSE_LANDMARKS } from '../../src/scan/landmarks.js';
import { applyMat4 } from '../../src/scan/geometry.js';

const SKIN = [0.85, 0.62, 0.5, 1], SHIRT = [0.75, 0.15, 0.15, 1], TROUSERS = [0.12, 0.2, 0.55, 1];

/** Joints as [name, parent, position]. `armDeg` is the angle between arm and body. */
function skeleton({ scale = 1, armDeg = 45, legScale = 1 }) {
	const drop = 0.94 * (1 - legScale);
	const joints = [
		['Hips', null, [0, 0.98, 0]], ['Spine', 'Hips', [0, 1.08, 0]], ['Spine1', 'Spine', [0, 1.18, 0]], ['Spine2', 'Spine1', [0, 1.28, 0]],
		['Neck', 'Spine2', [0, 1.46, 0]], ['Head', 'Neck', [0, 1.54, 0]], ['HeadTop_End', 'Head', [0, 1.72, 0]],
	];
	const a = (armDeg * Math.PI) / 180;
	for (const [side, s] of [['Left', 1], ['Right', -1]]) {
		const along = (d, z = 0) => [s * (0.18 + Math.sin(a) * d), 1.42 - Math.cos(a) * d, z];
		joints.push(
			[`${side}Shoulder`, 'Spine2', [s * 0.05, 1.42, 0]], [`${side}Arm`, `${side}Shoulder`, along(0)], [`${side}ForeArm`, `${side}Arm`, along(0.28)],
			[`${side}Hand`, `${side}ForeArm`, along(0.54)], [`${side}HandMiddle1`, `${side}Hand`, along(0.63)],
			[`${side}HandIndex1`, `${side}Hand`, along(0.63, 0.03)], [`${side}HandPinky1`, `${side}Hand`, along(0.63, -0.03)],
			[`${side}UpLeg`, 'Hips', [s * 0.09, 0.94, 0]], [`${side}Leg`, `${side}UpLeg`, [s * 0.1, 0.52, 0]], [`${side}Foot`, `${side}Leg`, [s * 0.11, 0.09, 0]],
			[`${side}ToeBase`, `${side}Foot`, [s * 0.11, 0.03, 0.13]],
		);
	}
	return joints.map(([name, parent, [x, y, z]]) => [name, parent, [x * scale, (y < 0.94 ? y * legScale : y - drop) * scale, z * scale]]);
}

/** Tubes as [from, to, radius, colour]; the vertices follow `from`, blending into `to` near the end. */
const TUBES = [
	['Hips', 'Spine', 0.125, TROUSERS], ['Spine', 'Spine1', 0.12, SHIRT], ['Spine1', 'Spine2', 0.125, SHIRT], ['Spine2', 'Neck', 0.11, SHIRT],
	['Neck', 'Head', 0.05, SKIN], ['Head', 'HeadTop_End', 0.085, SKIN],
	...['Left', 'Right'].flatMap((s) => [
		[`${s}Shoulder`, `${s}Arm`, 0.055, SHIRT], [`${s}Arm`, `${s}ForeArm`, 0.045, SHIRT], [`${s}ForeArm`, `${s}Hand`, 0.038, SKIN], [`${s}Hand`, `${s}HandMiddle1`, 0.032, SKIN],
		[`${s}UpLeg`, `${s}Leg`, 0.075, TROUSERS], [`${s}Leg`, `${s}Foot`, 0.055, TROUSERS], [`${s}Foot`, `${s}ToeBase`, 0.035, SKIN],
	]),
];
const RINGS = 14, SEGMENTS = 16;

export function makeBody(options = {}) {
	const { scale = 1 } = options;
	const joints = skeleton(options);
	const names = joints.map(([n]) => n);
	const at = Object.fromEntries(joints.map(([n, , p]) => [n, p]));
	const positions = [], skinJoints = [], skinWeights = [], index = [], tubes = [];
	for (const [from, to, r, color] of TUBES) {
		const A = at[from], B = at[to], radius = r * scale;
		const d = B.map((v, k) => v - A[k]);
		const len = Math.hypot(...d);
		const w = d.map((v) => v / len);
		const ref = Math.abs(w[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
		const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
		const n = cross(ref, w), nl = Math.hypot(...n);
		const u = n.map((v) => v / nl), v = cross(w, u);
		const base = positions.length / 3, firstIndex = index.length;
		for (let i = 0; i < RINGS; i++) {
			// Rounded ends of half a radius, straight in between.
			const s = i / (RINGS - 1), cap = Math.min(1, Math.sin(Math.PI * s) * 1.6 + 0.02);
			for (let k = 0; k < SEGMENTS; k++) {
				const t = (2 * Math.PI * k) / SEGMENTS, h = s * (len + radius) - radius / 2;
				for (let c = 0; c < 3; c++) positions.push(A[c] + w[c] * h + radius * cap * (Math.cos(t) * u[c] + Math.sin(t) * v[c]));
				const blend = Math.max(0, s - 0.8) * 2.5;
				skinJoints.push(names.indexOf(from), names.indexOf(to), 0, 0);
				skinWeights.push(1 - blend, blend, 0, 0);
				if (i < RINGS - 1) {
					const p = base + i * SEGMENTS, k1 = (k + 1) % SEGMENTS;
					index.push(p + k, p + k1, p + SEGMENTS + k, p + k1, p + SEGMENTS + k1, p + SEGMENTS + k);
				}
			}
		}
		tubes.push({ name: from, color, index: Uint32Array.from(index.slice(firstIndex)) });
	}
	return {
		names, at, tubes,
		parent: joints.map(([, p]) => (p ? names.indexOf(p) : -1)),
		positions: Float32Array.from(positions), index: Uint32Array.from(index),
		skinJoints: Uint8Array.from(skinJoints), skinWeights: Float32Array.from(skinWeights),
	};
}

/** The body as a skinned GLB in its own pose, which is what a template has to be. */
export function bodyGlb(body = makeBody()) {
	const { names, parent, at, positions, index } = body;
	const bindWorld = names.map((n) => at[n]);
	const bindLocal = bindWorld.map((p, j) => (parent[j] < 0 ? p : p.map((v, k) => v - bindWorld[parent[j]][k])));
	return buildProxyGlb({
		tpl: { ...body, names: names.map((n) => `mixamorig:${n}`) },
		fit: { bindLocal, bindWorld },
		positions, normals: vertexNormals(positions, index),
	});
}

/** Where the 33 pose landmarks of a body are. */
export function bodyLandmarks({ at }, scale = 1) {
	const off = ([x, y, z], dx, dy, dz) => [x + dx * scale, y + dy * scale, z + dz * scale];
	const head = at.Head;
	const lm = { nose: off(head, 0, 0.04, 0.09) };
	for (const [side, S, s] of [['left', 'Left', 1], ['right', 'Right', -1]]) {
		for (const [k, name] of ['eye_inner', 'eye', 'eye_outer'].entries()) lm[`${side}_${name}`] = off(head, s * (0.02 + 0.015 * k), 0.08, 0.075);
		lm[`${side}_ear`] = off(head, s * 0.08, 0.06, 0);
		lm[`mouth_${side}`] = off(head, s * 0.025, 0, 0.08);
		Object.assign(lm, {
			[`${side}_shoulder`]: at[`${S}Arm`], [`${side}_elbow`]: at[`${S}ForeArm`], [`${side}_wrist`]: at[`${S}Hand`],
			[`${side}_index`]: at[`${S}HandIndex1`], [`${side}_pinky`]: at[`${S}HandPinky1`], [`${side}_thumb`]: off(at[`${S}Hand`], 0, 0, 0.03),
			[`${side}_hip`]: at[`${S}UpLeg`], [`${side}_knee`]: at[`${S}Leg`], [`${side}_ankle`]: at[`${S}Foot`],
			[`${side}_heel`]: off(at[`${S}Foot`], 0, -0.05, -0.04), [`${side}_foot_index`]: at[`${S}ToeBase`],
		});
	}
	return lm;
}

/** Rigid column-major matrix: turn by `deg` about `axis` ('x', 'y' or 'z'), then move. */
export function rigid(axis, deg, [tx, ty, tz] = [0, 0, 0]) {
	const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
	const R = { x: [1, 0, 0, 0, c, s, 0, -s, c], y: [c, 0, -s, 0, 1, 0, s, 0, c], z: [c, s, 0, -s, c, 0, 0, 0, 1] }[axis];
	return [R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, tx, ty, tz, 1];
}

/**
 * A scan of a body: splats on its surface and, with `floor` (metres), on a
 * square of ground, all moved by `place` into whatever frame the scan is in.
 */
export function makeScanPly(body, { count = 60_000, floor = 0, place = rigid('y', 0), seed = 1 } = {}) {
	const move = (P) => {
		const out = new Float32Array(P.length);
		for (let i = 0; i < P.length; i += 3) out.set(applyMat4(place, [P[i], P[i + 1], P[i + 2]]), i);
		return out;
	};
	const positions = move(body.positions);
	const parts = body.tubes.map((t) => ({ name: t.name, positions, joints: body.skinJoints, weights: body.skinWeights, index: t.index, color: t.color }));
	if (floor) {
		const h = floor / 2;
		const weights = new Float32Array(16);
		for (let i = 0; i < 4; i++) weights[i * 4] = 1;
		parts.push({
			name: 'floor', positions: move([-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h]), joints: new Uint8Array(16), weights,
			index: Uint32Array.of(0, 2, 1, 0, 3, 2), color: [0.35, 0.3, 0.25, 1],
		});
	}
	return writeGaussianPly(sampleSkinnedSurface({ parts, count, seed }));
}

/** What a perfect detector would report for `landmarks` (canonical) seen by `camera`. */
export function detection(camera, landmarks, project) {
	return POSE_LANDMARKS.map((name) => {
		const [u, v] = project(camera.P, landmarks[name]);
		return { x: u / camera.width, y: v / camera.height, visibility: 1, presence: 1 };
	});
}
