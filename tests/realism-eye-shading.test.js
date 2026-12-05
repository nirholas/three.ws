import { describe, it, expect } from 'vitest';
import {
	Group,
	Mesh,
	SkinnedMesh,
	Bone,
	Skeleton,
	BufferGeometry,
	Float32BufferAttribute,
	MeshPhysicalMaterial,
	PerspectiveCamera,
	Vector3,
} from 'three';
import { applyRealismFeatures, listRealismFeatures } from '../src/shared/realism/features.js';
import { eyeShadingPatch, EYE_PATCH_ID, IRIS_DEPTH_RATIO } from '../src/shared/realism/eye-shading.js';
import { createEyeDriver } from '../src/shared/realism/eye-driver.js';
import { listMaterialPatches, addMaterialPatch } from '../src/shared/realism/material-hooks.js';

function uniforms() {
	return { iris: { value: new Vector3(0.5, 0.5, 0.2) }, blink: { value: 0 }, up: { value: new Vector3(0, 1, 0) } };
}

const compile = (m) => {
	const shader = {
		vertexShader: '',
		fragmentShader: 'uniform float x;\nvoid main() {\n#include <map_fragment>\n#include <aomap_fragment>\n}',
		uniforms: {},
	};
	m.onBeforeCompile(shader, {});
	return shader;
};

function eyeMesh(name, material, morphs) {
	const geo = new BufferGeometry();
	geo.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
	const mesh = new Mesh(geo, material);
	mesh.name = name;
	if (morphs) {
		mesh.morphTargetDictionary = morphs;
		mesh.morphTargetInfluences = new Array(Object.keys(morphs).length).fill(0);
	}
	return mesh;
}

describe('eye shading patch', () => {
	it('injects iris parallax, limbal ring and lid occlusion into the map and ao chunks', () => {
		const m = new MeshPhysicalMaterial();
		addMaterialPatch(m, eyeShadingPatch({ iris: true, veins: true, wet: true, uniforms: uniforms() }));
		const { fragmentShader, uniforms: u } = compile(m);
		expect(fragmentShader).toContain('#define EYE_IRIS');
		expect(fragmentShader).toContain('#define EYE_VEINS');
		expect(fragmentShader).toContain('#define EYE_WET');
		expect(fragmentShader).toContain('refract(-eyeV, eyeN');
		expect(fragmentShader).toContain(IRIS_DEPTH_RATIO.toFixed(5));
		expect(fragmentShader).toContain('upperOcc');
		expect(fragmentShader).toContain('#include <map_fragment>');
		expect(fragmentShader).toContain('#include <aomap_fragment>');
		expect(Object.keys(u).sort()).toEqual(['uEyeBlink', 'uEyeIris', 'uEyeUp']);
	});

	it('gives every flag combination its own program cache key', () => {
		const keys = new Set();
		for (const iris of [true, false]) {
			for (const veins of [true, false]) {
				for (const wet of [true, false]) {
					keys.add(eyeShadingPatch({ iris, veins, wet, uniforms: uniforms() }).key);
				}
			}
		}
		expect(keys.size).toBe(8);
	});

	it('leaves out the iris code when no iris was found (lid occlusion only)', () => {
		const m = new MeshPhysicalMaterial();
		addMaterialPatch(m, eyeShadingPatch({ iris: false, veins: false, wet: false, uniforms: uniforms() }));
		const { fragmentShader } = compile(m);
		expect(fragmentShader).not.toContain('#define EYE_IRIS');
		expect(fragmentShader).toContain('eyeOcc');
	});
});

