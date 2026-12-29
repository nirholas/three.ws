// Scan to avatar without a browser: a made-up person is turned into a splat PLY
// in an awkward frame, and every stage that needs no GPU runs on it. Landmarks
// are the true joints projected into the ring cameras.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Matrix4, Vector3 } from 'three';
import {
	CORE_LANDMARKS, FIT_LIMITS, POSE_LANDMARKS, checkPose, computeKeepMask, defaultCropBox, estimateOrientation, fitBody, fitSkeleton,
	keptCanonicalCenters, parseSplatAvatarGlb, parseTemplate, project, readPlyCenters, refineOrientationFromLandmarks,
	ringCameras, triangulateLandmarks, writeSplatAvatarGlb,
} from '../src/index.js';
import { distance, applyMat4 } from '../src/scan/geometry.js';
import { PointGrid, fitProxyToSplats, vertexNormals } from '../src/scan/proxy-fit.js';
import { MIRROR } from '../src/scan/landmarks.js';
import { bodyGlb, bodyLandmarks, detection, makeBody, makeScanPly, rigid } from './helpers/body.js';

const PERSON = { scale: 1.06, armDeg: 38, legScale: 1.04 };
const person = makeBody(PERSON);
const truth = bodyLandmarks(person, PERSON.scale);
// The scan is Y-down, off centre, and the person faces nowhere in particular.
const place = rigid('x', 172, [3, -1, 2]);
const inPayload = Object.fromEntries(Object.entries(truth).map(([k, p]) => [k, applyMat4(place, p)]));
const ply = makeScanPly(person, { count: 90_000, floor: 1.6, place });
const scan = readPlyCenters(ply);
const viewsOf = (landmarks, cameras = ringCameras({ height: 1.9, radius: 0.6 })) => cameras.map((camera) => ({ camera, landmarks: detection(camera, landmarks, project) }));

test('a Y-down scan with a floor is stood upright on y = 0', () => {
	const frame = estimateOrientation(scan);
	assert.equal(frame.method, 'floor');
	const head = applyMat4(frame.matrix, inPayload.nose), foot = applyMat4(frame.matrix, inPayload.left_heel);
	assert.ok(Math.abs(head[1] - truth.nose[1]) < 0.02, `nose at ${head[1]}, expected ${truth.nose[1]}`);
	assert.ok(foot[1] > -0.02 && foot[1] < 0.1);
	assert.ok(Math.hypot(head[0], head[2]) < 0.25, 'the person stands at the origin');
});

test('from splats to a bound avatar file, inside the acceptance limits', () => {
	const guess = estimateOrientation(scan);
	const seen = Object.fromEntries(Object.entries(inPayload).map(([k, p]) => [k, applyMat4(guess.matrix, p)]));
	const tri = triangulateLandmarks(viewsOf(seen));
	const { frame } = refineOrientationFromLandmarks(guess, tri.points);
	const landmarks = Object.fromEntries(Object.entries(inPayload).map(([k, p]) => [k, applyMat4(frame.matrix, p)]));
	assert.ok(landmarks.left_shoulder[0] > 0.1 && landmarks.nose[2] > 0.05, 'the refined frame faces +Z with the left side at +X');
	assert.equal(checkPose(landmarks).pose, 'A');

	const crop = computeKeepMask({ ...scan, matrix: frame.matrix, box: defaultCropBox(frame), height: frame.height, seeds: CORE_LANDMARKS.map((k) => landmarks[k]) });
	assert.ok(crop.bounds.min[1] >= frame.height * 0.012, 'the ground is gone');
	const centers = keptCanonicalCenters(scan.positions, crop.keep, frame.matrix);
	const height = crop.bounds.max[1];
	const steps = [];
	const tpl = parseTemplate(bodyGlb());
	const body = fitBody({ tpl, landmarks, centers, height, onStep: (s) => steps.push(s) });
	assert.deepEqual(steps, ['skeleton', 'proxy', 'binding']);
	assert.ok(body.fit.meanResidual < height * FIT_LIMITS.skeletonResidual, `residual ${body.fit.meanResidual}`);
	assert.ok(body.proxy.coverage >= FIT_LIMITS.proxyCoverage, `coverage ${body.proxy.coverage}`);
	assert.ok(body.binding.within >= FIT_LIMITS.bindingWithin, `within ${body.binding.within}`);

	// Splats around the middle of the left forearm must follow the left forearm.
	const names = tpl.names.map((n) => n.replace('mixamorig:', ''));
	const mid = landmarks.left_elbow.map((v, a) => (v + landmarks.left_wrist[a]) / 2);
	const near = [];
	for (let i = 0; i < crop.kept; i++) if (distance(centers.subarray(i * 3, i * 3 + 3), mid) < 0.06) near.push(names[body.joints[i * 4]]);
	assert.ok(near.length > 50);
	assert.ok(near.filter((n) => n === 'LeftForeArm').length > near.length * 0.9);

	const keptPly = makeScanPly(person, { count: crop.kept });
	const glb = writeSplatAvatarGlb({ glb: body.proxyGlb, splatBytes: keptPly, joints: body.joints, weights: body.weights, restMatrices: body.restMatrices, splatMatrix: frame.matrix });
	const parsed = parseSplatAvatarGlb(glb);
	assert.equal(parsed.count, crop.kept);
	assert.equal(parsed.json.nodes[parsed.json.skins[0].joints[0]].name, 'Hips');

	// Half a person: the template finds no surface for the rest, which rigScan reports as a bad fit.
	const hip = landmarks.left_hip[1];
	const legs = [];
	for (let i = 0; i < centers.length; i += 3) if (centers[i + 1] < hip) legs.push(...centers.subarray(i, i + 3));
	assert.ok(fitBody({ tpl, landmarks, centers: Float32Array.from(legs), height }).proxy.coverage < FIT_LIMITS.proxyCoverage);
});

