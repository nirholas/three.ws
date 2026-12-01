// <agent-3d> only fetches glTF-Transform (src/khr-variants.js) for a model that
// declares KHR_materials_variants. Before this gate every model load pulled the
// library into the embed bundle and re-parsed the whole GLB through it.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { declaresMaterialVariants, KHR_MATERIALS_VARIANTS } from '../src/khr-variants-detect.js';

describe('declaresMaterialVariants', () => {
	it('is true when the glTF JSON lists the extension', () => {
		const gltf = { parser: { json: { extensionsUsed: ['KHR_texture_transform', KHR_MATERIALS_VARIANTS] } } };
		expect(declaresMaterialVariants(gltf)).toBe(true);
	});

	it('is false for a model without it, or without the list', () => {
		expect(declaresMaterialVariants({ parser: { json: { extensionsUsed: ['VRMC_vrm'] } } })).toBe(false);
		expect(declaresMaterialVariants({ parser: { json: {} } })).toBe(false);
		expect(declaresMaterialVariants({ parser: { json: { extensionsUsed: 'KHR_materials_variants' } } })).toBe(false);
		expect(declaresMaterialVariants(null)).toBe(false);
		expect(declaresMaterialVariants({})).toBe(false);
	});
});

describe('<agent-3d> keeps glTF-Transform off its startup path', () => {
	const element = readFileSync(fileURLToPath(new URL('../src/element.js', import.meta.url)), 'utf8');

	it('has no static import of khr-variants.js', () => {
		expect(element).not.toMatch(/^import[^;]*from\s+['"]\.\/khr-variants\.js['"]/m);
	});

	it('loads it on demand behind the declaration check', () => {
		expect(element).toMatch(/declaresMaterialVariants\(gltf\)[\s\S]{0,200}import\(\s*['"]\.\/khr-variants\.js['"]\s*\)/);
	});
});
