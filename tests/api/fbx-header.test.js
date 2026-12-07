// readFbxGlobalSettings and readFbxScene against real FBX files written by the
// remesh worker's Blender exporter (tests/fixtures/gameready/README.md).

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { readFbxGlobalSettings, readFbxScene } from '../../api/_lib/fbx-header.js';

const fixture = (name) => readFileSync(new URL(`../fixtures/gameready/${name}`, import.meta.url));

describe('readFbxGlobalSettings', () => {
	it('reads the Unity preset as Y up, one metre per unit', () => {
		const s = readFbxGlobalSettings(fixture('tallbox-unity.fbx'));
		expect(s.version).toBe(7400);
		expect(s.upAxis).toBe('+Y');
		expect(s.unitScaleFactor).toBe(100);
		expect(s.metresPerUnit).toBe(1);
	});

	it('reads the Unreal preset as Z up', () => {
		expect(readFbxGlobalSettings(fixture('tallbox-unreal.fbx')).upAxis).toBe('+Z');
	});

	it('answers null for bytes that are not a binary FBX', () => {
		expect(readFbxGlobalSettings(Buffer.from('; FBX 7.4.0 project file'))).toBeNull();
	});
});

describe('readFbxScene', () => {
	it('measures the real size along the declared up axis (Unity: 2 m on Y)', () => {
		const scene = readFbxScene(fixture('tallbox-unity.fbx'));
		expect(scene.meshes).toHaveLength(1);
		expect(scene.meshes[0].name).toBe('TallBox');
		expect(scene.meshes[0].vertexCount).toBe(8);
		expect(scene.sizeMetres.map((v) => +v.toFixed(4))).toEqual([0.5, 2, 1]);
	});

	it('measures the Unreal file with the height on Z', () => {
		const scene = readFbxScene(fixture('tallbox-unreal.fbx'));
		expect(scene.sizeMetres.map((v) => +v.toFixed(4))).toEqual([0.5, 1, 2]);
	});

	it('reports node transforms and parents, including a rotated root', () => {
		const flat = readFbxScene(fixture('tallbox-unity.fbx'));
		expect(flat.models.every((m) => m.rotation.every((r) => Math.abs(r) < 1e-3))).toBe(true);
		const rotated = readFbxScene(fixture('tallbox-unity-rotated-root.fbx'));
		const root = rotated.models.find((m) => m.parent === null);
		expect(root.rotation[0]).toBeCloseTo(-90, 3);
		expect(rotated.models.find((m) => m.name === 'TallBox').parent).toBe(root.name);
		// The rotation is applied when measuring, so the size is still right.
		expect(rotated.sizeMetres.map((v) => +v.toFixed(4))).toEqual([0.5, 2, 1]);
	});
});
