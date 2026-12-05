#!/usr/bin/env node
// build-splat-scan-variants: derive the rejection scans the /splat-avatar tests
// need from the real MIT sample scan, so every scan used in testing is real
// captured data with a known licence (scripts/fetch-splat-scans.mjs).
//
//   sample4-bystander.ply  the capture with every splat of the scanned person
//                          removed. A second man stands behind a record shelf
//                          in the same room, half hidden by it, so the creator
//                          must reject this scan as "part of the body is
//                          missing" (his right leg is behind the shelf).
//   sample4-empty.ply      the bystander scan with the bystander cut out too,
//                          using the landmarks the creator triangulated for
//                          him (tests/fixtures/splat-scan/sample4-bystander.json):
//                          a record shelf, a speaker and a screen with nobody
//                          there. The creator must reject it as "not a person".
//   sample4-sitting.ply    the person re-posed into a seated position (hips and
//                          knees bent 90 degrees, feet on the floor) through the
//                          skeleton and per-splat binding the rig itself fits to
//                          this scan. Positions and orientations of the splats
//                          are moved; their view-dependent colour (SH) is left
//                          as captured. The creator must reject it as "not
//                          standing".
//
// Inputs: .cache/splat-scans/sample4.ply and the landmark fixtures
// tests/fixtures/splat-scan/sample4.json and sample4-bystander.json recorded by
// scripts/capture-splat-scan-fixture.mjs. Outputs go to the gitignored
// .cache/splat-scans/ beside the source scan and are never committed.
//
// Usage: node scripts/build-splat-scan-variants.mjs
// On a fresh checkout without sample4-bystander.json, run it once, capture the
// bystander scan (node scripts/capture-splat-scan-fixture.mjs
// .cache/splat-scans/sample4-bystander.ply), then run it again for the empty scan.

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPlyCenters, rewritePly } from '../src/splat-avatar/scan/ply.js';
import { estimateOrientation } from '../src/splat-avatar/scan/orient.js';
import { computeKeepMask, defaultCropBox, keptCanonicalCenters } from '../src/splat-avatar/scan/crop.js';
import { parseTemplate } from '../src/splat-avatar/scan/template.js';
import { fitBody } from '../src/splat-avatar/scan/fit-body.js';
import { CORE_LANDMARKS } from '../src/splat-avatar/scan/landmarks.js';
import { triangulateLandmarks } from '../src/splat-avatar/scan/triangulate.js';
import { applyMat4, axisAngle, mat3Mul, mat3MulVec, normalize, sub } from '../src/splat-avatar/scan/geometry.js';
import { SCAN_CACHE_DIR, scanPath } from './fetch-splat-scans.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'splat-scan', 'sample4.json');
const BYSTANDER_FIXTURE = join(ROOT, 'tests', 'fixtures', 'splat-scan', 'sample4-bystander.json');
const TEMPLATE = join(ROOT, 'public', 'avatars', 'parametric-base.glb');
const METRIC_RANGE = [1.2, 2.3];

/** Inverse of an affine column-major 4x4. */
function invertAffine(m) {
	const a = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]];
	const det = a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
	const inv = [
		[(a[1][1] * a[2][2] - a[1][2] * a[2][1]) / det, (a[0][2] * a[2][1] - a[0][1] * a[2][2]) / det, (a[0][1] * a[1][2] - a[0][2] * a[1][1]) / det],
		[(a[1][2] * a[2][0] - a[1][0] * a[2][2]) / det, (a[0][0] * a[2][2] - a[0][2] * a[2][0]) / det, (a[0][2] * a[1][0] - a[0][0] * a[1][2]) / det],
		[(a[1][0] * a[2][1] - a[1][1] * a[2][0]) / det, (a[0][1] * a[2][0] - a[0][0] * a[2][1]) / det, (a[0][0] * a[1][1] - a[0][1] * a[1][0]) / det],
	];
	const t = mat3MulVec(inv, [m[12], m[13], m[14]]);
	return { linear: inv, offset: [-t[0], -t[1], -t[2]] };
}