describe('eye shading feature', () => {
	it('is registered for eye materials under the eyes key on both backends', () => {
		const f = listRealismFeatures().find((x) => x.id === EYE_PATCH_ID);
		expect(f).toBeTruthy();
		expect(f.key).toBe('eyes');
		expect(f.classes).toEqual(['eye']);
		expect(f.backends).toEqual(['webgl', 'webgpu']);
	});

	it('patches only eye materials, gives each eye its own material, and removes on switch off', () => {
		const shared = new MeshPhysicalMaterial({ name: 'Custom_Eye_Material' });
		const left = eyeMesh('EyeLeft', shared);
		const right = eyeMesh('EyeRight', shared);
		const skin = eyeMesh('Wolf3D_Head', new MeshPhysicalMaterial({ name: 'Wolf3D_Skin' }));
		const root = new Group().add(left, right, skin);

		expect(applyRealismFeatures(root, { eyes: true }, { backend: 'webgl' })).toBe(2);
		expect(left.material).not.toBe(right.material);
		expect(listMaterialPatches(left.material)).toEqual([EYE_PATCH_ID]);
		expect(listMaterialPatches(right.material)).toEqual([EYE_PATCH_ID]);
		expect(listMaterialPatches(skin.material)).toEqual([]);

		// A second sync keeps one material per eye (no further cloning).
		const l = left.material;
		const r = right.material;
		applyRealismFeatures(root, { eyes: true }, { backend: 'webgl' });
		expect(left.material).toBe(l);
		expect(right.material).toBe(r);

		applyRealismFeatures(root, { eyes: false }, { backend: 'webgl' });
		expect(listMaterialPatches(left.material)).toEqual([]);
		expect(listMaterialPatches(right.material)).toEqual([]);
	});

	it('an avatar with no eye mesh is left untouched', () => {
		const skin = eyeMesh('Wolf3D_Head', new MeshPhysicalMaterial({ name: 'Wolf3D_Skin' }));
		const root = new Group().add(skin);
		expect(applyRealismFeatures(root, { eyes: true }, { backend: 'webgl' })).toBe(0);
		expect(listMaterialPatches(skin.material)).toEqual([]);
	});

	it('draws the wet line only when the rig has a blink morph', () => {
		const noLid = new Group().add(eyeMesh('EyeLeft', new MeshPhysicalMaterial({ name: 'Plain_Eye' })));
		applyRealismFeatures(noLid, { eyes: true }, { backend: 'webgl' });
		expect(compile(noLid.children[0].material).fragmentShader).not.toContain('#define EYE_WET');

		const withLid = new Group().add(
			eyeMesh('EyeLeft', new MeshPhysicalMaterial({ name: 'Plain_Eye' }), { eyeBlinkLeft: 0 }),
		);
		applyRealismFeatures(withLid, { eyes: true }, { backend: 'webgl' });
		expect(compile(withLid.children[0].material).fragmentShader).toContain('#define EYE_WET');
	});
});

describe('eye driver', () => {
	function rig() {
		const root = new Group();
		const head = new Bone();
		head.name = 'mixamorig:Head';
		root.add(head);
		const left = eyeMesh('EyeLeft', new MeshPhysicalMaterial(), { eyeBlinkLeft: 0, eyeBlinkRight: 1 });
		const face = eyeMesh('Head', new MeshPhysicalMaterial(), { eyeBlinkLeft: 0, eyeBlinkRight: 1 });
		root.add(left, face);
		root.updateMatrixWorld(true);
		return { root, head, left, face };
	}
	const camera = () => {
		const c = new PerspectiveCamera();
		c.updateMatrixWorld(true);
		return c;
	};

	it('follows the blink weight of the matching side and chains the previous hook', () => {
		const { left, face } = rig();
		let chained = 0;
		left.onBeforeRender = () => chained++;
		const u = uniforms();
		const driver = createEyeDriver(left, u);
		expect(driver.hasLid).toBe(true);

		face.morphTargetInfluences[0] = 0.7; // eyeBlinkLeft
		left.onBeforeRender(null, null, camera());
		expect(u.blink.value).toBeCloseTo(0.7);
		expect(chained).toBe(1);

		face.morphTargetInfluences[0] = 0;
		face.morphTargetInfluences[1] = 1; // the right-eye blink must not close the left eye
		left.onBeforeRender(null, null, camera());
		expect(u.blink.value).toBe(0);

		driver.dispose();
		expect(left.onBeforeRender).not.toBe(undefined);
		left.onBeforeRender(null, null, camera());
		expect(chained).toBe(3);
	});

	it('reports the head up direction in view space and tracks head tilt', () => {
		const { root, head, left } = rig();
		const u = uniforms();
		createEyeDriver(left, u);
		const cam = camera();
		left.onBeforeRender(null, null, cam);
		expect(u.up.value.y).toBeCloseTo(1);

		head.rotation.z = Math.PI / 6; // 30 degree head tilt
		root.updateMatrixWorld(true);
		left.onBeforeRender(null, null, cam);
		expect(u.up.value.x).toBeCloseTo(-Math.sin(Math.PI / 6), 3);
		expect(u.up.value.y).toBeCloseTo(Math.cos(Math.PI / 6), 3);
	});

	it('has no lid region on a rig without blink morphs', () => {
		const eye = eyeMesh('Eyes', new MeshPhysicalMaterial());
		const root = new Group().add(eye);
		expect(createEyeDriver(eye, uniforms()).hasLid).toBe(false);
		root.updateMatrixWorld(true);
	});
});
