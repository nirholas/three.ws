// Landmarks to joint rotations, in the browser.
//
// A JavaScript port of the platform's own video solver
// (workers/model-video2motion/pose_solver.py), so a clip captured on the device
// has the same shape as one captured by the worker: a three.js AnimationClip
// document on the canonical skeleton that src/animation-retarget.js can put on
// any rigged avatar. tests/group-mocap.test.js holds the two to the same
// answer. Finger bones are the one thing this path does not solve.
//
// What it adds on top of the per-frame solve, because the whole clip is known
// before anything is written: zero-lag smoothing, repair of frames where the
// detector swapped a person's left and right, root motion on a shared stage,
// and feet that stay where they are planted. The foot lock and the stage
// placement follow MOV2RIG (scripts/solve.py and scripts/constraints.py,
// https://github.com/dextune/mov2rig, MIT, Copyright (c) 2026 DEXTUNE).

import { canonicalLocalOffset } from '../animation-bvh-export.js';
import {
	CANONICAL_PARENT,
	CANONICAL_REST,
	CANONICAL_REST_POSITION,
	CANONICAL_REST_WORLD,
} from '../animation-canonical-rest.js';
import { fillGaps, gaussian, spans } from './filters.js';

// BlazePose landmark indices.
const NOSE = 0;
const EAR = [7, 8];
const SHOULDER = [11, 12];
const ELBOW = [13, 14];
const WRIST = [15, 16];
const PINKY = [17, 18];
const INDEX = [19, 20];
const HIP = [23, 24];
const KNEE = [25, 26];
const ANKLE = [27, 28];
const HEEL = [29, 30];
const TOE = [31, 32];

export const LANDMARKS = 33;
export const CLIP_BONES = Object.freeze([
	'Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head',
	'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot',
	'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand',
]);

/** Height of the canonical skeleton's hips above its floor, in metres. */
export const CANONICAL_HIP_HEIGHT = CANONICAL_REST_POSITION.Hips[1];

// ---------------------------------------------------------------------------
// Vector and quaternion helpers on plain arrays ([x, y, z] and [x, y, z, w]).
// ---------------------------------------------------------------------------

const ID = Object.freeze([0, 0, 0, 1]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const mid = (a, b) => [0.5 * (a[0] + b[0]), 0.5 * (a[1] + b[1]), 0.5 * (a[2] + b[2])];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function unit(a) {
	const n = len(a);
	return n < 1e-8 ? [0, 0, 0] : mul(a, 1 / n);
}

function qmul(a, b) {
	return [
		a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
		a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
		a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
		a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
	];
}

const qconj = (q) => [-q[0], -q[1], -q[2], q[3]];
const qdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];

