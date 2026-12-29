import { describe, it, expect } from 'vitest';
import {
	Group,
	Mesh,
	PlaneGeometry,
	SphereGeometry,
	BufferGeometry,
	BufferAttribute,
	MeshPhysicalMaterial,
	MeshStandardMaterial,
	Matrix4,
	Bone,
	Skeleton,
	SkinnedMesh,
	Float32BufferAttribute,
	Uint16BufferAttribute,
} from 'three';
import {
	measureUvDensity,
	detailScaleFor,
	skinDetailPatch,
	skinDetailGlsl,
	skinDetailFeature,
	TILE_METERS,
	SKIN_DETAIL_PATCH_ID,
} from '../src/shared/realism/skin-detail.js';
import { applyRealismFeatures, listRealismFeatures } from '../src/shared/realism/features.js';
import { listMaterialPatches } from '../src/shared/realism/material-hooks.js';
import { buildSkinDetailNodes } from '../src/shared/realism/skin-detail-tsl.js';

function skinMesh(geometry, material = new MeshPhysicalMaterial({ name: 'Wolf3D_Skin' })) {
	const mesh = new Mesh(geometry, material);
	mesh.name = 'Wolf3D_Head';
	return mesh;
}

describe('UV density', () => {
	it('measures UV units per metre on a plane (1 m wide, uv 0..1 gives density 1)', () => {
		const m = measureUvDensity(new PlaneGeometry(1, 1, 8, 8));
		expect(m.density).toBeCloseTo(1, 5);
		expect(m.usable).toBe(true);
		expect(m.spread).toBeCloseTo(1, 4);
	});

	it('scales with the world matrix: a 0.25 m plane has density 4', () => {
		const m = measureUvDensity(new PlaneGeometry(1, 1), new Matrix4().makeScale(0.25, 0.25, 0.25));
		expect(m.density).toBeCloseTo(4, 5);
		expect(m.worldScale).toBeCloseTo(0.25, 6);
	});

	it('sets tiling so one tile covers TILE_METERS of skin', () => {
		const m = measureUvDensity(new PlaneGeometry(1, 1), new Matrix4().makeScale(0.25, 0.25, 0.25));
		const repeatsPerUv = detailScaleFor(m);
		// 1 uv = 0.25 m, so one tile (TILE_METERS) spans TILE_METERS / 0.25 uv.
		expect(1 / repeatsPerUv).toBeCloseTo(TILE_METERS / 0.25, 6);
	});

	it('rejects a mesh with no uv attribute and asks for triplanar', () => {
		const g = new PlaneGeometry(1, 1);
		g.deleteAttribute('uv');
		const m = measureUvDensity(g);
		expect(m.usable).toBe(false);
		expect(m.reason).toBe('no uv attribute');
		expect(detailScaleFor({ ...m, worldScale: 0.5 })).toBeCloseTo(0.5 / TILE_METERS, 6);
	});

	it('rejects collapsed uv triangles', () => {
		const g = new PlaneGeometry(1, 1, 4, 4);
		const uv = g.getAttribute('uv');
		for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5, 0.5);
		const m = measureUvDensity(g);
		expect(m.usable).toBe(false);
	});

	it('rejects a packed atlas whose texel density varies more than 8x', () => {
		// Two triangles of equal world area, one with 10x the uv scale.
		const g = new BufferGeometry();
		g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0]), 3));
		g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 0.1, 0, 0, 0.1, 0.5, 0, 1.5, 0, 0.5, 1]), 2));
		const m = measureUvDensity(g);
		expect(m.spread).toBeGreaterThan(8);
		expect(m.usable).toBe(false);
		expect(m.reason).toBe('uneven uv density');
	});

	it('measures a skinned mesh by its skinned size, not its bind-space size', () => {
		// Bind-space plane is 1 unit; the one bone stretches it to 2 m in the current pose.
		const g = new PlaneGeometry(1, 1, 2, 2);
		const n = g.getAttribute('position').count;
		g.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(n * 4), 4));
		g.setAttribute('skinWeight', new Float32BufferAttribute(Array.from({ length: n }, () => [1, 0, 0, 0]).flat(), 4));
		const bone = new Bone();
		const mesh = new SkinnedMesh(g, new MeshPhysicalMaterial());
		mesh.add(bone);
		mesh.bind(new Skeleton([bone]));
		bone.scale.set(2, 2, 2);
		mesh.updateMatrixWorld(true);
		const m = measureUvDensity(g, mesh.matrixWorld, mesh);
		expect(m.density).toBeCloseTo(0.5, 4);
		expect(m.worldScale).toBeCloseTo(2, 4);
		expect(m.usable).toBe(true);
	});

	it('measures a sphere (shared, indexed geometry) without error', () => {
		const m = measureUvDensity(new SphereGeometry(0.1, 32, 24));
		expect(Number.isFinite(m.density)).toBe(true);
		expect(m.triangles).toBeGreaterThan(0);
	});
});

