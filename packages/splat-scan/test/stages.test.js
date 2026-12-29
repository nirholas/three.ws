import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
	MAX_SCAN_BYTES, MAX_SCAN_SPLATS, ScanError, SCAN_ERROR_CODES, checkPose, computeKeepMask, createPoseDetector, describeScanError, estimateOrientation,
	filterPackedSplats, fitSkeleton, flipFrame, loadTemplate, parseTemplate, prepareScan, readPlyCenters, refineOrientationFromLandmarks, turnFrame,
} from '../src/index.js';
import { scanIntakeError } from '../src/rig-from-scan.js';
import { frameMatrix, sampleSplats } from '../src/scan/orient.js';
import { applyMat4, distance } from '../src/scan/geometry.js';
import { decodeScan } from '../src/scan/spark-scan.js';
import { readGlb, writeGlb } from '../src/format.js';
import { bodyGlb, bodyLandmarks, makeBody } from './helpers/body.js';

const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const text = (s) => new TextEncoder().encode(s);

// ---- orientation

test('the orientation sample covers the whole file', () => {
	for (const n of [100_000, 1_000_000]) {
		const idx = sampleSplats(new Float32Array(n * 3), null);
		assert.equal(idx.length, 80_000);
		assert.ok(idx.at(-1) > n * 0.99, `${n} splats: last one sampled is ${idx.at(-1)}`);
	}
});

test('the orientation sample leaves out faint and non-finite splats', () => {
	const positions = Float32Array.of(0, 0, 0, NaN, 0, 0, 0, Infinity, 0, 1, 1, 1);
	assert.deepEqual([...sampleSplats(positions, Float32Array.of(1, 1, 1, 0.1))], [0]);
});

test('splats that all sit on one point are refused', () => {
	assert.throws(() => estimateOrientation({ positions: new Float32Array(3000) }), { code: 'no_volume' });
});

/** A person 2 high standing on the ground at (1, 0, 0), facing +Z. */
const upright = () => {
	const up = [0, 1, 0], forward = [0, 0, 1], base = [1, 0, 0];
	return { up, forward, base, height: 2, radius: 0.5, floor: { normal: up, d: 0 }, method: 'floor', matrix: frameMatrix(up, forward, base) };
};

test('turning takes degrees, and flipping puts the head on the floor', () => {
	const turned = turnFrame(upright(), 90);
	assert.ok(distance(turned.forward, [1, 0, 0]) < 1e-9);
	assert.ok(distance(applyMat4(turned.matrix, [2, 0.5, 0]), [0, 0.5, 1]) < 1e-9, 'what it faces is ahead');
	const flipped = flipFrame(upright());
	assert.ok(Math.abs(applyMat4(flipped.matrix, [1, 2, 0])[1]) < 1e-9);
	assert.ok(Math.abs(applyMat4(flipped.matrix, [1, 0, 0])[1] - 2) < 1e-9);
});

test('a leaning person does not tilt a measured floor', () => {
	const lean = Math.tan((8 * Math.PI) / 180);
	const lm = Object.fromEntries(Object.entries(bodyLandmarks(makeBody())).map(([k, [x, y, z]]) => [k, [x, y, z + y * lean]]));
	const r = refineOrientationFromLandmarks(upright(), lm);
	assert.ok(Math.abs(r.upCorrectionDeg - 8) < 1, `${r.upCorrectionDeg}`);
	assert.deepEqual(r.frame.up, [0, 1, 0]);
	const noFloor = refineOrientationFromLandmarks({ ...upright(), floor: null }, lm);
	assert.ok(noFloor.frame.up[2] > 0.1, 'without a floor the body decides');
});

// ---- crop

/** A solid 0.2 x 1 x 0.2 column of splats, and another one `gap` away with a third of them. */
function columns(gap) {
	const p = [];
	for (let x = 0; x < 0.2; x += 0.01) for (let y = 0; y < 1; y += 0.01) for (let z = 0; z < 0.2; z += 0.01) p.push(x, y, z);
	const first = p.length / 3;
	for (let x = 0; x < 0.2; x += 0.01) for (let y = 0; y < 0.33; y += 0.01) for (let z = 0; z < 0.2; z += 0.01) p.push(x + 0.2 + gap, y, z);
	return { positions: Float32Array.from(p), first };
}
const box = { min: [-1, 0, -1], max: [2, 1.1, 1] };

