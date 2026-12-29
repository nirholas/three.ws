// Fit the template skeleton to triangulated pose landmarks.
//
// Unknowns: one global scale, one length scale per bone (left and right
// averaged, so detector noise on one side cannot make the limbs uneven), and a
// world rotation per joint. Rest pose = the scan's capture pose: the skeleton is
// posed to match the scan, so the splats never move until an animation plays.
//
// Rotations: a frame alignment (two directions) where the landmarks fix a full
// orientation (pelvis, chest, head, hands, feet), the shortest swing elsewhere
// (upper and lower limbs, collar, spine), so a limb keeps the twist its parent
// gives it. Fingers and toes inherit their parent's rotation.
//
// Output, all in the canonical scan frame (+Y up, faces +Z, floor y = 0):
//   bind:    rest local translations (identity rotations) of the fitted skeleton
//   capture: world rotation and position of each joint in the scan's pose

import { add, cross, distance, dot, length, lerp, mat3Mul, mat3MulVec, mid, normalize, rotationBetween, scale, sub } from './geometry.js';

const I3 = () => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const transpose = (m) => [[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]];
const K_MIN = 0.65;
const K_MAX = 1.55;

/** Rotation (row-major 3x3) taking direction aT to aW exactly and bT as close to bW as possible. */
export function alignFrame(aT, bT, aW, bW) {
	const basis = (a, b) => {
		const x = normalize(a);
		const y = normalize(sub(b, scale(x, dot(b, x))));
		const z = cross(x, y);
		return [x, y, z];
	};
	const T = basis(aT, bT), W = basis(aW, bW);
	// R = W^T-columns * T-rows: R * T[k] = W[k] for k = 0..2
	const R = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
	for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R[i][j] += W[k][i] * T[k][j];
	return R;
}

/** Spherical blend between identity and a rotation (row-major), by angle fraction t. */
function partialRotation(R, t) {
	const angle = Math.acos(Math.max(-1, Math.min(1, (R[0][0] + R[1][1] + R[2][2] - 1) / 2)));
	if (angle < 1e-9) return I3();
	const axis = normalize([R[2][1] - R[1][2], R[0][2] - R[2][0], R[1][0] - R[0][1]]);
	const a = angle * t, c = Math.cos(a), s = Math.sin(a), u = 1 - c;
	const [x, y, z] = axis;
	return [
		[u * x * x + c, u * x * y - s * z, u * x * z + s * y],
		[u * x * y + s * z, u * y * y + c, u * y * z - s * x],
		[u * x * z - s * y, u * y * z + s * x, u * z * z + c],
	];
}

function topologicalOrder(parent) {
	const order = [];
	const children = parent.map(() => []);
	parent.forEach((p, k) => (p >= 0 ? children[p].push(k) : null));
	const stack = parent.map((p, k) => (p < 0 ? k : -1)).filter((k) => k >= 0);
	while (stack.length) {
		const j = stack.shift();
		order.push(j);
		stack.push(...children[j]);
	}
	return order;
}

const mirrorName = (n) => (n.startsWith('Left') ? `Right${n.slice(4)}` : n.startsWith('Right') ? `Left${n.slice(5)}` : n);

/**
 * @param {ReturnType<import('./template.js').parseTemplate>} tpl
 * @param {Record<string, number[]>} lm triangulated landmarks, canonical frame
 * @returns {{
 *   scale: number, boneScale: number[], order: number[],
 *   bindLocal: number[][], bindWorld: number[][],
 *   captureRot: number[][][], captureWorld: number[][],
 *   residuals: Record<string, number>, meanResidual: number
 * }}
 */
