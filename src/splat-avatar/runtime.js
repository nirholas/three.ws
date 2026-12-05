// Runtime for three.ws splat avatars: puts the Gaussian-splat payload of a
// THREEWS_splat_avatar GLB on stage and skins it with the GLB's own rig every
// frame, using Spark's dual-quaternion splat skinning (SplatSkinning).
//
// How it fits together:
//   - GLTFLoader loads the GLB as usual, so the rig, the skin and the proxy
//     mesh exist and the animation clips drive the bones unchanged.
//   - attachSplatAvatar() reads the extension through the loader's parser,
//     decodes the payload into a Spark SplatMesh parented to the glTF scene
//     (its matrix is the extension's splatMatrix), and binds each splat to up
//     to four of the skin's joints.
//   - Spark applies a per-bone rigid transform relative to a rest pose. We use
//     identity rests and hand it the full transform each frame,
//         T_j = splatInverse * rootInverse * jointWorld_j * restInverse_j * splatMatrix
//     so a splat stays exactly where the capture put it at the capture pose,
//     and follows its joints from there.
//   - The proxy mesh stays in the scene for shadows, picking and bounds, but
//     draws no colour and writes no depth, so the splats are what you see.
//
// Spark renders on WebGL2 only. On any other backend attach throws, and the
// caller keeps the proxy mesh visible: the avatar degrades to its mesh body
// instead of vanishing.

import { Matrix4, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { readSplatAvatarExtension } from './format.js';
import { computeBoneSkinTransforms } from './binding.js';
import { loadSpark } from '../splat-stage.js';

// Splat budget on devices that viewerLooksLowPower() flags (coarse pointer
// with 4 or fewer cores or 4 GB or less memory: phones and small tablets).
// Half the 300k desktop target, keeping the most visible splats. Spark's sort
// and draw cost scale with the splat count while the per-frame bone update
// does not (0.2 ms for 59 bones), so halving the count halves the work that
// grows. docs/splat-avatars.md records the measurements and the open
// real-GPU run.
export const LOW_POWER_SPLAT_CAP = 150_000;

// Canonical jaw bone names (glb-canonicalize.js output and common rigs).
const JAW_NAMES = ['Jaw', 'jaw', 'J_Bip_C_Jaw', 'mixamorigJaw'];
// Fully open mouth, radians about the jaw's local X axis.
const JAW_OPEN_ANGLE = 0.32;

const _q = new Quaternion();
const _axisX = new Vector3(1, 0, 0);

/**
 * Pick the `cap` most visible splats: opacity times projected area, the
 * product that decides how much a splat contributes to the image. Returns the
 * kept indices in ascending order (payload order is preserved).
 *
 * @param {Float32Array} opacity one per splat
 * @param {Float32Array} area one per splat (scale_x*scale_y*scale_z)^(2/3)
 * @param {number} cap
 * @returns {Uint32Array}
 */
export function selectSplatsByImportance(opacity, area, cap) {
	const n = opacity.length;
	if (n <= cap) return Uint32Array.from({ length: n }, (_, i) => i);
	const score = new Float32Array(n);
	for (let i = 0; i < n; i++) score[i] = opacity[i] * area[i];
	const order = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => score[b] - score[a]);
	return order.subarray(0, cap).sort();
}

/**
 * Attach the splat body of a loaded splat-avatar GLB.
 *
 * @param {object} gltf GLTFLoader result (scene, parser)
 * @param {object} opts
 * @param {import('three').WebGLRenderer} opts.renderer
 * @param {import('three').Object3D} opts.stage object the SparkRenderer joins (the viewer's scene)
 * @param {boolean} [opts.lowPower=false] cap the splat count at LOW_POWER_SPLAT_CAP
 * @param {number} [opts.maxSplats] explicit cap (overrides lowPower)
 * @param {() => void} [opts.onDirty] called when Spark has a new frame to show
 * @returns {Promise<SplatAvatarRuntime>}
 */