test('crop drops the floor band and what is not connected to the body', () => {
	const { positions, first } = columns(0.1);
	const r = computeKeepMask({ positions, matrix: I, box, height: 1 });
	assert.ok(r.removed.floor > 0);
	assert.ok(r.kept > 0 && r.kept < first);
	assert.ok(r.keep.subarray(first).every((k) => k === 0));
	assert.ok(r.bounds.min[1] >= 0.012);
	// A landmark on the smaller column says that one is the person.
	const seeded = computeKeepMask({ positions, matrix: I, box, height: 1, seeds: [[0.4, 0.2, 0.1]] });
	assert.ok(seeded.keep.subarray(0, first).every((k) => k === 0));
	assert.ok(seeded.kept > 0);
});

test('faint splats are dropped, and haze does not join two objects', () => {
	const { positions, first } = columns(0.1);
	const haze = [];
	for (let x = 0.2; x < 0.3; x += 0.005) for (let y = 0.1; y < 0.3; y += 0.01) haze.push(x, y, 0.1);
	const all = Float32Array.from([...positions, ...haze, 0.1, 0.5, 0.1]);
	const n = positions.length / 3, last = all.length / 3 - 1;
	const opacities = new Float32Array(last + 1).fill(1);
	opacities.fill(0.1, n);
	opacities[last] = 0.03;
	const r = computeKeepMask({ positions: all, opacities, matrix: I, box, height: 1 });
	assert.equal(r.removed.opacity, 1);
	assert.equal(r.keep[last], 0);
	assert.ok(r.kept > 0 && r.keep.subarray(first, n).every((k) => k === 0));
});

test('crop never keeps a splat without a position', () => {
	const { positions } = columns(0.1);
	const bad = positions.length / 3;
	const withNaN = new Float32Array(positions.length + 6);
	withNaN.set(positions);
	withNaN.set([NaN, NaN, NaN, Infinity, 0.5, 0], positions.length);
	const r = computeKeepMask({ positions: withNaN, matrix: I, box: { min: [0, 0, 0], max: [1, 1, 1] }, height: 1, removeFloor: false });
	assert.equal(r.keep[bad], 0);
	assert.equal(r.keep[bad + 1], 0);
	assert.ok(r.bounds.max.every(Number.isFinite));
});

test('a huge crop box costs nothing, and splats spread over a huge area are refused', () => {
	const { positions } = columns(0.1);
	const vast = { min: [-1e6, 0, -1e6], max: [1e6, 1e6, 1e6] };
	assert.equal(computeKeepMask({ positions, matrix: I, box: vast, height: 1 }).kept, computeKeepMask({ positions, matrix: I, box, height: 1 }).kept);
	const far = Float32Array.of(0, 0.5, 0, 1e5, 1e5, 1e5);
	assert.throws(() => computeKeepMask({ positions: far, matrix: I, box: vast, height: 1 }), /smaller box/);
	assert.throws(() => computeKeepMask({ positions, matrix: I, box, height: 0 }), /positive/);
});

test('a second box in another frame cuts too', () => {
	const { positions } = columns(0.1);
	const shifted = [...I.slice(0, 12), 0, -0.5, 0, 1];
	const r = computeKeepMask({ positions, matrix: I, box, height: 1, clip: { matrix: shifted, box: { min: [-9, -9, -9], max: [9, 0, 9] } } });
	assert.ok(r.bounds.max[1] <= 0.5 && r.bounds.max[1] > 0.45);
});

// ---- pose

const standing = () => bodyLandmarks(makeBody());
/** Moves elbow and wrist of one arm to `dir` from the shoulder. */
function aim(lm, side, dir) {
	const s = lm[`${side}_shoulder`];
	lm[`${side}_elbow`] = s.map((v, a) => v + dir[a] * 0.28);
	lm[`${side}_wrist`] = s.map((v, a) => v + dir[a] * 0.54);
	return lm;
}

test('A-pose and T-pose pass', () => {
	assert.equal(checkPose(standing()).pose, 'A');
	assert.equal(checkPose(aim(aim(standing(), 'left', [1, 0, 0]), 'right', [-1, 0, 0])).pose, 'T');
});

