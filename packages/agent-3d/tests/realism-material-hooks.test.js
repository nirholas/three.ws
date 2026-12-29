import { describe, it, expect } from 'vitest';
import { MeshPhysicalMaterial } from 'three';
import {
	addMaterialPatch,
	removeMaterialPatch,
	hasMaterialPatch,
	listMaterialPatches,
} from '../src/shared/realism/material-hooks.js';

function patchThat(id, key, marker) {
	return {
		id,
		key,
		apply(shader) {
			shader.fragmentShader += `\n// ${marker}`;
		},
	};
}

const compile = (m) => {
	const shader = { fragmentShader: '#include <common>', vertexShader: '', uniforms: {} };
	m.onBeforeCompile(shader, {});
	return shader;
};

describe('chained material patches', () => {
	it('applies two patches on one material and gives each its own cache key part', () => {
		const m = new MeshPhysicalMaterial();
		const base = m.customProgramCacheKey();
		addMaterialPatch(m, patchThat('skin-translucency', 'sss:v1', 'A'));
		const keyOne = m.customProgramCacheKey();
		addMaterialPatch(m, patchThat('skin-detail', 'detail:v1', 'B'));
		const keyTwo = m.customProgramCacheKey();

		const shader = compile(m);
		expect(shader.fragmentShader).toContain('// A');
		expect(shader.fragmentShader).toContain('// B');
		expect(shader.fragmentShader.indexOf('// A')).toBeLessThan(shader.fragmentShader.indexOf('// B'));

		expect(new Set([base, keyOne, keyTwo]).size).toBe(3);
		expect(keyTwo).toContain('sss:v1');
		expect(keyTwo).toContain('detail:v1');
		expect(listMaterialPatches(m)).toEqual(['skin-translucency', 'skin-detail']);
	});

	it('keeps an onBeforeCompile and cache key the material already had', () => {
		const m = new MeshPhysicalMaterial();
		m.onBeforeCompile = (shader) => {
			shader.fragmentShader += '\n// ORIGINAL';
		};
		m.customProgramCacheKey = () => 'orig-key';
		addMaterialPatch(m, patchThat('p', 'p:v1', 'P'));
		const shader = compile(m);
		expect(shader.fragmentShader).toContain('// ORIGINAL');
		expect(shader.fragmentShader).toContain('// P');
		expect(m.customProgramCacheKey()).toBe('orig-key|p:v1');
	});

	it('replaces a patch by id, and only asks for a recompile when something changed', () => {
		const m = new MeshPhysicalMaterial();
		const p = patchThat('p', 'p:v1', 'ONE');
		const v0 = m.version;
		expect(addMaterialPatch(m, p)).toBe(true);
		expect(m.version).toBeGreaterThan(v0);
		const v1 = m.version;
		expect(addMaterialPatch(m, p)).toBe(false);
		expect(m.version).toBe(v1);
		expect(addMaterialPatch(m, patchThat('p', 'p:v2', 'TWO'))).toBe(true);
		expect(listMaterialPatches(m)).toEqual(['p']);
		expect(compile(m).fragmentShader).toContain('// TWO');
		expect(compile(m).fragmentShader).not.toContain('// ONE');
	});

	it('removes a patch and restores the cache key', () => {
		const m = new MeshPhysicalMaterial();
		addMaterialPatch(m, patchThat('a', 'a:v1', 'A'));
		const withA = m.customProgramCacheKey();
		addMaterialPatch(m, patchThat('b', 'b:v1', 'B'));
		expect(removeMaterialPatch(m, 'b')).toBe(true);
		expect(m.customProgramCacheKey()).toBe(withA);
		expect(hasMaterialPatch(m, 'b')).toBe(false);
		expect(compile(m).fragmentShader).not.toContain('// B');
		expect(removeMaterialPatch(m, 'nope')).toBe(false);
	});

	it('ignores a malformed patch', () => {
		const m = new MeshPhysicalMaterial();
		expect(addMaterialPatch(m, { id: 'x' })).toBe(false);
		expect(addMaterialPatch(null, patchThat('x', 'x', 'X'))).toBe(false);
	});
});