/** Row-major 3x3 rotation to a unit quaternion [w, x, y, z]. */
function quatFromMat3(r) {
	const tr = r[0][0] + r[1][1] + r[2][2];
	let w, x, y, z;
	if (tr > 0) {
		const s = Math.sqrt(tr + 1) * 2;
		w = s / 4; x = (r[2][1] - r[1][2]) / s; y = (r[0][2] - r[2][0]) / s; z = (r[1][0] - r[0][1]) / s;
	} else if (r[0][0] > r[1][1] && r[0][0] > r[2][2]) {
		const s = Math.sqrt(1 + r[0][0] - r[1][1] - r[2][2]) * 2;
		w = (r[2][1] - r[1][2]) / s; x = s / 4; y = (r[0][1] + r[1][0]) / s; z = (r[0][2] + r[2][0]) / s;
	} else if (r[1][1] > r[2][2]) {
		const s = Math.sqrt(1 + r[1][1] - r[0][0] - r[2][2]) * 2;
		w = (r[0][2] - r[2][0]) / s; x = (r[0][1] + r[1][0]) / s; y = s / 4; z = (r[1][2] + r[2][1]) / s;
	} else {
		const s = Math.sqrt(1 + r[2][2] - r[0][0] - r[1][1]) * 2;
		w = (r[1][0] - r[0][1]) / s; x = (r[0][2] + r[2][0]) / s; y = (r[1][2] + r[2][1]) / s; z = s / 4;
	}
	const n = Math.hypot(w, x, y, z);
	return [w / n, x / n, y / n, z / n];
}

const quatMul = (a, b) => [
	a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
	a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
	a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
	a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
];

/** Rigid transform { R (row-major 3x3), t }: rotation by R about point p. */
const aboutPoint = (R, p) => ({ R, t: sub(p, mat3MulVec(R, p)) });
const compose = (a, b) => ({ R: mat3Mul(a.R, b.R), t: mat3MulVec(a.R, b.t).map((v, i) => v + a.t[i]) });
const applyRigid = (T, p) => mat3MulVec(T.R, p).map((v, i) => v + T.t[i]);
const IDENTITY = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };

function subtree(tpl, root) {
	const out = new Set([root]);
	const stack = [root];
	while (stack.length) for (const c of tpl.children[stack.pop()]) { out.add(c); stack.push(c); }
	return out;
}

/** Per-joint rigid transforms that seat the captured body: hips and knees at 90 degrees, heels back on the floor. */
function seatedTransforms(tpl, restMatrices, landmarks) {
	const jointPos = (j) => [restMatrices[j * 16 + 12], restMatrices[j * 16 + 13], restMatrices[j * 16 + 14]];
	const axis = normalize(sub(landmarks.left_hip, landmarks.right_hip));
	const T = tpl.names.map(() => IDENTITY);
	let rise = 0;
	for (const side of ['Left', 'Right']) {
		const hip = tpl.byName[`${side}UpLeg`], knee = tpl.byName[`${side}Leg`];
		const flexHip = aboutPoint(axisAngle(axis, -Math.PI / 2), jointPos(hip));
		const kneeSeated = applyRigid(flexHip, jointPos(knee));
		const flexKnee = compose(aboutPoint(axisAngle(axis, Math.PI / 2), kneeSeated), flexHip);
		for (const j of subtree(tpl, hip)) T[j] = flexHip;
		for (const j of subtree(tpl, knee)) T[j] = flexKnee;
		const heel = landmarks[`${side.toLowerCase()}_heel`];
		rise = Math.max(rise, applyRigid(flexKnee, heel)[1] - heel[1]);
	}
	const drop = { R: IDENTITY.R, t: [0, -rise, 0] };
	return T.map((t) => compose(drop, t));
}

/** Distance from point p to the segment a-b. */
function segmentDistance(p, a, b) {
	const ab = sub(b, a), ap = sub(p, a);
	const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
	const t = len2 ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2)) : 0;
	return Math.hypot(ap[0] - t * ab[0], ap[1] - t * ab[1], ap[2] - t * ab[2]);
}

/**
 * Capsules (segment a-b, radius in metres) that enclose a standing person, from
 * triangulated landmarks in the canonical frame. A leg whose knee or ankle was
 * hidden is covered by a column from the hip down to the floor.
 */
