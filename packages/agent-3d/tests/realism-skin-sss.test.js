import { describe, it, expect } from 'vitest';
import { Group, Mesh, BoxGeometry, MeshStandardMaterial, MeshPhysicalMaterial } from 'three';
import { buildSkinKernel, skinTranslucencyPatch, SSS_TAPS } from '../src/shared/realism/skin-sss.js';
import { applyRealismFeatures, listRealismFeatures } from '../src/shared/realism/features.js';
import { applyAvatarMaterialRealism } from '../src/shared/avatar-material-realism.js';
import { listMaterialPatches } from '../src/shared/realism/material-hooks.js';

describe('skin diffusion kernel', () => {
	const kernel = buildSkinKernel();

	it('has the configured tap count with the centre tap first', () => {
		expect(kernel).toHaveLength(SSS_TAPS);
		expect(kernel[0].offset).toBe(0);
	});

	it('conserves energy in every channel', () => {
		for (let c = 0; c < 3; c++) {
			const sum = kernel.reduce((a, k) => a + k.weight[c], 0);
			expect(sum).toBeCloseTo(1, 6);
		}
	});

	it('is symmetric around the centre', () => {
		const offsets = kernel.slice(1).map((k) => k.offset).sort((a, b) => a - b);
		for (let i = 0; i < offsets.length / 2; i++) {
			expect(offsets[i]).toBeCloseTo(-offsets[offsets.length - 1 - i], 6);
		}
	});

	it('lets red travel further than blue (skin scatters red the most)', () => {
		const far = kernel.filter((k) => Math.abs(k.offset) > 1.5);
		const red = far.reduce((a, k) => a + k.weight[0], 0);
		const blue = far.reduce((a, k) => a + k.weight[2], 0);
		expect(red).toBeGreaterThan(blue);
		const spread = (c) => kernel.slice(1).reduce((a, k) => a + k.weight[c], 0);
		expect(spread(0)).toBeGreaterThan(spread(2));
	});

	it('keeps the centre as the heaviest tap and every weight non-negative', () => {
		for (let c = 0; c < 3; c++) {
			const w = kernel.map((k) => k.weight[c]);
			expect(Math.max(...w)).toBe(w[0]);
			expect(Math.min(...w)).toBeGreaterThanOrEqual(0);
		}
	});
});

describe('skin translucency', () => {
	it('injects a transmittance term after the lights and keys the program', () => {
		const patch = skinTranslucencyPatch();
		const shader = { fragmentShader: 'x\n#include <lights_fragment_end>\ny' };
		patch.apply(shader);
		expect(shader.fragmentShader).toContain('reflectedLight.directDiffuse +=');
		expect(shader.fragmentShader).toContain('geometryViewDir');
		expect(skinTranslucencyPatch(0.5).key).not.toBe(patch.key);
	});

	it('is a registered feature that follows the sss option on skin only', () => {
		expect(listRealismFeatures().map((f) => f.id)).toContain('skin-translucency');
		const root = new Group();
		const head = new Mesh(new BoxGeometry(), new MeshPhysicalMaterial({ name: 'skin' }));
		head.name = 'Wolf3D_Head';
		const hair = new Mesh(new BoxGeometry(), new MeshPhysicalMaterial({ name: 'hair' }));
		hair.name = 'Wolf3D_Hair';
		root.add(head, hair);

		expect(applyRealismFeatures(root, { sss: true }, { backend: 'webgl' })).toBe(1);
		expect(listMaterialPatches(head.material)).toEqual(['skin-translucency']);
		expect(listMaterialPatches(hair.material)).toEqual([]);

		applyRealismFeatures(root, { sss: false }, { backend: 'webgl' });
		expect(listMaterialPatches(head.material)).toEqual([]);

		expect(applyRealismFeatures(root, { sss: true }, { backend: 'webgpu' })).toBe(0);
	});
});

describe('skin material, SSS on', () => {
	function skin(opts) {
		const root = new Group();
		const m = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: 'skin' }));
		m.name = 'Wolf3D_Head';
		root.add(m);
		applyAvatarMaterialRealism(root, opts);
		return m.material;
	}

	it('keeps today exact sheen when SSS is off or unspecified', () => {
		expect(skin().sheen).toBe(0.35);
		expect(skin({ sss: false }).sheen).toBe(0.35);
	});

	it('drops the sheen stand-in once real scattering is active', () => {
		const m = skin({ sss: true });
		expect(m.sheen).toBeLessThan(0.1);
		expect(m.roughness).toBeGreaterThanOrEqual(0.45);
		expect(m.specularIntensity).toBe(0.6);
	});
});
