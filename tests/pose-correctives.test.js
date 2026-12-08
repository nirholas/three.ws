// The pose-corrective driver (src/pose-correctives.js) against the real MHR
// template (workers/avatar-reconstruction/templates/mhr.glb).
//
// The build (scripts/build-mhr-template-data.py) stores, beside the network,
// reference poses from the animation library with the weights numpy computed
// for them. The browser driver must reproduce those weights, give the rest pose
// no correction, write them to the corrective morph targets of a loaded model,
// and stay out of the way on a model that ships no correctives. Whether the
// pose-to-feature mapping matches MHR's own is pinned in
// workers/avatar-reconstruction/test_mhr_template.py against MHR itself.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Bone, Group, Mesh, BoxGeometry } from 'three';
import { createPoseCorrectives, correctiveWeights, decodePoseCorrectives } from '../src/pose-correctives.js';
import { AnimationManager } from '../src/animation-manager.js';

const GLB = resolve(import.meta.dirname, '../workers/avatar-reconstruction/templates/mhr.glb');

let raw;
let data;
let gltfBytes;

/** The template as three would load it, minus textures (Node has no image decoder). */
async function loadModel() {
	const gltf = await new GLTFLoader().parseAsync(gltfBytes.slice(0), '');
	return gltf.scene;
}

function skinned(model, name) {
	let found = null;
	model.traverse((n) => {
		if (n.isSkinnedMesh && n.name === name) found = n;
	});
	return found;
}

/** Bones in the network's order, by canonical name. */
function bonesOf(model) {
	const byName = new Map();
	model.traverse((n) => {
		if (n.isBone) byName.set(n.name.replace(/^mixamorig:?/, ''), n);
	});
	return data.bones.map((b) => byName.get(b));
}

beforeAll(async () => {
	const io = new NodeIO();
	const doc = await io.readBinary(new Uint8Array(readFileSync(GLB)));
	raw = doc.getRoot().listNodes().find((n) => n.getName() === 'ReconstructionTemplate').getExtras().poseCorrectives;
	data = decodePoseCorrectives(raw);
	for (const m of doc.getRoot().listMaterials()) m.setBaseColorTexture(null);
	for (const t of doc.getRoot().listTextures()) t.dispose();
	const out = await io.writeBinary(doc);
	gltfBytes = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
});

describe('pose correctives data', () => {
	it('ships a version-1 network over the canonical bones', () => {
		expect(raw.version).toBe(1);
		expect(data.bones).toHaveLength(52);
		expect(data.targets).toHaveLength(24);
		expect(data.joints.length / 2).toBe(51);
		expect(data.hidden).toBeGreaterThan(2000);
		expect(raw.reference.length).toBeGreaterThanOrEqual(16);
	});

	it('refuses data whose arrays are out of step', () => {
		expect(decodePoseCorrectives(null)).toBeNull();
		expect(decodePoseCorrectives({ ...raw, version: 2 })).toBeNull();
		expect(() => decodePoseCorrectives({ ...raw, hidden: raw.hidden + 1 })).toThrow(/row pointers/);
	});
});

describe('correctiveWeights', () => {
	it('reproduces the weights the build computed for every reference pose', () => {
		for (const ref of raw.reference) {
			const w = correctiveWeights(data, ref.pose);
			const scale = Math.max(...ref.weights.map(Math.abs));
			expect(scale, ref.clip).toBeGreaterThan(0.05);
			for (let k = 0; k < w.length; k++) {
				expect(Math.abs(w[k] - ref.weights[k]), `${ref.clip} corrective_${k}`).toBeLessThan(1e-4 * Math.max(1, scale));
			}
		}
	});

	it('gives the rest pose exactly no correction', () => {
		const rest = new Float64Array(data.bones.length * 4);
		for (let b = 0; b < data.bones.length; b++) rest[b * 4 + 3] = 1;
		expect(Array.from(correctiveWeights(data, rest)).every((v) => v === 0)).toBe(true);
	});
});

describe('createPoseCorrectives', () => {
	it('writes the weights of the current pose to the corrective targets of Body and Head', async () => {
		const model = await loadModel();
		const driver = createPoseCorrectives(model);
		expect(driver).not.toBeNull();
		const body = skinned(model, 'Body');
		const head = skinned(model, 'Head');
		const ref = raw.reference.reduce((a, b) => (Math.max(...b.weights.map(Math.abs)) > Math.max(...a.weights.map(Math.abs)) ? b : a));
		bonesOf(model).forEach((bone, i) => bone.quaternion.fromArray(ref.pose, i * 4));
		driver.update();
		for (let k = 0; k < data.targets.length; k++) {
			const name = data.targets[k];
			expect(body.morphTargetInfluences[body.morphTargetDictionary[name]]).toBeCloseTo(ref.weights[k], 4);
			if (name in head.morphTargetDictionary) {
				expect(head.morphTargetInfluences[head.morphTargetDictionary[name]]).toBeCloseTo(ref.weights[k], 4);
			}
		}
		// The face targets are left to the face: a corrective never writes jawOpen.
		expect(head.morphTargetInfluences[head.morphTargetDictionary.jawOpen]).toBe(0);

		driver.reset();
		for (const name of data.targets) expect(body.morphTargetInfluences[body.morphTargetDictionary[name]]).toBe(0);
	});

	it('returns null for a model with no correctives or without a bone they need', async () => {
		const plain = new Group();
		plain.add(new Bone(), new Mesh(new BoxGeometry()));
		expect(createPoseCorrectives(plain)).toBeNull();
		expect(createPoseCorrectives(null)).toBeNull();

		const model = await loadModel();
		const foot = bonesOf(model)[data.bones.indexOf('LeftFoot')];
		foot.name = 'SomethingElse';
		expect(createPoseCorrectives(model)).toBeNull();
	});

	it('is driven by AnimationManager on every frame of a playing clip', async () => {
		const model = await loadModel();
		const body = skinned(model, 'Body');
		const mgr = new AnimationManager();
		mgr.attach(model);
		const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../public/animations/manifest.json'), 'utf8'));
		const def = manifest.find((d) => d.name === 'av-stand-crouch-stand');
		const clip = JSON.parse(readFileSync(resolve(import.meta.dirname, '../public', def.url.replace(/^\//, '')), 'utf8'));
		mgr.injectClip(def.name, clip, { loop: true });
		expect(await mgr.play(def.name)).toBe(true);
		for (let i = 0; i < 40; i++) mgr.update(0.05);
		const influences = data.targets.map((t) => body.morphTargetInfluences[body.morphTargetDictionary[t]]);
		expect(Math.max(...influences.map(Math.abs))).toBeGreaterThan(0.1);

		mgr.detach();
		expect(data.targets.every((t) => body.morphTargetInfluences[body.morphTargetDictionary[t]] === 0)).toBe(true);
	});
});