export async function attachSplatAvatar(gltf, { renderer, stage, lowPower = false, maxSplats, onDirty } = {}) {
	if (!renderer?.isWebGLRenderer || !renderer.capabilities?.isWebGL2) {
		throw new Error('splat avatar: Spark needs a WebGL2 renderer');
	}
	const parser = gltf.parser;
	const json = parser?.json;
	const root = gltf.scene || gltf.scenes?.[0];
	if (!json || !root) throw new Error('splat avatar: not a GLTFLoader result');

	// Pull every bufferView the extension references through the parser, so the
	// same validator that reads raw files (parseSplatAvatarGlb) reads this one.
	const ext = json.extensions.THREEWS_splat_avatar;
	const viewIndices = new Set([ext?.splats?.bufferView]);
	for (const key of ['joints', 'weights', 'restMatrices']) {
		const acc = json.accessors?.[ext?.[key]];
		if (acc) viewIndices.add(acc.bufferView);
	}
	const views = new Map();
	await Promise.all([...viewIndices].filter(Number.isInteger).map(async (i) => {
		views.set(i, new Uint8Array(await parser.getDependency('bufferView', i)));
	}));
	const data = readSplatAvatarExtension(json, (i) => {
		const v = views.get(i);
		if (!v) throw new Error(`splat avatar: bufferView ${i} is not available`);
		return v;
	});

	const skinDef = json.skins[data.skin];
	const bones = await Promise.all(skinDef.joints.map((n) => parser.getDependency('node', n)));
	const restInverses = await restInversesFor(parser, skinDef, data.restMatrices);
	const splatMatrix = new Matrix4().fromArray(data.splatMatrix);
	const splatInverse = splatMatrix.clone().invert();

	const SPARK = await loadSpark();
	let mesh = new SPARK.SplatMesh({
		fileBytes: data.splatBytes.slice().buffer,
		fileType: data.splatMimeType === 'application/x-spz' ? SPARK.SplatFileType.SPZ : SPARK.SplatFileType.PLY,
		enableLod: false,
		raycastable: false,
	});
	await mesh.initialized;

	let joints = data.joints;
	let weights = data.weights;
	let count = data.count;
	const cap = Number.isInteger(maxSplats) && maxSplats > 0 ? maxSplats : lowPower ? LOW_POWER_SPLAT_CAP : Infinity;
	if (mesh.packedSplats.getNumSplats() !== count) {
		mesh.dispose();
		throw new Error(`splat avatar: Spark decoded ${mesh.packedSplats.getNumSplats()} splats, the extension binds ${count}`);
	}
	if (count > cap) {
		({ mesh, joints, weights, count } = capSplats(SPARK, mesh, joints, weights, cap));
	}

	// Skinning lanes: weight byte in the low 8 bits, bone index in the high 8.
	const skinning = new SPARK.SplatSkinning({ mesh, numSplats: count, numBones: bones.length });
	for (let i = 0; i < count * 4; i++) skinning.skinData[i] = weights[i] | (joints[i] << 8);
	skinning.skinTexture.needsUpdate = true;
	const identity = new Quaternion();
	const zero = new Vector3();
	for (let j = 0; j < bones.length; j++) skinning.setRestQuatPos(j, identity, zero);
	mesh.skinning = skinning;
	mesh.updateGenerator();

	mesh.matrixAutoUpdate = false;
	mesh.matrix.copy(splatMatrix);
	mesh.name = 'splat_avatar_body';
	mesh.userData.splatAvatarBody = true;
	root.add(mesh);

	let spark = new SPARK.SparkRenderer({ renderer, enableLod: false, onDirty });
	stage.add(spark);

	const proxy = hideProxy(root, mesh);
	const jawBone = bones.find((b) => JAW_NAMES.includes(b.name)) || null;
	const jawRest = jawBone ? jawBone.quaternion.clone() : null;

	const quats = new Float32Array(bones.length * 4);
	const positions = new Float32Array(bones.length * 3);
	const rootInverse = new Matrix4();
	const boneQuat = new Quaternion();
	const bonePos = new Vector3();
	let disposed = false;

	return {
		mesh,
		get spark() { return spark; },
		bones,
		count,
		sourceCount: data.count,
		capped: count < data.count,
		hasJaw: !!jawBone,
		binding: data.ext.binding?.source || null,
		/** Per-frame: read the posed rig and hand Spark one rigid transform per joint. */
		update() {
			if (disposed) return;
			root.updateWorldMatrix(true, true);
			rootInverse.copy(root.matrixWorld).invert();
			computeBoneSkinTransforms({ bones, restInverses, rootInverse, splatMatrix, splatInverse, quats, positions });
			for (let j = 0; j < bones.length; j++) {
				boneQuat.fromArray(quats, j * 4);
				bonePos.fromArray(positions, j * 3);
				skinning.setBoneQuatPos(j, boneQuat, bonePos);
			}
			skinning.updateBones();
		},
		/**
		 * Mouth opening for speech, 0..1. Drives the rig's jaw bone when it has
		 * one; rigs without a jaw (VRM templates, Ready Player Me) speak through
		 * the talk clip's head and body motion only.
		 */
		setMouthOpen(amount) {
			if (!jawBone) return;
			const a = Math.min(1, Math.max(0, Number(amount) || 0));
			jawBone.quaternion.copy(jawRest).multiply(_q.setFromAxisAngle(_axisX, a * JAW_OPEN_ANGLE));
		},
		/** The viewer rebuilt its canvas (context loss recovery): render through the new renderer. */
		setRenderer(next) {
			if (disposed || next === spark.renderer) return;
			if (!next?.isWebGLRenderer) throw new Error('splat avatar: Spark needs a WebGL2 renderer');
			spark.removeFromParent();
			try { spark.dispose(); } catch { /* the old context is gone */ }
			spark = new SPARK.SparkRenderer({ renderer: next, enableLod: false, onDirty });
			stage.add(spark);
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			proxy.restore();
			if (jawBone) jawBone.quaternion.copy(jawRest);
			mesh.removeFromParent();
			spark.removeFromParent();
			try { mesh.dispose(); } catch { /* already torn down */ }
			try { spark.dispose(); } catch { /* already torn down */ }
		},
	};
}