test('other poses are refused with their reason', () => {
	assert.equal(checkPose(aim(standing(), 'left', [0, -1, 0])).code, 'pose_arms_down');
	assert.equal(checkPose(aim(standing(), 'left', [0, 1, 0])).code, 'pose_arms_raised');
	const bent = standing();
	bent.left_wrist = bent.left_elbow.map((v, a) => v + [0, 0, 0.26][a]);
	assert.equal(checkPose(bent).code, 'pose_arms_bent');
	const seated = standing();
	for (const s of ['left', 'right']) {
		seated[`${s}_knee`] = seated[`${s}_hip`].map((v, a) => v + [0, 0, 0.42][a]);
		seated[`${s}_ankle`] = seated[`${s}_knee`].map((v, a) => v + [0, -0.43, 0][a]);
	}
	assert.equal(checkPose(seated).code, 'pose_sitting');
	const { left_ankle, ...cut } = standing();
	assert.ok(left_ankle);
	assert.match(checkPose(cut).detail, /left ankle/);
});

test('joints that coincide are refused, not passed', () => {
	const lm = standing();
	lm.left_elbow = lm.left_shoulder;
	assert.deepEqual([checkPose(lm).ok, checkPose(lm).code], [false, 'partial_body']);
});

// ---- template

const edited = (edit) => {
	const { json, bin } = readGlb(bodyGlb());
	edit(json, bin);
	return writeGlb(json, bin);
};

test('the template must be translations only, with the joints the fit needs', () => {
	const tpl = parseTemplate(bodyGlb());
	assert.ok(Math.abs(tpl.height - 1.76) < 0.05, `height ${tpl.height}`);
	assert.throws(() => parseTemplate(edited((j) => { j.nodes[5].rotation = [0, 0.7071, 0, 0.7071]; })), /translations only/);
	assert.throws(() => parseTemplate(edited((j) => { j.nodes[0].scale = [0.01, 0.01, 0.01]; })), /translations only/);
	assert.throws(() => parseTemplate(edited((j) => { j.nodes[5].matrix = I; })), /translations only/);
	assert.throws(() => parseTemplate(edited((j) => { j.nodes.find((n) => n.name === 'mixamorig:LeftArm').name = 'arm.L'; })), /no LeftArm/);
});

test('a broken template is an error, not a hang or a wrong body', () => {
	assert.throws(() => parseTemplate(edited((j) => { (j.nodes[2].children ||= []).push(0); })), /node tree is broken/);
	assert.throws(() => parseTemplate(edited((j) => { j.accessors[0].count = 1e9; })), /runs past/);
	assert.throws(() => parseTemplate(edited((j) => { delete j.accessors[0].bufferView; })), /not supported/);
	assert.throws(() => parseTemplate(edited((j, bin) => {
		const view = j.bufferViews[j.accessors[j.meshes[0].primitives[0].attributes.JOINTS_0].bufferView];
		bin[view.byteOffset] = 200;
	})), /names joint 200/);
});

/** The template without the joints that match `gone`; their vertices and children go to the parent. */
const without = (gone) => edited((json, bin) => {
	const skin = json.skins[0], old = skin.joints;
	const parent = new Map(json.nodes.flatMap((n, i) => (n.children || []).map((c) => [c, i])));
	const dropped = (j) => gone.test(json.nodes[j].name);
	const heir = (j) => { while (dropped(j)) j = parent.get(j); return j; };
	skin.joints = old.filter((j) => !dropped(j));
	const { byteOffset, byteLength } = json.bufferViews[json.accessors[json.meshes[0].primitives[0].attributes.JOINTS_0].bufferView];
	for (let i = byteOffset; i < byteOffset + byteLength; i++) bin[i] = skin.joints.indexOf(heir(old[bin[i]]));
	for (const j of skin.joints) {
		let up = parent.get(j);
		for (; dropped(up); up = parent.get(up)) json.nodes[j].translation = json.nodes[j].translation.map((v, a) => v + json.nodes[up].translation[a]);
		if (up !== parent.get(j)) json.nodes[up].children.push(j);
	}
	json.nodes.forEach((n, i) => { if (n.children) n.children = dropped(i) ? [] : n.children.filter((c) => !dropped(c)); });
	json.accessors[skin.inverseBindMatrices].count = skin.joints.length;
});

test('optional joints may be absent', () => {
	const lm = bodyLandmarks(makeBody());
	for (const gone of [/ToeBase/, /HandMiddle1/, /ToeBase|HeadTop|HandMiddle|HandIndex|HandPinky|Spine/]) {
		const fit = fitSkeleton(parseTemplate(without(gone)), lm);
		assert.ok(fit.meanResidual < 0.035 * 1.76, `${gone}: ${fit.meanResidual}`);
		assert.ok(fit.captureWorld.flat().every(Number.isFinite));
	}
});