function qunit(q) {
	const n = Math.hypot(q[0], q[1], q[2], q[3]);
	return n < 1e-8 ? [...ID] : [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

function rotate(q, v) {
	const t = mul(cross(q, v), 2);
	return add(add(v, mul(t, q[3])), cross(q, t));
}

function slerp(a, b, t) {
	let d = qdot(a, b);
	let c = b;
	if (d < 0) {
		c = b.map((v) => -v);
		d = -d;
	}
	if (d > 0.9995) return qunit(a.map((v, i) => v + t * (c[i] - v)));
	const theta = Math.acos(clamp(d, -1, 1));
	const s = Math.sin(theta);
	const wa = Math.sin((1 - t) * theta) / s;
	const wb = Math.sin(t * theta) / s;
	return qunit(a.map((v, i) => wa * v + wb * c[i]));
}

/** Shortest rotation carrying unit vector `from` onto unit vector `to`. */
function arc(from, to) {
	const d = dot(from, to);
	if (d > 1 - 1e-9) return [...ID];
	if (d < -1 + 1e-9) {
		let axis = cross(from, [1, 0, 0]);
		if (len(axis) < 1e-6) axis = cross(from, [0, 1, 0]);
		return [...unit(axis), 0];
	}
	return qunit([...cross(from, to), 1 + d]);
}

function quatFromBasis(x, y, z) {
	const trace = x[0] + y[1] + z[2];
	if (trace > 0) {
		const s = Math.sqrt(trace + 1) * 2;
		return [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, 0.25 * s];
	}
	if (x[0] >= y[1] && x[0] >= z[2]) {
		const s = Math.sqrt(1 + x[0] - y[1] - z[2]) * 2;
		return [0.25 * s, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s];
	}
	if (y[1] >= z[2]) {
		const s = Math.sqrt(1 + y[1] - x[0] - z[2]) * 2;
		return [(y[0] + x[1]) / s, 0.25 * s, (z[1] + y[2]) / s, (z[0] - x[2]) / s];
	}
	const s = Math.sqrt(1 + z[2] - x[0] - y[1]) * 2;
	return [(z[0] + x[2]) / s, (z[1] + y[2]) / s, 0.25 * s, (x[1] - y[0]) / s];
}

/** Orientation from a trusted X axis and an approximate up. */
function basisQuat(xAxis, upHint) {
	const x = unit(xAxis);
	const z = unit(cross(x, unit(upHint)));
	if (len(z) < 1e-6) return [...ID];
	return qunit(quatFromBasis(x, cross(z, x), z));
}

/**
 * Orientation carrying a bone's rest direction onto `dir`, with the twist about
 * the bone set by the plane the limb bends in. A straight limb has no bend
 * plane, so it keeps the swing alone.
 */
function frameQuat(dir, bendNormal, restDir, restNormal) {
	const swing = arc(restDir, dir);
	let n = sub(bendNormal, mul(dir, dot(bendNormal, dir)));
	if (len(n) < 1e-5) return swing;
	n = unit(n);
	let carried = rotate(swing, restNormal);
	carried = sub(carried, mul(dir, dot(carried, dir)));
	if (len(carried) < 1e-5) return swing;
	const twist = arc(unit(carried), n);
	const along = dot(twist, dir);
	return qmul(qunit([dir[0] * along, dir[1] * along, dir[2] * along, twist[3]]), swing);
}

// ---------------------------------------------------------------------------
// Per-frame solve
// ---------------------------------------------------------------------------

const DOWN = [0, -1, 0];
const LEFT = [1, 0, 0];
const RIGHT = [-1, 0, 0];
const SIDES = ['Left', 'Right'];
const FOOT_REST = unit([0, -0.5, 1]);

/**
 * One frame of rig-space landmarks (Y up, facing +Z) to world orientations per
 * bone, where identity everywhere is a T-pose.
 */
export function solveFrame(p, prev = null) {
	const hipC = mid(p[HIP[0]], p[HIP[1]]);
	const shoC = mid(p[SHOULDER[0]], p[SHOULDER[1]]);
	let up = unit(sub(shoC, hipC));
	if (len(up) < 1e-6) up = [0, 1, 0];

	const g = {};
	g.Hips = basisQuat(sub(p[HIP[0]], p[HIP[1]]), up);
	const chest = basisQuat(sub(p[SHOULDER[0]], p[SHOULDER[1]]), up);
	const step = slerp(ID, qmul(qconj(g.Hips), chest), 1 / 3);
	g.Spine = qmul(g.Hips, step);
	g.Spine1 = qmul(g.Spine, step);
	g.Spine2 = chest;

	const forward = unit(sub(p[NOSE], mid(p[EAR[0]], p[EAR[1]])));
	const headX = sub(p[EAR[0]], p[EAR[1]]);
	let head = [...chest];
	if (len(forward) > 1e-6 && len(headX) > 1e-6) {
		let headUp = unit(cross(forward, unit(headX)));
		if (dot(headUp, up) < 0) headUp = mul(headUp, -1);
		head = basisQuat(headX, headUp);
	}
	g.Neck = slerp(chest, head, 0.5);
	g.Head = head;

	SIDES.forEach((side, s) => {
		const armRest = s ? RIGHT : LEFT;
		limb(g, prev, `${side}UpLeg`, `${side}Leg`, 'Hips', p[HIP[s]], p[KNEE[s]], p[ANKLE[s]], DOWN, [1, 0, 0]);
		limb(g, prev, `${side}Arm`, `${side}ForeArm`, 'Spine2', p[SHOULDER[s]], p[ELBOW[s]], p[WRIST[s]], armRest, [0, 0, -1]);

		const foot = unit(sub(p[TOE[s]], p[ANKLE[s]]));
		g[`${side}Foot`] = len(foot) > 1e-6 ? frameQuat(foot, [0, 1, 0], FOOT_REST, [0, 1, 0]) : [...g[`${side}Leg`]];

		const fore = g[`${side}ForeArm`];
		const hand = unit(sub(mid(p[INDEX[s]], p[PINKY[s]]), p[WRIST[s]]));
		g[`${side}Hand`] = len(hand) > 1e-6 ? qmul(arc(rotate(fore, armRest), hand), fore) : [...fore];
	});
	return g;
}

function limb(g, prev, upper, lower, parent, a, b, c, rest, restNormal) {
	const dUp = unit(sub(b, a));
	const dLo = unit(sub(c, b));
	const normal = cross(dUp, dLo);
	for (const [bone, dir, from] of [[upper, dUp, parent], [lower, dLo, upper]]) {
		if (len(dir) < 1e-6) g[bone] = [...g[from]];
		else if (len(normal) < 1e-4 && prev?.[bone]) {
			g[bone] = qmul(arc(rotate(prev[bone], rest), dir), prev[bone]);
		} else g[bone] = frameQuat(dir, normal, rest, restNormal);
	}
}

// A T-pose facing the camera in rig space: the pose every world orientation
// above is measured against.
function referencePose() {
	const p = Array.from({ length: LANDMARKS }, () => [0, 0, 0]);
	p[NOSE] = [0, 0.72, 0.1];
	SIDES.forEach((_, s) => {
		const x = s ? -1 : 1;
		p[EAR[s]] = [0.07 * x, 0.7, 0];
		p[HIP[s]] = [0.1 * x, 0, 0];
		p[SHOULDER[s]] = [0.18 * x, 0.5, 0];
		p[ELBOW[s]] = [0.45 * x, 0.5, 0];
		p[WRIST[s]] = [0.7 * x, 0.5, 0];
		p[INDEX[s]] = [0.8 * x, 0.5, 0];
		p[PINKY[s]] = [0.79 * x, 0.5, -0.02];
		p[KNEE[s]] = [0.1 * x, -0.45, 0];
		p[ANKLE[s]] = [0.1 * x, -0.9, 0];
		p[HEEL[s]] = [0.1 * x, -0.95, -0.03];
		p[TOE[s]] = [0.1 * x, -0.95, 0.12];
	});
	return p;
}

const REST_POSE = referencePose();
const REST_GLOBALS = solveFrame(REST_POSE);

/**
 * World orientation of every canonical body bone for one solved frame. A bone
 * the solver does not drive (the clavicles, the toes) rides its parent.
 */
function canonicalWorld(globals) {
	const out = {};
	for (const bone of BODY_ORDER) {
		const g = globals[bone];
		out[bone] = g
			? qunit(qmul(qmul(g, qconj(REST_GLOBALS[bone])), CANONICAL_REST_WORLD[bone]))
			: qunit(qmul(out[CANONICAL_PARENT[bone]], CANONICAL_REST[bone]));
	}
	return out;
}

const isFinger = (name) => /Hand(Thumb|Index|Middle|Ring|Pinky)/.test(name);

// Parents before children.
const BODY_ORDER = (() => {
	const order = [];
	const visit = (bone) => {
		order.push(bone);
		for (const [child, parent] of Object.entries(CANONICAL_PARENT)) {
			if (parent === bone && !isFinger(child) && CANONICAL_REST[child]) visit(child);
		}
	};
	visit('Hips');
	return order;
})();

const OFFSET = Object.fromEntries(
	BODY_ORDER.filter((b) => CANONICAL_PARENT[b]).map((b) => {
		const v = canonicalLocalOffset(b, CANONICAL_PARENT[b]);
		return [b, [v.x, v.y, v.z]];
	}),
);

// The armature's own rotation above the hips, so the root track is written in
// the frame the clip library uses.
const ROOT_FRAME_INVERSE = qconj(qmul(CANONICAL_REST_WORLD.Hips, qconj(CANONICAL_REST.Hips)));

function localOf(bone, world) {
	const parent = CANONICAL_PARENT[bone];
	return qunit(qmul(parent ? qconj(world[parent]) : ROOT_FRAME_INVERSE, world[bone]));
}

/** Joint positions for a set of world orientations, hips at `root`. */
function forwardKinematics(world, root = [0, 0, 0]) {
	const pos = { Hips: root };
	for (const bone of BODY_ORDER) {
		const parent = CANONICAL_PARENT[bone];
		if (parent) pos[bone] = add(pos[parent], rotate(world[parent], OFFSET[bone]));
	}
	return pos;
}

// ---------------------------------------------------------------------------
// Clip-level clean-up
// ---------------------------------------------------------------------------

const PAIRS = [];
for (let i = 1; i <= 3; i++) PAIRS.push([i, i + 3]);
PAIRS.push([7, 8], [9, 10]);
for (let i = 11; i <= 31; i += 2) PAIRS.push([i, i + 1]);

function swapSides(points) {
	const out = points.slice();
	for (const [l, r] of PAIRS) {
		out[l] = points[r];
		out[r] = points[l];
	}
	return out;
}

/**
 * Find frames where the detector mistook a back view for a front view (or the
 * other way round) and reported the person's left as their right. Compares the
 * whole clip with and without the swap and keeps the smoother reading, with a
 * standing cost for swapping so a steady clip is left alone.
 * @param {number[][][]} world  [frame][landmark] = [x, y, z]
 * @returns {boolean[]} true where left and right should be exchanged
 */
export function findSideFlips(world, fps) {
	const n = world.length;
	const keys = [...SHOULDER, ...HIP, ...ELBOW, ...KNEE, ...ANKLE];
	const jump = (a, b) => keys.reduce((s, k) => s + Math.min(0.6, len(sub(a[k], b[k]))), 0) / keys.length;
	const versions = [world, world.map(swapSides)];
	const stay = 0.6 / fps;
	let cost = [0, stay];
	const back = [];
	for (let t = 1; t < n; t++) {
		const next = [0, 0];
		const from = [0, 0];
		for (const s of [0, 1]) {
			const a = cost[0] + jump(versions[0][t - 1], versions[s][t]);
			const b = cost[1] + jump(versions[1][t - 1], versions[s][t]);
			from[s] = a <= b ? 0 : 1;
			next[s] = Math.min(a, b) + (s ? stay : 0);
		}
		back.push(from);
		cost = next;
	}
	const out = new Array(n).fill(false);
	let s = cost[0] <= cost[1] ? 0 : 1;
	for (let t = n - 1; t >= 0; t--) {
		out[t] = s === 1;
		if (t) s = back[t - 1][s];
	}
	return out;
}

/**
 * Readings taken while someone was slipping out of sight, or back in, that
 * cannot be right: the torso keels over, or the whole body jumps, only beside
 * the gap. The gap is bridged from its edges, so one bad edge would bend every
 * frame across it. A real fall or cartwheel lasts longer than the window this
 * looks in, or has no gap next to it, and is left alone.
 * @param {Array<number[][]|null>} world  Readings per frame, null where missing.
 * @returns {boolean[]} true where a reading should be treated as missing
 */
export function findBadEdges(world, fps) {
	const n = world.length;
	const gap = new Array(n).fill(false);
	for (const [a, b] of spans(n, (t) => !world[t])) if (b - a + 1 >= 0.1 * fps) gap.fill(true, a, b + 1);
	const reach = Math.round(0.3 * fps);
	const around = Math.round(0.8 * fps);
	const keys = [...SHOULDER, ...HIP, ...ELBOW, ...KNEE, ...ANKLE];
	const torso = (p) => unit(sub(mid(p[SHOULDER[0]], p[SHOULDER[1]]), mid(p[HIP[0]], p[HIP[1]])));
	const middle = (values) => values.sort((a, b) => a - b)[values.length >> 1];
	return world.map((p, t) => {
		if (!p) return false;
		let beside = false;
		for (let i = Math.max(0, t - reach); i <= Math.min(n - 1, t + reach); i++) beside ||= gap[i];
		if (!beside) return false;
		const near = [];
		for (let i = Math.max(0, t - around); i <= Math.min(n - 1, t + around); i++) {
			if (world[i] && i !== t) near.push(world[i]);
		}
		if (near.length < 4) return false;
		const up = unit([0, 1, 2].map((c) => middle(near.map((q) => torso(q)[c]))));
		if (dot(up, torso(p)) < Math.cos((38 * Math.PI) / 180)) return true;
		const far =
			keys.reduce((s, k) => s + len(sub(p[k], [0, 1, 2].map((c) => middle(near.map((q) => q[k][c]))))), 0) / keys.length;
		return far > 0.42;
	});
}

function smoothPoints(frames, sigma) {
	const out = frames.map((f) => f.map((p) => [...p]));
	for (let k = 0; k < LANDMARKS; k++) {
		for (let c = 0; c < 3; c++) {
			const lane = gaussian(fillGaps(frames.map((f) => f[k][c])), sigma);
			for (let t = 0; t < frames.length; t++) out[t][k][c] = lane[t];
		}
	}
	return out;
}

function smoothRotations(worlds, sigma) {
	for (const bone of BODY_ORDER) {
		for (let t = 1; t < worlds.length; t++) {
			if (qdot(worlds[t - 1][bone], worlds[t][bone]) < 0) worlds[t][bone] = worlds[t][bone].map((v) => -v);
		}
		const lanes = [0, 1, 2, 3].map((c) => gaussian(worlds.map((w) => w[bone][c]), sigma));
		for (let t = 0; t < worlds.length; t++) worlds[t][bone] = qunit(lanes.map((l) => l[t]));
	}
}

// How far each joint sits above the floor when that part of the body rests on
// it. Feet use the skeleton's own rest height; the rest are body thickness, so
// a performer who kneels, sits or puts a hand down meets the floor too.
const CLEARANCE = {
	...Object.fromEntries(
		['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'].map((b) => [b, CANONICAL_REST_POSITION[b][1]]),
	),
	LeftLeg: 0.06, RightLeg: 0.06, Hips: 0.12, LeftHand: 0.03, RightHand: 0.03,
	LeftForeArm: 0.04, RightForeArm: 0.04, Head: 0.08,
};

/**
 * Root path along one axis: follows `path`, but wherever a foot is planted the
 * body moves so that foot stays still. An exact least-squares solve, so it has
 * no lag and cannot drift away from the stage position.
 */
function anchoredPath(path, feet, planted, fps) {
	const n = path.length;
	const hold = 500 * (fps / 30) ** 2;
	const follow = 6 * (fps / 30) ** 2;
	const diag = new Float64Array(n).fill(1);
	const off = new Float64Array(n);
	const rhs = Float64Array.from(path);
	for (let t = 0; t + 1 < n; t++) {
		const want = [[follow, path[t + 1] - path[t]]];
		for (let f = 0; f < 2; f++) {
			if (planted[f][t] && planted[f][t + 1]) want.push([hold, feet[f][t] - feet[f][t + 1]]);
		}
		for (const [w, d] of want) {
			diag[t] += w;
			diag[t + 1] += w;
			off[t] -= w;
			rhs[t] -= w * d;
			rhs[t + 1] += w * d;
		}
	}
	for (let t = 1; t < n; t++) {
		const m = off[t - 1] / diag[t - 1];
		diag[t] -= m * off[t - 1];
		rhs[t] -= m * rhs[t - 1];
	}
	const out = new Float64Array(n);
	for (let t = n - 1; t >= 0; t--) out[t] = (rhs[t] - (t + 1 < n ? off[t] * out[t + 1] : 0)) / diag[t];
	return out;
}

/** Bend one leg so its ankle reaches `target`, keeping the foot's angle. */
function reachFoot(world, pos, side, target) {
	const [thigh, shin, foot] = [`${side}UpLeg`, `${side}Leg`, `${side}Foot`];
	const hip = pos[thigh];
	const knee = pos[shin];
	const ankle = pos[foot];
	const upper = len(sub(knee, hip));
	const lower = len(sub(ankle, knee));
	const reach = sub(target, hip);
	const d = clamp(len(reach), Math.abs(upper - lower) + 0.01, (upper + lower) * 0.9995);
	const dir = unit(reach);
	const goal = add(hip, mul(dir, d));
	let pole = sub(knee, hip);
	pole = sub(pole, mul(dir, dot(pole, dir)));
	if (len(pole) < 1e-4) {
		const forward = rotate(world.Hips, [0, 0, 1]);
		pole = sub(forward, mul(dir, dot(forward, dir)));
	}
	const along = (upper * upper - lower * lower + d * d) / (2 * d);
	const bend = Math.sqrt(Math.max(0, upper * upper - along * along));
	const newKnee = add(hip, add(mul(dir, along), mul(unit(pole), bend)));
	const r1 = arc(unit(sub(knee, hip)), unit(sub(newKnee, hip)));
	const r2 = arc(unit(rotate(r1, sub(ankle, knee))), unit(sub(goal, newKnee)));
	world[thigh] = qunit(qmul(r1, world[thigh]));
	world[shin] = qunit(qmul(r2, qmul(r1, world[shin])));
}

const FOOT_BONES = ['LeftFoot', 'RightFoot'];
// The most a leg may be bent away from what the camera saw to hold a foot.
const MAX_FOOT_PULL = 0.12;

function groundAndPlant(worlds, { path, flight, planted, fps }) {
	const n = worlds.length;
	const local = worlds.map((w) => forwardKinematics(w));
	const height = gaussian(
		local.map((pos, t) => {
			let low = Infinity;
			for (const [bone, clear] of Object.entries(CLEARANCE)) low = Math.min(low, pos[bone][1] - clear);
			return -low + flight[t];
		}),
		0.035 * fps,
	);
	const axis = (c) =>
		anchoredPath(
			path.map((p) => p[c === 0 ? 0 : 1]),
			FOOT_BONES.map((b) => local.map((pos) => pos[b][c])),
			planted,
			fps,
		);
	const x = axis(0);
	const z = axis(2);
	const root = Array.from({ length: n }, (_, t) => [x[t], height[t], z[t]]);

	// Pull each planted foot onto one spot, easing in and out of the contact.
	const targets = [new Map(), new Map()];
	const ease = Math.max(1, 0.09 * fps);
	FOOT_BONES.forEach((bone, f) => {
		for (const [from, to] of spans(n, (t) => planted[f][t])) {
			const at = [];
			for (let t = from; t <= to; t++) at.push(add(root[t], local[t][bone]));
			const spot = [0, 1, 2].map((c) => at.map((p) => p[c]).sort((a, b) => a - b)[at.length >> 1]);
			for (let t = from; t <= to; t++) {
				const w = Math.min(1, (t - from + 1) / ease, (to - t + 1) / ease);
				const pull = mul(sub(spot, at[t - from]), w);
				const size = len(pull);
				targets[f].set(t, add(at[t - from], size > MAX_FOOT_PULL ? mul(pull, MAX_FOOT_PULL / size) : pull));
			}
		}
	});
	for (let t = 0; t < n; t++) {
		FOOT_BONES.forEach((bone, f) => {
			const now = add(root[t], local[t][bone]);
			const toe = add(root[t], local[t][`${SIDES[f]}ToeBase`]);
			const goal = [...(targets[f].get(t) || now)];
			// Never through the floor, whichever of the heel and toe is lower.
			const sunk = Math.max(
				CLEARANCE[bone] - goal[1],
				CLEARANCE[`${SIDES[f]}ToeBase`] - (toe[1] + goal[1] - now[1]),
			);
			if (sunk > 0) goal[1] += sunk;
			if (len(sub(goal, now)) > 1e-4) reachFoot(worlds[t], forwardKinematics(worlds[t], root[t]), SIDES[f], goal);
		});
	}
	return root;
}

/** How far planted feet still travel, in millimetres per second. */
export function footSlip(worlds, root, planted, fps) {
	let sum = 0;
	let count = 0;
	for (let t = 0; t + 1 < worlds.length; t++) {
		const a = forwardKinematics(worlds[t], root[t]);
		const b = forwardKinematics(worlds[t + 1], root[t + 1]);
		FOOT_BONES.forEach((bone, f) => {
			if (!planted[f][t] || !planted[f][t + 1]) return;
			sum += Math.hypot(b[bone][0] - a[bone][0], b[bone][2] - a[bone][2]);
			count++;
		});
	}
	return count ? (1000 * sum * fps) / count : 0;
}

/**
 * Solve one performer's clip.
 *
 * @param {Array<Array<[number, number, number]>>} world  World landmarks per
 *   frame in MediaPipe's convention (metres from the hips, Y down, Z away from
 *   the camera). Missing values are NaN and are bridged from their neighbours.
 * @param {{ fps: number, name?: string, smooth?: boolean, flips?: boolean[],
 *   stage?: { path: Array<[number, number]>, flight: ArrayLike<number>,
 *   planted: [boolean[], boolean[]] } }} opts
 * @returns {{ clip: object, slip: number }} AnimationClip JSON, and the foot
 *   slip left after the lock (0 without a stage).
 */
export function solveClip(world, { fps, name = 'capture', smooth = true, flips = null, stage = null }) {
	const n = world.length;
	if (!n) throw new Error('This performer has no frames to solve.');
	let rig = world.map((f, t) => (flips?.[t] ? swapSides(f) : f).map((p) => [p[0], -p[1], -p[2]]));
	// Zero-lag: the filter looks both ways in time, so a hit stays on its beat.
	if (smooth) rig = smoothPoints(rig, 0.036 * fps);

	const worlds = [];
	let prev = null;
	for (let t = 0; t < n; t++) {
		const g = solveFrame(rig[t], prev);
		worlds.push(canonicalWorld(g));
		prev = g;
	}
	if (smooth) smoothRotations(worlds, 0.03 * fps);

	const root = stage ? groundAndPlant(worlds, { ...stage, fps }) : null;
	const slip = stage ? footSlip(worlds, root, stage.planted, fps) : 0;

	const times = Array.from({ length: n }, (_, t) => t / fps);
	const tracks = CLIP_BONES.map((bone) => {
		const values = [];
		let last = null;
		for (let t = 0; t < n; t++) {
			let q = localOf(bone, worlds[t]);
			if (last && qdot(last, q) < 0) q = q.map((v) => -v);
			values.push(...q);
			last = q;
		}
		return { type: 'quaternion', name: `${bone}.quaternion`, times: times.slice(), values };
	});
	if (root) {
		tracks.push({ type: 'vector', name: 'Hips.position', times: times.slice(), values: root.flat() });
	}
	return {
		clip: { name, duration: (n - 1) / fps, tracks, uuid: crypto.randomUUID(), blendMode: 2500 },
		slip,
	};
}
