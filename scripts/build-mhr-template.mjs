// Build the MHR reconstruction template:
//   workers/avatar-reconstruction/templates/mhr.glb
//
// Same contract as scripts/build-reconstruction-template.mjs (the parametric
// template) on a different body: Meta's MHR (Momentum Human Rig, Apache-2.0).
//
//   - The canonical `mixamorig:` 52-bone skeleton with a translation-only rest
//     pose, so the Mixamo-derived clips and the wardrobe fitter see what they
//     expect. MHR's twist, metacarpal and helper joints are folded into the
//     canonical ancestor (proof: docs/realism/mhr-template.md).
//   - A separate `Head` mesh (Head+Neck skin-weight region, split at 0.5, normals
//     welded across the split), the `Body`, plus eyeballs, teeth, tongue and a
//     mouth cavity, because MHR's web mesh has none of them and a sealed mouth.
//   - The 52 ARKit shapes on the head, eyes, teeth, tongue and mouth, transferred
//     from ICT-FaceKit (MIT) by scripts/build-mhr-template-data.py, plus the 15
//     Oculus visemes composed with the runtime recipes (OCULUS_TO_ARKIT).
//   - body_type presets (male, female, neutral): shape morphs from the MHR
//     identity space, the skeleton re-solved for that shape and the floor offset.
//   - Everything the worker needs, in root `extras.reconstruction`.
//
// The geometry is computed by scripts/build-mhr-template-data.py (MHR's own
// forward pass); this script only assembles the GLB, deterministically.
//
//   node scripts/fetch-mhr-assets.mjs
//   node scripts/build-mhr-template.mjs
//
// When <cache>/build/manifest.json is missing (a clean cache), this script runs
// the data step first: <cache>/venv/bin/python -s scripts/build-mhr-template-data.py
// --cache <cache>. Pass --data to rerun it on a cache that already has a build,
// or --build <dir> to assemble from a build directory made elsewhere.

import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';
import { ARKIT_NAMES, OCULUS_TO_ARKIT } from '../src/voice/arkit-blendshapes.js';
import { MHR_CACHE, MHR_PYTHON } from './fetch-mhr-assets.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = resolve(ROOT, 'workers/avatar-reconstruction/templates/mhr.glb');
const FILE_SIZE_BUDGET_MB = 12;

const SKIN_TEXTURE_SIZE = 2048;
const EYE_TEXTURE_SIZE = 1024;
// Neutral template skin (sRGB). The worker grades it toward the sampled complexion.
const SKIN_SRGB = [222, 173, 148];

// Iris layout on the eye texture: azimuthal-equidistant map around the gaze axis
// (+Z), texture radius = angle / 180 deg x 0.5. A human iris spans about 28 deg.
const IRIS_DEG = 28;
const PUPIL_DEG = 9.5;
const IRIS_RADIUS_UV = (IRIS_DEG / 180) * 0.5;
const PUPIL_RADIUS_UV = (PUPIL_DEG / 180) * 0.5;

const round = (v, k = 6) => Number(v.toFixed(k));

const DTYPES = { float32: Float32Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, int32: Int32Array };