function bodyCapsules(P) {
	const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);
	const floorUnder = (p) => [p[0], 0, p[2]];
	const hipMid = mid(P.left_hip, P.right_hip);
	const shoulderMid = mid(P.left_shoulder, P.right_shoulder);
	const head = [P.nose, P.left_ear, P.right_ear].reduce((s, p) => s.map((v, i) => v + p[i] / 3), [0, 0, 0]);
	const caps = [
		[head, head, 0.19],
		[P.left_shoulder, P.right_shoulder, 0.15],
		[shoulderMid, hipMid, 0.27],
		[hipMid, floorUnder(hipMid), 0.2],
	];
	for (const side of ['left', 'right']) {
		const at = (k) => P[`${side}_${k}`];
		caps.push([at('shoulder'), at('hip'), 0.2]);
		const arm = ['shoulder', 'elbow', 'wrist', 'index'].map(at).filter(Boolean);
		for (let i = 1; i < arm.length; i++) caps.push([arm[i - 1], arm[i], i === 1 ? 0.13 : 0.11]);
		if (at('knee') && at('ankle')) {
			caps.push([at('hip'), at('knee'), 0.16], [at('knee'), at('ankle'), 0.14]);
			if (at('heel') && at('foot_index')) caps.push([at('heel'), at('foot_index'), 0.12]);
		} else {
			caps.push([at('hip'), floorUnder(at('hip')), 0.18]);
		}
	}
	return caps;
}