test('the hips must be the only joint without a parent', () => {
	assert.throws(() => parseTemplate(edited((j) => {
		const root = j.nodes.push({ name: 'Root', children: [1] }) - 1;
		j.nodes[0].children = j.nodes[0].children.map((c) => (c === 1 ? root : c));
		j.skins[0].joints.push(root);
	})), /Hips must be the only joint.*Root/);
});

test('a template server that never answers is given up on', async () => {
	const server = createServer(() => {});
	await new Promise((r) => server.listen(0, '127.0.0.1', r));
	try {
		await assert.rejects(loadTemplate(`http://127.0.0.1:${server.address().port}/body.glb`, { timeoutMs: 50 }), /did not load within 0.05 s/);
	} finally {
		server.closeAllConnections();
		server.close();
	}
});

// ---- files and errors

test('a file is judged by its bytes before it is decoded', () => {
	const code = (name, bytes, sniffed) => scanIntakeError({ name, bytes, sniffed })?.code ?? null;
	assert.equal(code('notes.txt', text('hello')), 'unsupported_format');
	assert.equal(code('notes.ply', text('hello')), 'decode_failed');
	assert.equal(code('a.splat', new Uint8Array(64)), null);
	assert.equal(code('a.splat', new Uint8Array(65)), 'decode_failed');
	const ply = (n) => text(`ply\nformat binary_little_endian 1.0\nelement vertex ${n}\nproperty float x\nend_header\n`);
	assert.equal(code('a.ply', ply(5), 'ply'), null);
	assert.equal(code('a.ply', ply(MAX_SCAN_SPLATS + 1), 'ply'), 'too_many_splats');
	assert.equal(code('a.splat', { byteLength: (MAX_SCAN_SPLATS + 1) * 32 }), 'too_many_splats');
	assert.equal(code('a.spz', text('hello')), 'decode_failed');
	assert.equal(code('a.rad', text('RAD0'), 'rad'), 'unsupported_format');
	assert.equal(code('a.sog', text('PK'), 'pcsogszip'), null);
	const spz = new DataView(new ArrayBuffer(16));
	spz.setUint32(0, 0x5053474e, true);
	spz.setUint32(8, 4e9, true);
	assert.equal(code('a.spz', new Uint8Array(spz.buffer), 'spz'), 'too_many_splats');
});

test('a PLY header cannot hide its splat count', () => {
	const code = (header) => scanIntakeError({ name: 'a.ply', sniffed: 'ply', bytes: text(`ply\nformat binary_little_endian 1.0\n${header}property float x\nend_header\n`) })?.code ?? null;
	const many = `element vertex ${MAX_SCAN_SPLATS + 1}\n`;
	assert.equal(code(`comment element vertex 5\n${many}`), 'too_many_splats');
	assert.equal(code(`comment x\relement vertex 5\n${many}`), 'too_many_splats');
	assert.equal(code(`comment end_header\n${many}`), 'too_many_splats');
	assert.equal(code(`element vertex 5\n${many}`), 'decode_failed');
	assert.equal(code(`${`comment ${'x'.repeat(100)}\n`.repeat(700)}${many}`), 'decode_failed');
	assert.equal(code('comment made by hand\r\nelement vertex 5\r\n'), null);
});

test('a scan that turns out too large once decoded is refused and released', async () => {
	let disposed = 0;
	const PackedSplats = class { numSplats = MAX_SCAN_SPLATS + 1; dispose() { disposed++; } };
	await assert.rejects(decodeScan({ PackedSplats }, new Uint8Array(4), 'pcsogszip'), { code: 'too_many_splats' });
	assert.equal(disposed, 1);
});

test('a file over the size limit is not read', async () => {
	const arrayBuffer = () => assert.fail('read');
	await assert.rejects(prepareScan({ name: 'a.ply', size: MAX_SCAN_BYTES + 1, arrayBuffer }), { code: 'file_too_large' });
});