export function fitSkeleton(tpl, lm) {
	const required = ['left_shoulder', 'right_shoulder', 'left_hip', 'right_hip', 'left_elbow', 'right_elbow', 'left_wrist', 'right_wrist', 'left_knee', 'right_knee', 'left_ankle', 'right_ankle'];
	const missing = required.filter((k) => !lm[k]);
	if (missing.length) throw Object.assign(new Error(`skeleton fit: landmarks missing (${missing.join(', ')})`), { code: 'landmarks_missing', missing });

	const J = tpl.byName;
	const has = (n) => J[n] != null;
	const T = (n) => tpl.world[J[n]];
	const n = tpl.names.length;

	const midShoulder = mid(lm.left_shoulder, lm.right_shoulder);
	const midHip = mid(lm.left_hip, lm.right_hip);
	const midAnkle = mid(lm.left_ankle, lm.right_ankle);
	const tMidArm = mid(T('LeftArm'), T('RightArm'));
	const tMidUpLeg = mid(T('LeftUpLeg'), T('RightUpLeg'));
	const tMidFoot = mid(T('LeftFoot'), T('RightFoot'));
	const s = distance(midShoulder, midAnkle) / distance(tMidArm, tMidFoot);

	// Pelvis orientation: torso up and the hip line.
	const Rhips = alignFrame(sub(tMidArm, tMidUpLeg), sub(T('LeftUpLeg'), T('RightUpLeg')), sub(midShoulder, midHip), sub(lm.left_hip, lm.right_hip));

	// Joint position targets.
	const target = {};
	target.Hips = add(midHip, scale(mat3MulVec(Rhips, sub(T('Hips'), tMidUpLeg)), s));
	target.Neck = add(midShoulder, scale(mat3MulVec(Rhips, sub(T('Neck'), tMidArm)), s));
	const spineChain = ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck'].filter(has);
	const tLens = spineChain.slice(1).map((name, i) => distance(T(name), T(spineChain[i])));
	const tTotal = tLens.reduce((a, b) => a + b, 0);
	let acc = 0;
	for (let i = 1; i < spineChain.length - 1; i++) {
		acc += tLens[i - 1];
		target[spineChain[i]] = lerp(target.Hips, target.Neck, acc / tTotal);
	}
	for (const side of ['Left', 'Right']) {
		const l = side.toLowerCase();
		Object.assign(target, {
			[`${side}UpLeg`]: lm[`${l}_hip`], [`${side}Leg`]: lm[`${l}_knee`], [`${side}Foot`]: lm[`${l}_ankle`],
			[`${side}Arm`]: lm[`${l}_shoulder`], [`${side}ForeArm`]: lm[`${l}_elbow`], [`${side}Hand`]: lm[`${l}_wrist`],
		});
	}

	// Primary child per joint: the bone whose direction the joint's rotation aims.
	const primary = {
		Hips: 'Spine', Spine: 'Spine1', Spine1: 'Spine2', Spine2: 'Neck', Neck: 'Head',
		LeftShoulder: 'LeftArm', LeftArm: 'LeftForeArm', LeftForeArm: 'LeftHand', LeftHand: 'LeftHandMiddle1',
		RightShoulder: 'RightArm', RightArm: 'RightForeArm', RightForeArm: 'RightHand', RightHand: 'RightHandMiddle1',
		LeftUpLeg: 'LeftLeg', LeftLeg: 'LeftFoot', LeftFoot: 'LeftToeBase',
		RightUpLeg: 'RightLeg', RightLeg: 'RightFoot', RightFoot: 'RightToeBase',
	};

	// Bone length scales (k, relative to the global scale) from target-to-target distances.
	const kRaw = new Array(n).fill(1);
	const short = (name) => name.replace(/^mixamorig:/, '');
	for (let j = 0; j < n; j++) {
		const name = short(tpl.names[j]);
		const p = tpl.parent[j];
		if (p < 0) continue;
		const pname = short(tpl.names[p]);
		if (target[name] && target[pname]) {
			const tl = length(tpl.offsets[j]);
			if (tl > 1e-6) kRaw[j] = distance(target[name], target[pname]) / (s * tl);
		}
	}
	// Hip width sets both upper-leg offsets.
	const hipK = distance(lm.left_hip, lm.right_hip) / (s * distance(T('LeftUpLeg'), T('RightUpLeg')));
	if (has('LeftUpLeg')) kRaw[J.LeftUpLeg] = hipK;
	if (has('RightUpLeg')) kRaw[J.RightUpLeg] = hipK;
	// Collar bones are measured in the FK pass below, once the chest is placed.
	const k = kRaw.map((v) => Math.min(K_MAX, Math.max(K_MIN, v)));
	for (let j = 0; j < n; j++) {
		const m = J[mirrorName(short(tpl.names[j]))];
		if (m != null && m !== j) k[j] = k[m] = (k[j] + k[m]) / 2;
	}
	// Hand and foot sub-bones follow the bone that leads to them.
	const followers = (rootName, kValue) => {
		const stack = [...tpl.children[J[rootName]]];
		while (stack.length) {
			const c = stack.pop();
			k[c] = kValue;
			stack.push(...tpl.children[c]);
		}
	};
	for (const side of ['Left', 'Right']) {
		if (has(`${side}Hand`)) followers(`${side}Hand`, k[J[`${side}Hand`]]);
		if (has(`${side}Foot`)) followers(`${side}Foot`, k[J[`${side}Foot`]]);
	}
	if (has('Head')) k[J.Head] = 1;

	const order = topologicalOrder(tpl.parent);
	const W = new Array(n);
	const P = new Array(n);
	const offsetOf = (j) => scale(tpl.offsets[j], s * k[j]);
	const tDir = (a, b) => sub(T(b), T(a));

	// Head: full orientation from the ears (and the nose for its forward lean); the neck takes half of it.
	let Rhead = null;
	if (lm.left_ear && lm.right_ear) {
		const earMid = mid(lm.left_ear, lm.right_ear);
		Rhead = alignFrame([0, 1, 0], [1, 0, 0], sub(earMid, target.Neck), sub(lm.left_ear, lm.right_ear));
	}

	for (const j of order) {
		const name = short(tpl.names[j]);
		const p = tpl.parent[j];
		const Wp = p >= 0 ? W[p] : I3();
		P[j] = p >= 0 ? add(P[p], mat3MulVec(Wp, offsetOf(j))) : target.Hips;
		const child = primary[name];
		let R = Wp;
		if (name === 'Hips') {
			R = Rhips;
		} else if (name === 'Spine2' && target.Neck) {
			R = alignFrame(tDir('Spine2', 'Neck'), sub(T('LeftArm'), T('RightArm')), sub(target.Neck, P[j]), sub(lm.left_shoulder, lm.right_shoulder));
		} else if (name === 'Neck' && Rhead) {
			R = mat3Mul(partialRotation(mat3Mul(Rhead, transpose(Wp)), 0.5), Wp);
		} else if (name === 'Head' && Rhead) {
			R = Rhead;
		} else if (/^(Left|Right)Hand$/.test(name)) {
			const l = name.startsWith('Left') ? 'left' : 'right';
			const side = name.startsWith('Left') ? 'Left' : 'Right';
			const idx = lm[`${l}_index`], pinky = lm[`${l}_pinky`], wrist = lm[`${l}_wrist`];
			if (idx && pinky && has(`${side}HandMiddle1`) && has(`${side}HandIndex1`) && has(`${side}HandPinky1`)) {
				R = alignFrame(tDir(name, `${side}HandMiddle1`), sub(T(`${side}HandIndex1`), T(`${side}HandPinky1`)), sub(mid(idx, pinky), wrist), sub(idx, pinky));
			}
		} else if (/^(Left|Right)Foot$/.test(name)) {
			const l = name.startsWith('Left') ? 'left' : 'right';
			const side = name.startsWith('Left') ? 'Left' : 'Right';
			const toe = lm[`${l}_foot_index`];
			if (toe && has(`${side}ToeBase`)) R = alignFrame(tDir(name, `${side}ToeBase`), tDir(name, `${side}Leg`), sub(toe, lm[`${l}_ankle`]), sub(lm[`${l}_knee`], lm[`${l}_ankle`]));
		} else if (child && target[child] && has(child)) {
			const cur = mat3MulVec(Wp, tpl.offsets[J[child]]);
			R = mat3Mul(rotationBetween(cur, sub(target[child], P[j])), Wp);
			if (/Shoulder$/.test(name)) {
				// Collar length is free: scale the arm offset so the arm root meets the shoulder landmark.
				const want = distance(target[child], P[j]);
				const have = s * length(tpl.offsets[J[child]]);
				if (have > 1e-6) k[J[child]] = Math.min(K_MAX, Math.max(K_MIN, want / have));
			}
		}
		W[j] = R;
	}
	// Collar lengths were set during the pass; mirror-average them and redo the positions.
	if (has('LeftArm') && has('RightArm')) k[J.LeftArm] = k[J.RightArm] = (k[J.LeftArm] + k[J.RightArm]) / 2;
	for (const j of order) {
		const p = tpl.parent[j];
		P[j] = p >= 0 ? add(P[p], mat3MulVec(W[p], offsetOf(j))) : P[j];
	}

	// Bind pose: same lengths, identity rotations, standing where the scan stands.
	const bindLocal = new Array(n);
	const bindWorld = new Array(n);
	for (const j of order) {
		const p = tpl.parent[j];
		bindLocal[j] = p >= 0 ? offsetOf(j) : P[j].slice();
		bindWorld[j] = p >= 0 ? add(bindWorld[p], bindLocal[j]) : P[j].slice();
	}

	const residuals = {};
	for (const [name, t] of Object.entries(target)) if (has(name)) residuals[name] = distance(P[J[name]], t);
	const rv = Object.values(residuals);
	return {
		scale: s,
		boneScale: k,
		order,
		bindLocal,
		bindWorld,
		captureRot: W,
		captureWorld: P,
		residuals,
		meanResidual: rv.reduce((a, b) => a + b, 0) / rv.length,
	};
}

/** Column-major 4x4 of a joint's capture-pose world transform. */
export function captureMatrix(fit, j) {
	const R = fit.captureRot[j], p = fit.captureWorld[j];
	return [R[0][0], R[1][0], R[2][0], 0, R[0][1], R[1][1], R[2][1], 0, R[0][2], R[1][2], R[2][2], 0, p[0], p[1], p[2], 1];
}
