// The browser half of the package on a made-up person: decode, render, rig,
// write and play. Only the pose detector is a stand-in. It knows where the
// joints are, but reports them only when the rendered view shows the person,
// upright, at that place.

import { PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
	MIN_SUBJECT_SPLATS, attachSplatAvatar, canonicalMatrix, cropScan, describeScanError, disposeScan, parseSplatAvatarGlb, prepareScan, project,
	rigScan, ringCameras, setOrientation,
} from '../../src/index.js';
import { decodeScan } from '../../src/scan/spark-scan.js';
import { applyMat4 } from '../../src/scan/geometry.js';
import { bodyGlb, bodyLandmarks, detection, makeBody, makeScanPly, rigid } from '../helpers/body.js';

const PERSON = { scale: 1.06, armDeg: 38, legScale: 1.04 };
const person = makeBody(PERSON);
const place = rigid('x', 172, [3, -1, 2]);
const inPayload = Object.entries(bodyLandmarks(person, PERSON.scale)).map(([k, p]) => [k, applyMat4(place, p)]);
const templateUrl = URL.createObjectURL(new Blob([bodyGlb()]));
const check = (ok, what) => { if (!ok) throw new Error(`failed: ${what}`); };

/** Pixel of a canvas as [r, g, b]. */
const pixel = (canvas, x, y) => [...canvas.getContext('2d', { willReadFrequently: true }).getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)];
const differs = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i]))) > 25;

function standIn(state, { people = 1, blind = false } = {}) {
	const { min, max } = state.crop.bounds;
	const radius = Math.max(...[min[0], max[0], min[2], max[2]].map(Math.abs));
	const cameras = ringCameras({ height: max[1], radius });
	const upright = canonicalMatrix(state), h = state.frame.height * state.scale;
	const seen = { views: 0, blank: 0 };
	return {
		seen,
		detect(canvas) {
			const k = seen.views++;
			const camera = cameras[k % 12];
			// Views 12 to 23 are the second try, with the scan held the other way up.
			const lm = Object.fromEntries(inPayload.map(([name, p]) => {
				const [x, y, z] = applyMat4(upright, p);
				return [name, k < 12 ? [x, y, z] : [-x, h - y, z]];
			}));
			const chest = [0, 1, 2].map((a) => (lm.left_shoulder[a] + lm.right_hip[a]) / 2);
			if (!differs(pixel(canvas, ...project(camera.P, chest)), [0x6b, 0x6f, 0x76])) seen.blank++;
			else if (!blind && lm.nose[1] > lm.left_ankle[1]) return { people, landmarks: detection(camera, lm, project) };
			return { people: 0, landmarks: null };
		},
	};
}

const rejected = async (promise) => {
	try {
		await promise;
	} catch (err) {
		return describeScanError(err).code;
	}
	return 'accepted';
};

async function play(glb) {
	const canvas = document.createElement('canvas');
	const renderer = new WebGLRenderer({ canvas, preserveDrawingBuffer: true });
	renderer.setSize(400, 400, false);
	const scene = new Scene();
	const camera = new PerspectiveCamera(40, 1, 0.05, 20);
	camera.position.set(0, 1, 3);
	camera.lookAt(new Vector3(0, 0.95, 0));
	const gltf = await new GLTFLoader().parseAsync(glb, '');
	scene.add(gltf.scene);
	const avatar = await attachSplatAvatar(gltf, { renderer, stage: scene });
	const flat = document.createElement('canvas');
	flat.width = flat.height = 400;
	const at = (p) => {
		const v = new Vector3(...p).project(camera);
		flat.getContext('2d').drawImage(canvas, 0, 0);
		return pixel(flat, (v.x + 1) * 200, (1 - v.y) * 200);
	};
	const settle = async () => {
		for (let i = 0; i < 12; i++) {
			avatar.update();
			renderer.render(scene, camera);
			await new Promise((r) => setTimeout(r, 60));
		}
	};
	return { avatar, at, settle, flat, end() { avatar.dispose(); renderer.dispose(); renderer.forceContextLoss(); } };
}