/**
 * @typedef {object} SplatAvatarRuntime
 * @property {object} mesh Spark SplatMesh
 * @property {object} spark Spark SparkRenderer
 * @property {import('three').Object3D[]} bones skin joint order
 * @property {number} count splats on stage
 * @property {number} sourceCount splats in the file
 * @property {boolean} capped
 * @property {boolean} hasJaw
 * @property {string|null} binding
 * @property {() => void} update
 * @property {(amount: number) => void} setMouthOpen
 * @property {(renderer: import('three').WebGLRenderer) => void} setRenderer
 * @property {() => void} dispose
 */

async function restInversesFor(parser, skinDef, restMatrices) {
	const out = [];
	if (restMatrices) {
		for (let j = 0; j < skinDef.joints.length; j++) out.push(new Matrix4().fromArray(restMatrices, j * 16).invert());
		return out;
	}
	// Bind pose: the rest matrix is inverse(IBM), so its inverse is the IBM itself.
	if (skinDef.inverseBindMatrices == null) {
		for (let j = 0; j < skinDef.joints.length; j++) out.push(new Matrix4());
		return out;
	}
	const ibm = await parser.getDependency('accessor', skinDef.inverseBindMatrices);
	for (let j = 0; j < skinDef.joints.length; j++) out.push(new Matrix4().fromArray(ibm.array, j * 16));
	return out;
}

// Rebuild the mesh with only the most visible `cap` splats, carrying their
// bindings along. Spherical harmonics are not carried: on a device that needs
// the cap, view-dependent colour is the first thing to give up.
function capSplats(SPARK, mesh, joints, weights, cap) {
	const src = mesh.packedSplats;
	const n = src.getNumSplats();
	const opacity = new Float32Array(n);
	const area = new Float32Array(n);
	src.forEachSplat((i, _c, s, _q2, o) => {
		opacity[i] = o;
		area[i] = Math.cbrt(s.x * s.y * s.z) ** 2;
	});
	const keep = selectSplatsByImportance(opacity, area, cap);
	const keepSet = new Uint8Array(n);
	for (const i of keep) keepSet[i] = 1;
	const packed = new SPARK.PackedSplats({ maxSplats: keep.length });
	src.forEachSplat((i, c, s, q, o, col) => {
		if (keepSet[i]) packed.pushSplat(c, s, q, o, col);
	});
	const j2 = new Uint8Array(keep.length * 4);
	const w2 = new Uint8Array(keep.length * 4);
	keep.forEach((src4, k) => {
		j2.set(joints.subarray(src4 * 4, src4 * 4 + 4), k * 4);
		w2.set(weights.subarray(src4 * 4, src4 * 4 + 4), k * 4);
	});
	mesh.dispose();
	const capped = new SPARK.SplatMesh({ packedSplats: packed, enableLod: false, raycastable: false });
	return { mesh: capped, joints: j2, weights: w2, count: keep.length };
}

// The proxy keeps casting shadows and answering raycasts, but draws nothing.
function hideProxy(root, splatMesh) {
	const ghost = new MeshBasicMaterial({ colorWrite: false, depthWrite: false });
	ghost.name = 'splat_avatar_proxy';
	const swapped = [];
	root.traverse((o) => {
		if (!o.isMesh || o === splatMesh) return;
		swapped.push([o, o.material]);
		o.material = ghost;
		o.userData.splatAvatarProxy = true;
	});
	return {
		restore() {
			for (const [o, m] of swapped) {
				o.material = m;
				delete o.userData.splatAvatarProxy;
			}
			ghost.dispose();
		},
	};
}
