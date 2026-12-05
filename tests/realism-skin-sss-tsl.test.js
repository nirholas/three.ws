// The WebGPU skin SSS material path (src/shared/realism/skin-sss-tsl.js): a skin
// MeshPhysicalMaterial becomes a MeshSSSNodeMaterial that keeps every map and
// parameter, the registry swaps it in for backend 'webgpu' only, and turning
// the feature off puts the original back.
import { describe, it, expect } from 'vitest';
import { Mesh, BoxGeometry, Group, Color, Texture, Vector2, MeshPhysicalMaterial } from 'three';
import { MeshSSSNodeMaterial, MeshPhysicalNodeMaterial } from 'three/webgpu';
import {
	toSkinSssMaterial,
	copyMaterialFields,
	restoreSkinMaterial,
	skinSssSource,
	skinSssTslFeature,
	SKIN_SSS_TSL_ID,
} from '../src/shared/realism/skin-sss-tsl.js';
import { applyRealismFeatures, registerRealismFeature, listRealismFeatures } from '../src/shared/realism/features.js';
import { applyAvatarMaterialRealism } from '../src/shared/avatar-material-realism.js';
import { resolveRealismOptions } from '../src/shared/realism/options.js';

function skinMaterial() {
	const m = new MeshPhysicalMaterial({ name: 'Wolf3D_Skin', roughness: 0.55, metalness: 0 });
	m.color = new Color(0.8, 0.55, 0.45);
	m.map = new Texture();
	m.normalMap = new Texture();
	m.normalScale = new Vector2(0.7, 0.7);
	m.roughnessMap = new Texture();
	m.envMapIntensity = 0.6;
	m.specularIntensity = 0.6;
	m.sheen = 0.08;
	m.sheenColor = new Color(0xffe0c2);
	return m;
}

function avatar(material = skinMaterial()) {
	const root = new Group();
	const head = new Mesh(new BoxGeometry(1, 1, 1), material);
	head.name = 'Wolf3D_Head';
	const eye = new Mesh(new BoxGeometry(0.1, 0.1, 0.1), new MeshPhysicalMaterial({ name: 'Wolf3D_Eye' }));
	eye.name = 'EyeLeft';
	root.add(head, eye);
	return { root, head, eye };
}

describe('toSkinSssMaterial', () => {
	it('builds a MeshSSSNodeMaterial carrying every map and parameter', () => {
		const src = skinMaterial();
		const dst = toSkinSssMaterial(src);
		expect(dst).toBeInstanceOf(MeshSSSNodeMaterial);
		expect(dst.map).toBe(src.map);
		expect(dst.normalMap).toBe(src.normalMap);
		expect(dst.roughnessMap).toBe(src.roughnessMap);
		expect(dst.name).toBe('Wolf3D_Skin');
		expect(dst.roughness).toBeCloseTo(0.55);
		expect(dst.envMapIntensity).toBeCloseTo(0.6);
		expect(dst.specularIntensity).toBeCloseTo(0.6);
		expect(dst.sheen).toBeCloseTo(0.08);
		expect(dst.color.getHex()).toBe(src.color.getHex());
		expect(dst.normalScale.x).toBeCloseTo(0.7);
		// Copied by value, not aliased.
		expect(dst.color).not.toBe(src.color);
		expect(dst.normalScale).not.toBe(src.normalScale);
	});

	it('does not carry the source type flags onto the node material', () => {
		const dst = toSkinSssMaterial(skinMaterial());
		expect(dst.isNodeMaterial).toBe(true);
		expect(dst.type).toBe('MeshSSSNodeMaterial');
	});

	it('turns the subsurface term on with the WebGL translucency strength', () => {
		const dst = toSkinSssMaterial(skinMaterial());
		expect(dst.thicknessColorNode).not.toBeNull();
		expect(dst.thicknessAttenuationNode.value).toBeCloseTo(0.35);
		expect(dst.thicknessPowerNode.value).toBe(3);
		expect(dst.thicknessDistortionNode.value).toBe(0);
	});

	it('drives thickness from a baked map when the GLB carries one', () => {
		const withMap = skinMaterial();
		withMap.thicknessMap = new Texture();
		const a = toSkinSssMaterial(withMap).thicknessColorNode;
		const b = toSkinSssMaterial(skinMaterial()).thicknessColorNode;
		expect(a.getCacheKey()).not.toBe(b.getCacheKey());
	});

	it('remembers the source so it can be undone', () => {
		const src = skinMaterial();
		expect(skinSssSource(toSkinSssMaterial(src))).toBe(src);
	});
});

describe('copyMaterialFields', () => {
	it('copies in both directions and skips keys the target does not define', () => {
		const a = skinMaterial();
		const b = new MeshPhysicalMaterial();
		copyMaterialFields(a, b);
		expect(b.roughness).toBeCloseTo(0.55);
		expect(b.map).toBe(a.map);
		expect(b.uuid).not.toBe(a.uuid);
	});
});