async function main() {
	const fixture = JSON.parse(await readFile(FIXTURE, 'utf8'));
	if (!fixture.outcome?.ok) throw new Error(`${FIXTURE} records a rejected rig; capture sample4 again first`);
	const source = scanPath('sample4');
	const bytes = new Uint8Array(await readFile(source));
	const scan = readPlyCenters(bytes);
	const { header } = scan;

	// The person, exactly as the rig cropped it: the default box with the landmarks as body seeds.
	const frame = estimateOrientation(scan);
	const scale = frame.height < METRIC_RANGE[0] || frame.height > METRIC_RANGE[1] ? 1.7 / frame.height : 1;
	const H = frame.height * scale;
	const crop = computeKeepMask({
		positions: scan.positions,
		opacities: scan.opacities,
		matrix: fixture.matrix,
		box: defaultCropBox({ height: H, radius: frame.radius * scale }),
		height: H,
		seeds: CORE_LANDMARKS.map((k) => fixture.landmarks[k]).filter(Boolean),
	});
	console.log(`[variants] person: ${crop.kept} of ${scan.count} splats`);

	// 1. The room without the scanned person, where the bystander remains.
	const bystander = rewritePly(bytes, { keep: (i) => !crop.keep[i] });
	await writeFile(join(SCAN_CACHE_DIR, 'sample4-bystander.ply'), bystander);
	console.log(`[variants] wrote sample4-bystander.ply (${scan.count - crop.kept} splats)`);

	// 2. The room with nobody: the bystander cut out with capsules around the
	// landmarks the creator triangulated for him, in the frame his views were
	// rendered in (the automatic orientation of the bystander scan).
	if (existsSync(BYSTANDER_FIXTURE)) {
		const seen = JSON.parse(await readFile(BYSTANDER_FIXTURE, 'utf8'));
		if (!seen.detections) throw new Error(`${BYSTANDER_FIXTURE} holds no detections; capture sample4-bystander.ply again`);
		const room = readPlyCenters(bystander);
		const roomFrame = estimateOrientation(room);
		const tri = triangulateLandmarks(seen.detections.map((d) => ({ camera: d.camera, landmarks: d.landmarks })));
		const caps = bodyCapsules(tri.points);
		const inBody = new Uint8Array(room.count);
		let cut = 0;
		for (let i = 0; i < room.count; i++) {
			const c = applyMat4(roomFrame.matrix, [room.positions[i * 3], room.positions[i * 3 + 1], room.positions[i * 3 + 2]]);
			if (caps.some(([a, b, r]) => segmentDistance(c, a, b) < r)) { inBody[i] = 1; cut++; }
		}
		await writeFile(join(SCAN_CACHE_DIR, 'sample4-empty.ply'), rewritePly(bystander, { keep: (i) => !inBody[i] }));
		console.log(`[variants] wrote sample4-empty.ply (bystander's ${cut} splats cut, ${room.count - cut} left)`);
	} else {
		console.log(`[variants] skipped sample4-empty.ply: capture ${BYSTANDER_FIXTURE} from sample4-bystander.ply first`);
	}

	// 3. The seated person, through the rig's own skeleton and binding.
	const tpl = parseTemplate(new Uint8Array(await readFile(TEMPLATE)));
	const centers = keptCanonicalCenters(scan.positions, crop.keep, fixture.matrix);
	const height = Math.max(crop.bounds.max[1], H * 0.5);
	const body = fitBody({ tpl, landmarks: fixture.landmarks, centers, height });
	const seat = seatedTransforms(tpl, body.restMatrices, fixture.landmarks);
	const M = fixture.matrix;
	const toCanon = [[M[0], M[4], M[8]], [M[1], M[5], M[9]], [M[2], M[6], M[10]]];
	const s = Math.cbrt(Math.abs(toCanon[0][0] * (toCanon[1][1] * toCanon[2][2] - toCanon[1][2] * toCanon[2][1]) - toCanon[0][1] * (toCanon[1][0] * toCanon[2][2] - toCanon[1][2] * toCanon[2][0]) + toCanon[0][2] * (toCanon[1][0] * toCanon[2][1] - toCanon[1][1] * toCanon[2][0])));
	const qFrame = quatFromMat3(toCanon.map((row) => row.map((v) => v / s)));
	const qFrameInv = [qFrame[0], -qFrame[1], -qFrame[2], -qFrame[3]];
	const back = invertAffine(M);
	const jointQuat = seat.map((t) => quatFromMat3(t.R));

	const prop = (name) => header.properties.find((p) => p.name === name);
	const [px, py, pz] = ['x', 'y', 'z'].map(prop);
	const rot = ['rot_0', 'rot_1', 'rot_2', 'rot_3'].map(prop);
	const keptIndex = new Int32Array(scan.count).fill(-1);
	for (let i = 0, k = 0; i < scan.count; i++) if (crop.keep[i]) keptIndex[i] = k++;

	const sitting = rewritePly(bytes, {
		edit(i, view, row) {
			const k = keptIndex[i];
			if (k < 0) return;
			const c = [centers[k * 3], centers[k * 3 + 1], centers[k * 3 + 2]];
			const pos = [0, 0, 0];
			let q = [0, 0, 0, 0];
			for (let n = 0; n < 4; n++) {
				const w = body.weights[k * 4 + n] / 255;
				if (!w) continue;
				const j = body.joints[k * 4 + n];
				const p = applyRigid(seat[j], c);
				for (let a = 0; a < 3; a++) pos[a] += w * p[a];
				// Blend quaternions in one hemisphere, then normalise.
				const jq = jointQuat[j];
				const sign = q[0] * jq[0] + q[1] * jq[1] + q[2] * jq[2] + q[3] * jq[3] < 0 ? -1 : 1;
				for (let a = 0; a < 4; a++) q[a] += sign * w * jq[a];
			}
			const qn = Math.hypot(...q) || 1;
			q = q.map((v) => v / qn);
			const p = mat3MulVec(back.linear, pos).map((v, a) => v + back.offset[a]);
			view.setFloat32(row + px.offset, p[0], true);
			view.setFloat32(row + py.offset, p[1], true);
			view.setFloat32(row + pz.offset, p[2], true);
			if (rot.every(Boolean)) {
				const q0 = rot.map((r) => view.getFloat32(row + r.offset, true));
				const q0n = Math.hypot(...q0) || 1;
				// Payload rotation, moved into the canonical frame, posed, and moved back.
				const out = quatMul(qFrameInv, quatMul(q, quatMul(qFrame, q0.map((v) => v / q0n))));
				rot.forEach((r, a) => view.setFloat32(row + r.offset, out[a] * q0n, true));
			}
		},
	});
	await writeFile(join(SCAN_CACHE_DIR, 'sample4-sitting.ply'), sitting);
	const seatedHip = applyRigid(seat[tpl.byName.LeftUpLeg], fixture.landmarks.left_hip)[1];
	console.log(`[variants] wrote sample4-sitting.ply (person seated, hips ${seatedHip.toFixed(2)} above the floor)`);
}

main().catch((err) => {
	console.error(`[variants] ${err.stack || err.message}`);
	process.exit(1);
});