test('cropping keeps the view-dependent colour of each splat', () => {
	const words = (n, base) => Uint32Array.from({ length: 3 * n }, (_, i) => base + i);
	const packed = { numSplats: 3, packedArray: words(4, 0), extra: { sh1: words(2, 100), sh2: words(4, 200), sh3: words(4, 300) }, splatEncoding: {} };
	const PackedSplats = class { constructor(o) { Object.assign(this, o); } };
	const r = filterPackedSplats({ PackedSplats }, packed, Uint8Array.of(1, 0, 1));
	assert.equal(r.numSplats, 2);
	assert.deepEqual([...r.packedArray.subarray(0, 8)], [0, 1, 2, 3, 8, 9, 10, 11]);
	assert.deepEqual([...r.extra.sh1.subarray(0, 4)], [100, 101, 104, 105]);
	assert.deepEqual([...r.extra.sh2.subarray(4, 8)], [208, 209, 210, 211]);
	assert.deepEqual([...r.extra.sh3.subarray(4, 8)], [308, 309, 310, 311]);
});

test('readPlyCenters refuses what it cannot read', () => {
	const ply = (body, format = 'binary_little_endian') => text(`ply\nformat ${format} 1.0\n${body}end_header\n`);
	const xyz = 'property float x\nproperty float y\nproperty float z\n';
	assert.throws(() => readPlyCenters(ply(`element vertex 1\n${xyz}`, 'ascii')), /little-endian/);
	assert.throws(() => readPlyCenters(ply(`element vertex abc\n${xyz}`)), /not a number/);
	assert.throws(() => readPlyCenters(ply(`element vertex 4000000000\n${xyz}`)), /truncated/);
	assert.throws(() => readPlyCenters(ply('element vertex 1\nproperty list uchar int x\n')), /list/);
	assert.throws(() => readPlyCenters(text('ply\nend_header')), /not terminated/);
});

test('every scan error has a title and a fix', () => {
	for (const code of SCAN_ERROR_CODES) {
		const d = describeScanError(new ScanError(code, 'measured'));
		assert.ok(d.title && d.fix, code);
		assert.equal(d.detail, 'measured');
	}
	assert.equal(describeScanError(new Error('boom')).code, 'unexpected');
});

// ---- pose detector

function fakeVision({ failOn = [], landmarks = [], hang = false } = {}) {
	const tried = [];
	return {
		tried,
		FilesetResolver: { forVisionTasks: () => (hang ? new Promise(() => {}) : Promise.resolve('files')) },
		PoseLandmarker: {
			async createFromOptions(files, { baseOptions }) {
				tried.push(baseOptions);
				if (failOn.includes(baseOptions.delegate)) throw new Error(`no ${baseOptions.delegate}`);
				return { detect: () => ({ landmarks }), close() {} };
			},
		},
	};
}
const urls = { wasmUrl: '/wasm', modelUrl: '/pose.task' };

test('the detector falls back to the CPU and returns the larger person', async () => {
	const person = (size) => [{ x: 0, y: 0, z: 0 }, { x: size, y: size, z: 0 }];
	const vision = fakeVision({ failOn: ['GPU'], landmarks: [person(0.2), person(0.6)] });
	const detector = await createPoseDetector({ vision, ...urls });
	assert.equal(detector.delegate, 'CPU');
	assert.equal(vision.tried[1].modelAssetPath, '/pose.task');
	const r = detector.detect({});
	assert.equal(r.people, 2);
	assert.equal(r.landmarks[1].x, 0.6);
	assert.equal(r.landmarks[1].visibility, 1);
});

test('a detector that cannot load is a ScanError', async () => {
	await assert.rejects(createPoseDetector({ vision: fakeVision({ failOn: ['GPU', 'CPU'] }), ...urls }), { code: 'pose_model_failed' });
	await assert.rejects(createPoseDetector({ vision: fakeVision({ hang: true }), ...urls, timeoutMs: 20 }), /did not load/);
	await assert.rejects(createPoseDetector({ vision: fakeVision() }), TypeError);
});

test('a pose model that arrives after its time limit is closed', async () => {
	const vision = fakeVision();
	const create = vision.PoseLandmarker.createFromOptions;
	let closed = 0;
	vision.PoseLandmarker.createFromOptions = async (files, options) => {
		const landmarker = await create(files, options);
		if (options.baseOptions.delegate === 'GPU') await new Promise((r) => setTimeout(r, 60));
		return { ...landmarker, close() { closed++; } };
	};
	const detector = await createPoseDetector({ vision, ...urls, timeoutMs: 20 });
	assert.equal(detector.delegate, 'CPU');
	await new Promise((r) => setTimeout(r, 80));
	assert.equal(closed, 1);
});