describe('skin SSS feature registry wiring', () => {
	registerRealismFeature(skinSssTslFeature);

	it('registers beside the WebGL feature under the same sss key', () => {
		const list = listRealismFeatures().filter((f) => f.key === 'sss');
		expect(list.map((f) => f.backends[0]).sort()).toEqual(['webgl', 'webgpu']);
	});

	it('swaps skin to the SSS node material on webgpu and leaves the eyes alone', () => {
		const { root, head, eye } = avatar();
		const eyeBefore = eye.material;
		applyRealismFeatures(root, { sss: true }, { backend: 'webgpu' });
		expect(head.material).toBeInstanceOf(MeshSSSNodeMaterial);
		expect(eye.material).toBe(eyeBefore);
	});

	it('does nothing on webgl, where the pass and patch run instead', () => {
		const { root, head } = avatar();
		const before = head.material;
		applyRealismFeatures(root, { sss: true }, { backend: 'webgl' });
		expect(head.material).toBe(before);
	});

	it('is idempotent across repeated applications', () => {
		const { root, head } = avatar();
		applyRealismFeatures(root, { sss: true }, { backend: 'webgpu' });
		const first = head.material;
		applyRealismFeatures(root, { sss: true }, { backend: 'webgpu' });
		expect(head.material).toBe(first);
	});

	it('restores the original material, with the realism tuning made meanwhile, when switched off', () => {
		const { root, head } = avatar();
		const src = head.material;
		applyRealismFeatures(root, { sss: true }, { backend: 'webgpu' });
		head.material.sheen = 0.35;
		applyRealismFeatures(root, { sss: false }, { backend: 'webgpu' });
		expect(head.material).toBe(src);
		expect(src.sheen).toBeCloseTo(0.35);
	});

	it('survives the base realism pass re-running on an SSS material (same object, retuned)', () => {
		const { root, head } = avatar();
		applyRealismFeatures(root, { sss: true }, { backend: 'webgpu' });
		const sss = head.material;
		applyAvatarMaterialRealism(root, { sss: true });
		expect(head.material).toBe(sss);
		expect(sss.sheen).toBeCloseTo(0.08);
		applyAvatarMaterialRealism(root, { sss: false });
		expect(head.material).toBe(sss);
		expect(sss.sheen).toBeCloseTo(0.35);
	});

	it('swaps only the skin slot of a multi-material mesh', () => {
		const skin = skinMaterial();
		const other = new MeshPhysicalMaterial({ name: 'Wolf3D_Eye' });
		const mesh = new Mesh(new BoxGeometry(), [skin, other]);
		mesh.name = 'Avatar';
		const root = new Group();
		root.add(mesh);
		applyRealismFeatures(root, { sss: true }, { backend: 'webgpu' });
		expect(mesh.material[0]).toBeInstanceOf(MeshSSSNodeMaterial);
		expect(mesh.material[1]).toBeInstanceOf(MeshPhysicalMaterial);
	});

	it('wraps a node material another feature already put on the slot and keeps its restore entry reachable', () => {
		// skin-detail-tsl.js swaps the slot for a MeshPhysicalNodeMaterial and keeps
		// the original in a Map on the mesh, keyed by the node material's uuid.
		const DETAIL = Symbol.for('three.ws.skinDetail.originals');
		const { root, head } = avatar();
		const plain = head.material;
		const detail = new MeshPhysicalNodeMaterial();
		copyMaterialFields(plain, detail);
		detail.userData = { skinDetailNode: true };
		head[DETAIL] = new Map([[detail.uuid, plain]]);
		head.material = detail;

		applyRealismFeatures(root, { sss: true, skinDetail: true }, { backend: 'webgpu' });
		const sss = head.material;
		expect(sss).toBeInstanceOf(MeshSSSNodeMaterial);
		expect(sss.userData.skinDetailNode).toBe(true);
		expect(head[DETAIL].get(sss.uuid)).toBe(plain);
		expect(head[DETAIL].has(detail.uuid)).toBe(false);

		applyRealismFeatures(root, { sss: false, skinDetail: true }, { backend: 'webgpu' });
		expect(head.material).toBe(detail);
		expect(head[DETAIL].get(detail.uuid)).toBe(plain);
	});

	it('swaps from the live slot when a feature earlier in the pass replaced the one it was handed', () => {
		const { head } = avatar();
		const stale = head.material;
		const replacement = skinMaterial();
		head.material = replacement;
		skinSssTslFeature.apply(stale, head);
		expect(head.material).toBeInstanceOf(MeshSSSNodeMaterial);
		expect(skinSssSource(head.material)).toBe(replacement);
	});

	it('restoreSkinMaterial ignores a material it did not build', () => {
		const { head } = avatar();
		expect(restoreSkinMaterial(head.material, head)).toBeNull();
	});

	it('realism off resolves sss false, so nothing is ever swapped', () => {
		const opts = resolveRealismOptions('off');
		const { root, head } = avatar();
		const before = head.material;
		applyRealismFeatures(root, opts, { backend: 'webgpu' });
		expect(head.material).toBe(before);
		expect(SKIN_SSS_TSL_ID).toBe('skin-sss-tsl');
	});
});