test('triangulation recovers the joints, and ignores a view that is wrong', () => {
	const views = viewsOf(truth);
	const good = triangulateLandmarks(views);
	assert.equal(good.viewsWithPose, 12);
	for (const k of POSE_LANDMARKS) assert.ok(distance(good.points[k], truth[k]) < 1e-3, k);
	views[3].landmarks = views[3].landmarks.map((l) => ({ ...l, x: l.x + 0.15 }));
	const bad = triangulateLandmarks(views);
	for (const k of CORE_LANDMARKS) {
		assert.equal(bad.detail[k].inliers, 11, k);
		assert.ok(distance(bad.points[k], truth[k]) < 1e-3, k);
	}
});

test('triangulation undoes a left/right swap in back views', () => {
	const views = viewsOf(truth);
	for (const i of [3, 4]) views[i].landmarks = MIRROR.map((m) => views[i].landmarks[m]);
	const r = triangulateLandmarks(views);
	assert.deepEqual(r.swapped, [3, 4]);
	assert.ok(distance(r.points.left_wrist, truth.left_wrist) < 1e-3);
});

test('without a floor the body axis is used', () => {
	const alone = readPlyCenters(makeScanPly(person, { count: 30_000, place: rigid('z', 90, [5, 0, 0]) }));
	const frame = estimateOrientation(alone);
	assert.equal(frame.method, 'principal-axis');
	assert.ok(Math.abs(frame.up[0]) > 0.99);
	assert.ok(Math.abs(frame.height - 1.86) < 0.08, `height ${frame.height}`);
});

test('the avatar file holds the pose of the scan, and a body mesh in its bind pose', async () => {
	const height = 1.82;
	const centers = readPlyCenters(makeScanPly(person, { count: 60_000 })).positions;
	const { proxyGlb, restMatrices } = fitBody({ tpl: parseTemplate(bodyGlb()), landmarks: truth, centers, height });
	const { scene } = await new GLTFLoader().parseAsync(proxyGlb, '');
	scene.updateMatrixWorld(true);
	const mesh = scene.getObjectByName('Body');
	const { bones, boneInverses } = mesh.skeleton;
	const rest = bones.map((_, j) => new Matrix4().fromArray(restMatrices, j * 16));

	bones.forEach((bone, j) => {
		const bind = bone.matrixWorld.clone().multiply(boneInverses[j]).elements;
		new Matrix4().elements.forEach((v, i) => assert.ok(Math.abs(bind[i] - v) < 1e-5, `${bone.name} opens in its bind pose`));
		const parent = bones.indexOf(bone.parent);
		if (parent < 0) return;
		const reached = bone.position.clone().applyMatrix4(rest[parent]);
		assert.ok(reached.distanceTo(new Vector3().setFromMatrixPosition(rest[j])) < 1e-4, `${bone.name} hangs on its parent in the scan's pose`);
	});

	bones.forEach((bone, j) => bone.matrixWorld.copy(rest[j]));
	mesh.skeleton.update();
	const grid = new PointGrid(centers, height * 0.015);
	const n = mesh.geometry.attributes.position.count, v = new Vector3();
	let on = 0;
	for (let i = 0; i < n; i++) {
		mesh.getVertexPosition(i, v);
		if (grid.nearest(v.x, v.y, v.z, height * 0.03) >= 0) on++;
	}
	assert.ok(on > n * 0.98, `${on} of ${n} vertices lie on the scan`);
});

test('the skeleton takes the bone lengths and the head turn of the person', () => {
	const tpl = parseTemplate(bodyGlb());
	const lm = bodyLandmarks(makeBody({ legScale: 1.2 }));
	const turn = rigid('y', 35);
	for (const k of ['left_ear', 'right_ear']) lm[k] = applyMat4(turn, lm[k]);
	const fit = fitSkeleton(tpl, lm);
	for (const [joint, k] of [['LeftLeg', 'left_knee'], ['RightLeg', 'right_knee'], ['LeftFoot', 'left_ankle'], ['LeftForeArm', 'left_elbow'], ['RightHand', 'right_wrist']]) {
		const miss = distance(fit.captureWorld[tpl.byName[joint]], lm[k]);
		assert.ok(miss < 0.01, `${joint} misses by ${miss}`);
	}
	const left = fit.captureRot[tpl.byName.Head].map((row) => row[0]);
	assert.ok(distance(left, applyMat4(turn, [1, 0, 0])) < 0.02, `head's left is ${left}`);
});

test('the body surface moves out to the splats', () => {
	const { positions, index } = makeBody();
	const normals = vertexNormals(positions, index);
	const centers = positions.map((v, i) => v + normals[i] * 0.02);
	const r = fitProxyToSplats(positions, index, Float32Array.from([...centers, ...centers, ...centers]), { height: 1.76 });
	assert.ok(Math.abs(r.meanAbsOffset - 0.02) < 0.006, `moved ${r.meanAbsOffset}`);
});