async function run(facts) {
	const ply = makeScanPly(person, { count: 90_000, floor: 1.6, place });
	const steps = [];
	const state = await prepareScan(new File([ply], 'person.ply'), { onStep: (s) => steps.push(s) });
	check(state.scan.count === 90_000 && state.frame.method === 'floor', 'decoded and stood on its floor');

	// Rejections, each of which must leave the scan usable for the next try.
	facts.nobody = await rejected(rigScan(state, { detector: standIn(state, { blind: true }), templateUrl }));
	facts.crowd = await rejected(rigScan(state, { detector: standIn(state, { people: 2 }), templateUrl }));
	const fullBox = state.box;
	cropScan(state, { min: [-0.1, 0, -0.1], max: [0.1, 0.4, 0.1] });
	facts.tiny = await rejected(rigScan(state, { detector: standIn(state), templateUrl }));
	cropScan(state, fullBox);
	facts.noTemplate = await rejected(rigScan(state, { detector: standIn(state), templateUrl: '/missing.glb' }));

	// Held upside down by mistake: found again on the second try.
	setOrientation(state, { flipped: true });
	const detector = standIn(state);
	const result = await rigScan(state, { detector, templateUrl, source: { name: 'made up' }, onStep: (s) => steps.push(s) });
	facts.flipped = { views: detector.seen.views, blank: detector.seen.blank };
	check(detector.seen.views === 24 && detector.seen.blank === 0, `second try sees the person (${detector.seen.blank} blank views)`);
	check(result.pose === 'A' && result.splatCount > MIN_SUBJECT_SPLATS, 'rigged');
	for (const [k, p] of inPayload) {
		const want = applyMat4(result.matrix, p);
		check(Math.hypot(...want.map((v, a) => v - result.landmarks[k][a])) < 0.005, `${k} is where the person has it`);
	}
	facts.splats = result.splatCount;
	facts.quality = Object.fromEntries(Object.entries(result.quality).map(([k, q]) => [k, +(q.score ?? q).toFixed(3)]));
	facts.steps = [...new Set(steps)];
	const file = parseSplatAvatarGlb(result.glb);
	check(file.count === result.splatCount && file.splatMimeType === 'application/x-spz', 'the file holds the kept splats as SPZ');
	check(result.views.length === 4 && result.thumbnail.startsWith('data:image/png'), 'pictures');
	facts.thumbnail = result.thumbnail;

	// A crop box that is not square keeps cutting where the caller put it, though the frame turns under it.
	setOrientation(state, { flipped: false, turnDeg: 60 });
	const cut = canonicalMatrix(state);
	const narrow = { min: [-2, 0, -2], max: [2, 2.2, 0.16] };
	const { kept } = cropScan(state, narrow);
	// A failed try must not widen the box for the next one.
	const failed = await rejected(rigScan(state, { detector: standIn(state), templateUrl: '/missing.glb' }));
	check(failed === 'unexpected' && state.crop.kept === kept && canonicalMatrix(state).every((v, i) => v === cut[i]), 'a failed try leaves the crop and the frame alone');
	const second = await rigScan(state, { detector: standIn(state), templateUrl });
	const { splatBytes, splatMatrix } = parseSplatAvatarGlb(second.glb);
	const inside = await decodeScan(state.SPARK, splatBytes.slice(), state.SPARK.SplatFileType.SPZ);
	inside.packed.dispose();
	check(splatMatrix.every((v, i) => v === second.matrix[i]), 'the file says how the splats stand');
	let outside = 0;
	for (let i = 0; i < inside.count; i++) if (applyMat4(cut, inside.positions.subarray(i * 3, i * 3 + 3))[2] > 0.16 + 2e-3) outside++;
	facts.narrow = { splats: inside.count, outside };
	check(inside.count > MIN_SUBJECT_SPLATS && inside.count < result.splatCount - 500 && outside === 0, `the crop box stays put (${outside} of ${inside.count} splats outside it)`);
	disposeScan(state);

	// Play it: the arm's splats must leave when the arm bone turns.
	const { avatar, at, settle, flat, end } = await play(result.glb);
	await settle();
	// The file opens in the template's rest pose, so ask the rig where the forearm is.
	const bone = (name) => avatar.bones.find((b) => b.name === name);
	const forearm = bone('LeftForeArm').getWorldPosition(new Vector3()).add(bone('LeftHand').getWorldPosition(new Vector3())).multiplyScalar(0.5).toArray();
	const before = at(forearm), background = at([1.2, 1.9, 0]);
	facts.playing = flat.toDataURL('image/png');
	check(avatar.count === result.splatCount && differs(before, background), 'the avatar is on screen');
	bone('LeftArm').rotation.z += 1.6;
	await settle();
	check(!differs(at(forearm), background), 'the forearm moved with its bone');
	facts.posed = flat.toDataURL('image/png');
	end();
	const gltf = await new GLTFLoader().parseAsync(result.glb, '');
	const renderer = new WebGLRenderer();
	const capped = await attachSplatAvatar(gltf, { renderer, stage: new Scene(), maxSplats: 5000 });
	check(capped.count === 5000 && capped.capped, 'a splat budget is kept');
	capped.dispose();
	renderer.dispose();

	facts.badFiles = [
		await rejected(prepareScan({ name: 'a.txt', bytes: new Uint8Array(100) })),
		await rejected(prepareScan({ name: 'a.ply', bytes: ply.slice(0, 5000) })),
		await rejected(prepareScan({ name: 'a.ply', bytes: makeScanPly(person, { count: 1000 }) })),
	];
}

const facts = {};
run(facts).then(() => { window.result = { facts }; }, (err) => { window.result = { facts, error: err.stack || String(err) }; });
