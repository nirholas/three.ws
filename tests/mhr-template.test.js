// The MHR reconstruction template (workers/avatar-reconstruction/templates/mhr.glb),
// built by scripts/build-mhr-template.mjs from Meta's MHR (Apache-2.0).
//
// Pins what the viewer, the clips and the wardrobe rely on: valid glTF, the
// canonical mixamorig skeleton (the whole clip library retargets onto it), the
// material names classify into the realism classes the viewer upgrades, the
// head carries the ARKit and viseme set the lipsync runtime drives, the face
// animates under real three.js morph blending, and the Apache NOTICE ships.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import gltfValidator from 'gltf-validator';
import { NodeIO } from '@gltf-transform/core';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CANONICAL_BONES, canonicalizeBoneName } from '../src/glb-canonicalize.js';
import { classifyAvatarNode } from '../src/shared/avatar-material-realism.js';
import { ARKIT_NAMES, OCULUS_TO_ARKIT } from '../src/voice/arkit-blendshapes.js';

const GLB = resolve(import.meta.dirname, '../workers/avatar-reconstruction/templates/mhr.glb');
const NOTICE = resolve(import.meta.dirname, '../workers/avatar-reconstruction/templates/mhr.NOTICE');

let doc;
let bytes;
beforeAll(async () => {
	bytes = readFileSync(GLB);
	doc = await new NodeIO().readBinary(new Uint8Array(bytes));
});

describe('mhr.glb', () => {
	it('is valid glTF', async () => {
		const report = await gltfValidator.validateBytes(new Uint8Array(bytes));
		expect(report.issues.numErrors).toBe(0);
	});

	it('uses the canonical mixamorig skeleton, every bone is a canonical bone', () => {
		const joints = doc.getRoot().listSkins()[0].listJoints().map((j) => j.getName());
		expect(joints).toHaveLength(52);
		for (const name of joints) {
			expect(canonicalizeBoneName(name), name).toBe(name.replace(/^mixamorig:/, ''));
			expect(CANONICAL_BONES).toContain(canonicalizeBoneName(name));
		}
	});

	it('names materials so the viewer classifies skin, eyes and teeth', () => {
		const byName = Object.fromEntries(doc.getRoot().listMaterials().map((m) => [m.getName(), classifyAvatarNode({ name: '', material: { name: m.getName() } })]));
		expect(byName).toEqual({ MHR_Skin: 'skin', MHR_Eye: 'eye', MHR_Teeth: 'teeth', MHR_Tongue: 'teeth', MHR_Mouth: 'teeth' });
	});

	it('keeps Head separate with the full ARKit and viseme set, and declares itself', () => {
		const head = doc.getRoot().listMeshes().find((m) => m.getName() === 'Head');
		const names = head.getExtras().targetNames;
		for (const n of [...ARKIT_NAMES, ...Object.keys(OCULUS_TO_ARKIT)]) expect(names, n).toContain(n);
		const info = doc.getRoot().getExtras().reconstruction;
		expect(info.headMesh).toBe('Head');
		expect(info.skinMeshes).toEqual(['Body', 'Head']);
		expect(Object.keys(info.bodyTypes).sort()).toEqual(['female', 'male', 'neutral']);
		expect(info.skinJoints).toHaveLength(52);
	});

	it('animates the face under real three.js morph blending', async () => {
		// three's loader decodes images through browser APIs the node test runner
		// lacks, so load a copy without the (flat colour) textures.
		const copy = await new NodeIO().readBinary(new Uint8Array(bytes));
		for (const m of copy.getRoot().listMaterials()) m.setBaseColorTexture(null);
		for (const t of copy.getRoot().listTextures()) t.dispose();
		const stripped = await new NodeIO().writeBinary(copy);
		const gltf = await new GLTFLoader().parseAsync(stripped.buffer.slice(stripped.byteOffset, stripped.byteOffset + stripped.byteLength), '');
		let head;
		gltf.scene.traverse((o) => {
			if (o.isSkinnedMesh && o.name === 'Head') head = o;
		});
		const idx = head.morphTargetDictionary;
		const rest = head.geometry.attributes.position.array.slice();
		const jaw = head.geometry.morphAttributes.position[idx.jawOpen].array;
		let moved = 0;
		for (let i = 1; i < jaw.length; i += 3) if (Math.abs(jaw[i]) > 0.005) moved++;
		expect(moved).toBeGreaterThan(20);
		expect(rest.length).toBe(head.geometry.attributes.position.array.length);
	});
});

describe('licence', () => {
	it('ships the Apache-2.0 NOTICE and licence text beside the template', () => {
		expect(existsSync(NOTICE)).toBe(true);
		const text = readFileSync(NOTICE, 'utf8');
		expect(text).toMatch(/Apache License, Version 2\.0/);
		expect(text).toMatch(/Meta Platforms/);
		expect(text).toMatch(/ICT-FaceKit/);
		expect(existsSync(resolve(NOTICE, '../mhr.LICENSE.txt'))).toBe(true);
	});
});