function loadArrays(build, manifest) {
	const cache = new Map();
	return (key) => {
		if (cache.has(key)) return cache.get(key);
		const meta = manifest.arrays[key];
		const buf = readFileSync(join(build, meta.file));
		const arr = new DTYPES[meta.dtype](buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
		cache.set(key, arr);
		return arr;
	};
}

async function encodeJpeg(rgb, size, quality = 92) {
	return sharp(Buffer.from(rgb.buffer), { raw: { width: size, height: size, channels: 3 } })
		.jpeg({ quality, chromaSubsampling: '4:4:4' })
		.toBuffer();
}

function skinTexture(size) {
	const px = new Uint8Array(size * size * 3);
	for (let i = 0; i < size * size; i++) px.set(SKIN_SRGB, i * 3);
	return px;
}

/** Procedural eye (same layout as the parametric template): off-white sclera,
 * brown iris with radial fibres and a limbal ring, black pupil. The worker
 * recolours only the iris disc. */
function eyeTexture(size) {
	const px = new Uint8Array(size * size * 3);
	const sclera = [236, 232, 226];
	const iris = [112, 74, 46];
	const smooth = (e0, e1, x) => {
		const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
		return t * t * (3 - 2 * t);
	};
	const edge = 1.5 / size;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const u = (x + 0.5) / size - 0.5;
			const v = (y + 0.5) / size - 0.5;
			const r = Math.hypot(u, v);
			const phi = Math.atan2(v, u);
			const t = r / IRIS_RADIUS_UV;
			const fibre = 0.82 + 0.1 * Math.sin(phi * 61) * Math.sin(phi * 23 + t * 9) + 0.08 * Math.cos(t * 14);
			const lum = fibre * (1 - 0.45 * smooth(0.78, 1.0, t));
			const inIris = 1 - smooth(IRIS_RADIUS_UV - edge, IRIS_RADIUS_UV + edge, r);
			const inPupil = 1 - smooth(PUPIL_RADIUS_UV - edge, PUPIL_RADIUS_UV + edge, r);
			const o = (y * size + x) * 3;
			for (let c = 0; c < 3; c++) {
				const irisC = iris[c] * lum * (1 - inPupil) + 8 * inPupil;
				px[o + c] = Math.round(sclera[c] * (1 - inIris) + irisC * inIris);
			}
		}
	}
	return px;
}

/** ARKit's mouthClose is relative to an open jaw: pair it with the jawOpen it
 * counters so a sealed-lips viseme does not push the lips through each other. */
function visemeRecipe(name) {
	const r = { ...(OCULUS_TO_ARKIT[name] || {}) };
	if (r.mouthClose && !r.jawOpen) r.jawOpen = r.mouthClose;
	return r;
}

