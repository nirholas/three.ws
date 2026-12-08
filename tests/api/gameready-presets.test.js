/**
 * The engine presets are one module that both the packager
 * (api/_lib/gameready-package.js) and the Forge page (src/forge-gameready.js)
 * read, so what the page promises for an engine is the data the package is
 * built from. This pins that the module stays browser-safe and that every
 * line the page shows comes from a preset field the packaging tests check.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import * as presets from '../../api/_lib/gameready-presets.js';
import * as pkg from '../../api/_lib/gameready-package.js';

const { ENGINE_PRESETS, ENGINE_IDS, DEFAULT_ENGINE, presetSummary } = presets;

describe('gameready-presets', () => {
	it('is the one source the packager re-exports', () => {
		expect(pkg.ENGINE_PRESETS).toBe(ENGINE_PRESETS);
		expect(pkg.ENGINE_IDS).toBe(ENGINE_IDS);
		expect(pkg.DEFAULT_ENGINE).toBe(DEFAULT_ENGINE);
		expect(pkg.assetNames).toBe(presets.assetNames);
		expect(pkg.assetBaseName).toBe(presets.assetBaseName);
	});

	it('imports nothing a browser cannot load', () => {
		const src = readFileSync(new URL('../../api/_lib/gameready-presets.js', import.meta.url), 'utf8');
		expect(src).not.toMatch(/^\s*import\s/m);
		expect(src).not.toMatch(/require\(/);
	});

	it('summarises Unity from its preset: FBX, Y up, three LODs in a LOD Group, a collider, metallic/smoothness', () => {
		const s = presetSummary('unity');
		expect(s.label).toBe('Unity');
		expect(s.file).toBe('FBX');
		expect(s.lines).toEqual([
			'FBX, Y up, Z forward, real-world size',
			'3 levels of detail (100%, 50%, 25%) named for a LOD Group',
			'Convex collider mesh (<Name>_Collider)',
			'Metallic/smoothness map when the source has a metal/roughness texture',
		]);
	});

	it('summarises Unreal: FBX, Z up, SM_ names, UCX_ collision, ORM, engine-built LODs', () => {
		expect(presetSummary('unreal').lines).toEqual([
			'FBX, Z up, real-world size',
			'One mesh: Unreal builds the levels of detail (or use Nanite)',
			'Convex collision (UCX_SM_<Name>_00)',
			'ORM packed map when the source has a metal/roughness texture',
		]);
	});

	it('summarises Godot and glTF as metre GLBs with the glTF axes', () => {
		expect(presetSummary('godot').lines).toEqual([
			'GLB, Y up, Z forward, metres',
			'One mesh: Godot builds the levels of detail on import',
			'Convex collision (<name>-convcolonly)',
			'glTF metal/roughness material',
		]);
		expect(presetSummary('gltf').lines).toEqual([
			'GLB, Y up, Z forward, metres',
			'3 levels of detail (100%, 50%, 25%) as separate GLB files',
			'No collision mesh: add one in your physics engine',
			'glTF metal/roughness material',
		]);
	});

	it('every summary line is ASCII with no long dashes', () => {
		for (const id of ENGINE_IDS) {
			for (const line of presetSummary(id).lines) expect(line).toMatch(/^[\x20-\x7e]+$/);
		}
	});

	it('returns null for an unknown engine', () => {
		expect(presetSummary('cryengine')).toBeNull();
	});
});
