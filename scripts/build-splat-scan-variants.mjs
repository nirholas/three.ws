#!/usr/bin/env node
// build-splat-scan-variants: derive the two rejection scans the /splat-avatar
// tests need from the real MIT sample scan, so every scan used in testing is
// real captured data with a known licence (scripts/fetch-splat-scans.mjs).
//
//   sample4-empty.ply    the same capture with every splat of the person
//                        removed: the room with nobody in it. The creator must
//                        reject it as "not a person".
//   sample4-sitting.ply  the person re-posed into a seated position (hips and
//                        knees bent 90 degrees, feet on the floor) through the
//                        skeleton and per-splat binding the rig itself fits to
//                        this scan. Positions and orientations of the splats are
//                        moved; their view-dependent colour (SH) is left as
//                        captured. The creator must reject it as "not standing".
//
// Inputs: .cache/splat-scans/sample4.ply and the landmark fixture
// tests/fixtures/splat-scan/sample4.json recorded from it by
// scripts/capture-splat-scan-fixture.mjs. Outputs go to the gitignored
// .cache/splat-scans/ beside the source scan and are never committed.
//
// Usage: node scripts/build-splat-scan-variants.mjs

import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPlyCenters, rewritePly } from '../src/splat-avatar/scan/ply.js';
import { estimateOrientation } from '../src/splat-avatar/scan/orient.js';
import { computeKeepMask, defaultCropBox, keptCanonicalCenters } from '../src/splat-avatar/scan/crop.js';
import { parseTemplate } from '../src/splat-avatar/scan/template.js';
import { fitBody } from '../src/splat-avatar/scan/fit-body.js';
import { CORE_LANDMARKS } from '../src/splat-avatar/scan/landmarks.js';
import { axisAngle, mat3Mul, mat3MulVec, normalize, sub } from '../src/splat-avatar/scan/geometry.js';
import { SCAN_CACHE_DIR, scanPath } from './fetch-splat-scans.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(ROOT, 'tests', 'fixtures', 'splat-scan', 'sample4.json');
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

	// 1. The empty room.
	const empty = rewritePly(bytes, { keep: (i) => !crop.keep[i] });
	await writeFile(join(SCAN_CACHE_DIR, 'sample4-empty.ply'), empty);
	console.log(`[variants] wrote sample4-empty.ply (${scan.count - crop.kept} splats)`);

	// 2. The seated person, through the rig's own skeleton and binding.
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