async function main() {
	const flag = (name) => {
		const i = process.argv.indexOf(name);
		return i > 0 ? resolve(process.argv[i + 1]) : null;
	};
	const OUT = flag('--out') || DEFAULT_OUT;
	const build = flag('--build') || join(MHR_CACHE, 'build');
	if (!flag('--build') && (process.argv.includes('--data') || !existsSync(join(build, 'manifest.json')))) {
		if (!existsSync(MHR_PYTHON)) throw new Error(`no MHR environment at ${MHR_PYTHON}: run node scripts/fetch-mhr-assets.mjs first`);
		console.log(`running the data step into ${build}`);
		const r = spawnSync(MHR_PYTHON, ['-s', join(ROOT, 'scripts', 'build-mhr-template-data.py'), '--cache', MHR_CACHE], { stdio: 'inherit' });
		if (r.status !== 0) throw new Error(`build-mhr-template-data.py exited ${r.status}`);
	}
	const manifest = JSON.parse(readFileSync(join(build, 'manifest.json'), 'utf8'));
	const read = loadArrays(build, manifest);

	const visemeNames = Object.keys(OCULUS_TO_ARKIT);
	if (visemeNames.length !== 15) throw new Error(`expected 15 visemes, found ${visemeNames.length}`);

	const doc = new Document();
	doc.getRoot().getAsset().generator = 'three.ws build-mhr-template';
	const buffer = doc.createBuffer();
	const scene = doc.createScene('Scene');
	const rootNode = doc.createNode('ReconstructionTemplate');
	scene.addChild(rootNode);

	// Skeleton: translation-only rest pose, canonical names.
	const bones = manifest.bones.map((b) => `mixamorig:${b}`);
	const world = manifest.bone_world_m;
	const nodes = bones.map((name, i) => {
		const p = manifest.bone_parents[i];
		const local = p < 0 ? world[i] : world[i].map((v, k) => v - world[p][k]);
		return doc.createNode(name).setTranslation(local.map((v) => round(v)));
	});
	manifest.bone_parents.forEach((p, i) => (p < 0 ? rootNode : nodes[p]).addChild(nodes[i]));
	const ibm = new Float32Array(bones.length * 16);
	world.forEach((w, i) => {
		ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -w[0], -w[1], -w[2], 1], i * 16);
	});
	const skin = doc
		.createSkin('MHRSkin')
		.setSkeleton(nodes[0])
		.setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer));
	nodes.forEach((n) => skin.addJoint(n));

	// Materials and textures.
	const skinJpeg = await encodeJpeg(skinTexture(SKIN_TEXTURE_SIZE), SKIN_TEXTURE_SIZE);
	const eyeJpeg = await encodeJpeg(eyeTexture(EYE_TEXTURE_SIZE), EYE_TEXTURE_SIZE, 94);
	const textured = (name, jpeg, rough) => {
		const tex = doc.createTexture(name).setImage(new Uint8Array(jpeg)).setMimeType('image/jpeg');
		return doc.createMaterial(name).setMetallicFactor(0).setRoughnessFactor(rough).setBaseColorTexture(tex).setBaseColorFactor([1, 1, 1, 1]);
	};
	const flat = (name, color, rough) => doc.createMaterial(name).setMetallicFactor(0).setRoughnessFactor(rough).setBaseColorFactor(color);
	const materials = {
		MHR_Skin: textured('MHR_Skin', skinJpeg, 0.62),
		MHR_Eye: textured('MHR_Eye', eyeJpeg, 0.15),
		MHR_Teeth: flat('MHR_Teeth', [0.93, 0.91, 0.86, 1], 0.4),
		MHR_Tongue: flat('MHR_Tongue', [0.66, 0.3, 0.28, 1], 0.6),
		MHR_Mouth: flat('MHR_Mouth', [0.12, 0.03, 0.03, 1], 0.8),
	};

	const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
	const stats = [];
	for (const name of ['Body', 'Head', 'Eyes', 'Teeth', 'Tongue', 'Mouth']) {
		const part = manifest.parts[name];
		const position = read(part.positions);
		const count = position.length / 3;
		const prim = doc
			.createPrimitive()
			.setAttribute('POSITION', accessor('VEC3', position))
			.setAttribute('NORMAL', accessor('VEC3', read(part.normals)))
			.setAttribute('JOINTS_0', accessor('VEC4', read(part.joints)))
			.setAttribute('WEIGHTS_0', accessor('VEC4', read(part.weights)))
			.setIndices(accessor('SCALAR', read(part.indices)))
			.setMaterial(materials[part.material]);
		if (part.uv) prim.setAttribute('TEXCOORD_0', accessor('VEC2', read(part.uv)));

		// Sparse ARKit and preset shapes as Maps (vertex -> [dx, dy, dz]).
		const shapes = new Map();
		for (const [morph, m] of Object.entries(part.morphs)) {
			const idx = read(m.indices);
			const d = read(m.deltas);
			const map = new Map();
			for (let k = 0; k < idx.length; k++) map.set(idx[k], [d[k * 3], d[k * 3 + 1], d[k * 3 + 2]]);
			shapes.set(morph, map);
		}
		const composed = new Map();
		for (const v of visemeNames) {
			const out = new Map();
			for (const [shape, w] of Object.entries(visemeRecipe(v))) {
				if (!w) continue;
				const src = shapes.get(shape);
				if (!src) continue;
				for (const [i, d] of src) {
					const cur = out.get(i) || [0, 0, 0];
					out.set(i, [cur[0] + d[0] * w, cur[1] + d[1] * w, cur[2] + d[2] * w]);
				}
			}
			composed.set(v, out);
		}
		const targets = [];
		const addTarget = (morph, map, always) => {
			if (map.size === 0 && !always) return;
			const dense = new Float32Array(count * 3);
			for (const [i, d] of map) dense.set(d, i * 3);
			// Sparse costs an index plus a VEC3 per moved vertex, dense a VEC3 per
			// vertex: the near-dense corrective targets are smaller written dense.
			const indexBytes = count < 65536 ? 2 : 4;
			const acc = accessor('VEC3', dense).setSparse(map.size * (indexBytes + 12) < count * 12);
			prim.addTarget(doc.createPrimitiveTarget(morph).setAttribute('POSITION', acc));
			targets.push(morph);
		};
		const isHead = name === 'Head';
		// Head always carries the full ARKit and viseme set (the worker and the
		// runtime address them there); the other parts carry what moves.
		for (const n of ARKIT_NAMES) addTarget(n, shapes.get(n) || new Map(), isHead);
		for (const v of visemeNames) addTarget(v, composed.get(v), isHead);
		for (const n of Object.keys(part.morphs).filter((k) => !ARKIT_NAMES.includes(k))) addTarget(n, shapes.get(n), false);

		const mesh = doc.createMesh(name).addPrimitive(prim);
		mesh.setWeights(new Array(targets.length).fill(0));
		mesh.setExtras({ targetNames: targets });
		const node = doc.createNode(name).setMesh(mesh).setSkin(skin);
		rootNode.addChild(node);
		stats.push({ name, verts: count, tris: read(part.indices).length / 3, morphs: targets.length });
	}

	// The corrective network for src/pose-correctives.js, on the root node so
	// GLTFLoader hands it to the runtime as that node's userData.
	const pc = manifest.pose_correctives;
	const b64 = (key) => Buffer.from(read(key).buffer).toString('base64');
	rootNode.setExtras({
		poseCorrectives: {
			version: 1,
			source: 'MHR v1.2.2 pose correctives (Apache-2.0), restricted to the canonical skeleton',
			bones: manifest.bones,
			parents: manifest.bone_parents,
			joints: pc.joints,
			bind: b64(pc.bind),
			hidden: pc.hidden,
			rowPtr: b64(pc.rowPtr),
			cols: b64(pc.cols),
			weights: b64(pc.weights),
			basis: b64(pc.basis),
			targets: pc.targets,
			reference: pc.reference,
		},
	});

	const bodyTypes = {};
	for (const [type, preset] of Object.entries(manifest.presets)) {
		bodyTypes[type] = { morphs: preset.morphs, offsetY: preset.offsetY, joints: preset.joints };
	}
	doc.getRoot().setExtras({
		reconstruction: {
			version: 1,
			headMesh: 'Head',
			skinMeshes: ['Body', 'Head'],
			materials: { skin: 'MHR_Skin', eyes: 'MHR_Eye', hair: null },
			eyeIris: { centerUv: [0.5, 0.5], radiusUv: round(IRIS_RADIUS_UV), pupilRadiusUv: round(PUPIL_RADIUS_UV) },
			anchors: manifest.anchors,
			skinJoints: bones,
			bodyTypes,
			mhr: {
				...manifest.mhr,
				lod: manifest.lod,
				license: 'Apache-2.0 (Meta Platforms, Inc.); see mhr.NOTICE',
				identityParams: 45,
				bodyMorphs: Object.keys(manifest.presets).flatMap((t) => Object.keys(manifest.presets[t].morphs)),
			},
		},
	});

	await new NodeIO().write(OUT, doc);
	const size = statSync(OUT).size;
	console.log(`wrote ${OUT} (${(size / 1024 / 1024).toFixed(2)} MB)`);
	for (const s of stats) console.log(` ${s.name}: ${s.verts} verts, ${s.tris} tris, ${s.morphs} morphs`);
	console.log(` bones: ${bones.length}`);
	if (size > FILE_SIZE_BUDGET_MB * 1024 * 1024) {
		throw new Error(`output ${(size / 1024 / 1024).toFixed(2)} MB exceeds the ${FILE_SIZE_BUDGET_MB} MB budget`);
	}
}

await main();