describe('skin detail patch', () => {
	const state = { map: { value: null }, scale: { value: 10 }, strength: { value: 1 }, cavity: { value: 1 } };

	function run(mode) {
		const shader = {
			uniforms: {},
			vertexShader: '#include <common>\n#include <begin_vertex>\n',
			fragmentShader: '#include <common>\n#include <normal_fragment_maps>\n#include <aomap_fragment>\n',
		};
		skinDetailPatch(mode, state).apply(shader);
		return shader;
	}

	it('injects the sampler, normal blend and cavity into the physical program (uv)', () => {
		const s = run('uv');
		expect(s.uniforms.uSkinDetailMap).toBe(state.map);
		expect(s.uniforms.uSkinDetailScale).toBe(state.scale);
		expect(s.vertexShader).toContain('vSkinDetailUv = uv;');
		expect(s.fragmentShader).toContain('uniform sampler2D uSkinDetailMap;');
		expect(s.fragmentShader).toContain('skinDetailSample( vSkinDetailUv * uSkinDetailScale');
		expect(s.fragmentShader).toContain('reflectedLight.directSpecular *= skinSpecOcc');
		expect(s.fragmentShader.indexOf('skinDetailSample( vSkinDetailUv')).toBeGreaterThan(s.fragmentShader.indexOf('#include <normal_fragment_maps>'));
	});

	it('keeps the detail until a pore cell (8 texels) drops under 2 pixels', () => {
		// Fading from 1 texel per pixel erased the pores at any normal viewing distance.
		expect(run('uv').fragmentShader).toContain('smoothstep( 4.0, 10.0, footprint )');
	});

	it('uses three weighted planar samples in triplanar mode', () => {
		const s = run('triplanar');
		expect((s.fragmentShader.match(/skinDetailSample\( sp\./g) || []).length).toBe(3);
		expect(s.fragmentShader).not.toContain('vSkinDetailUv * uSkinDetailScale');
	});

	it('gives each mode its own program cache key', () => {
		expect(skinDetailPatch('uv', state).key).not.toBe(skinDetailPatch('triplanar', state).key);
		expect(skinDetailGlsl('uv').apply).not.toBe(skinDetailGlsl('triplanar').apply);
	});
});

describe('skin detail feature wiring', () => {
	it('is registered on the skinDetail key for skin on both backends', () => {
		const f = listRealismFeatures().find((x) => x.id === SKIN_DETAIL_PATCH_ID);
		expect(f).toBeTruthy();
		expect(f.key).toBe('skinDetail');
		expect(f.classes).toEqual(['skin']);
		expect(f.backends).toEqual(['webgl', 'webgpu']);
		expect(f.apply).toBe(skinDetailFeature.apply);
	});

	function avatar() {
		const root = new Group();
		const skin = skinMesh(new PlaneGeometry(0.2, 0.2, 4, 4));
		const prop = new Mesh(new PlaneGeometry(1, 1), new MeshPhysicalMaterial({ name: 'Barrel' }));
		root.add(skin, prop);
		return { root, skin, prop };
	}

	it('patches only skin materials when on', () => {
		const { root, skin, prop } = avatar();
		applyRealismFeatures(root, { skinDetail: true }, { backend: 'webgl' });
		expect(listMaterialPatches(skin.material)).toContain(SKIN_DETAIL_PATCH_ID);
		expect(listMaterialPatches(prop.material)).toEqual([]);
	});

	it('leaves the material untouched when off (no patch, original hooks)', () => {
		const { root, skin } = avatar();
		const compile = skin.material.onBeforeCompile;
		const key = skin.material.customProgramCacheKey;
		applyRealismFeatures(root, { skinDetail: false }, { backend: 'webgl' });
		expect(listMaterialPatches(skin.material)).toEqual([]);
		expect(skin.material.onBeforeCompile).toBe(compile);
		expect(skin.material.customProgramCacheKey).toBe(key);
	});

	it('removes the patch when switched off after being on', () => {
		const { root, skin } = avatar();
		applyRealismFeatures(root, { skinDetail: true }, { backend: 'webgl' });
		applyRealismFeatures(root, { skinDetail: false }, { backend: 'webgl' });
		expect(listMaterialPatches(skin.material)).toEqual([]);
	});

	it('does not recompile on a repeated apply (same patch object reused)', () => {
		const { root, skin } = avatar();
		applyRealismFeatures(root, { skinDetail: true }, { backend: 'webgl' });
		skin.material.needsUpdate = false;
		const version = skin.material.version;
		applyRealismFeatures(root, { skinDetail: true }, { backend: 'webgl' });
		expect(skin.material.version).toBe(version);
	});

	it('stacks with skin translucency on one material', () => {
		const { root, skin } = avatar();
		applyRealismFeatures(root, { sss: true, skinDetail: true }, { backend: 'webgl' });
		expect(listMaterialPatches(skin.material)).toEqual(['skin-translucency', SKIN_DETAIL_PATCH_ID]);
	});

	it('also patches a plain MeshStandardMaterial skin', () => {
		const root = new Group();
		const m = skinMesh(new PlaneGeometry(1, 1), new MeshStandardMaterial({ name: 'Wolf3D_Skin' }));
		root.add(m);
		applyRealismFeatures(root, { skinDetail: true }, { backend: 'webgl' });
		expect(listMaterialPatches(m.material)).toContain(SKIN_DETAIL_PATCH_ID);
	});
});

describe('WebGPU graph', () => {
	it('builds the uv and triplanar node graphs from the real TSL module', async () => {
		const tsl = await import('three/tsl');
		const { Texture } = await import('three');
		const texNode = tsl.texture(new Texture());
		for (const mode of ['uv', 'triplanar']) {
			const g = buildSkinDetailNodes(tsl, texNode, { mode, scale: 12 });
			expect(g.normalNode.isNode).toBe(true);
			expect(g.cavity.isNode).toBe(true);
			expect(g.uniforms.strength.value).toBe(0);
			expect(g.uniforms.scale.value).toBe(12);
		}
	});
});
