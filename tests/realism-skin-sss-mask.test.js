// The skin mask render in SkinSSSPass (src/shared/realism/skin-sss.js) ran
// renderer.render(scene, camera) on the whole scene every frame: three.js then
// recomputed every world matrix and walked every mesh (70 on the default
// avatar's stage) to draw the two skin meshes. On a Tesla T4 that was 0.6 ms of
// the pass's 0.64 ms per frame. These tests pin the mask render to the cached
// skin meshes, drawn from matrices the scene pass already computed.

import { describe, it, expect, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene } from 'three';
import { SkinSSSPass, collectMaskMeshes } from '../src/shared/realism/skin-sss.js';
import { SKIN_MASK_LAYER, tagSkinMeshes } from '../src/shared/realism/skin-mask.js';

function stage() {
	const scene = new Scene();
	const avatar = new Group();
	const head = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: 'skin' }));
	head.name = 'Wolf3D_Head';
	const body = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: 'skin' }));
	body.name = 'Wolf3D_Body';
	const shirt = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: 'outfit_top' }));
	avatar.add(head, body, shirt);
	const floor = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
	scene.add(avatar, floor);
	const { meshes } = tagSkinMeshes(avatar);
	return { scene, avatar, head, body, shirt, floor, meshes };
}

function recordingRenderer() {
	const calls = [];
	return {
		calls,
		shadowMap: { autoUpdate: true },
		autoClear: false,
		getRenderTarget: () => null,
		setRenderTarget: vi.fn(),
		getClearAlpha: () => 1,
		setClearAlpha: vi.fn(),
		render(scene, camera) {
			calls.push({
				scene,
				children: [...scene.children],
				autoMatrix: scene.matrixWorldAutoUpdate,
				override: scene.overrideMaterial,
				layers: camera.layers.mask,
				shadowAuto: this.shadowMap.autoUpdate,
			});
		},
	};
}

describe('collectMaskMeshes', () => {
	it('keeps skin meshes that are on the layer, visible, and attached to the scene', () => {
		const s = stage();
		expect(collectMaskMeshes(s.meshes, s.scene)).toEqual([s.head, s.body]);
	});

	it('drops a mesh that is hidden itself or through an ancestor', () => {
		const s = stage();
		s.head.visible = false;
		expect(collectMaskMeshes(s.meshes, s.scene)).toEqual([s.body]);
		s.head.visible = true;
		s.avatar.visible = false;
		expect(collectMaskMeshes(s.meshes, s.scene)).toEqual([]);
	});

	it('drops a mesh removed from the scene or taken off the skin layer', () => {
		const s = stage();
		s.avatar.remove(s.head);
		s.body.layers.disable(SKIN_MASK_LAYER);
		expect(collectMaskMeshes(s.meshes, s.scene)).toEqual([]);
	});
});

describe('SkinSSSPass mask render', () => {
	it('draws only the cached skin meshes, without re-walking or re-matrixing the scene', () => {
		const s = stage();
		const camera = new PerspectiveCamera();
		const pass = new SkinSSSPass(s.scene, camera);
		pass.setSkinMeshes(s.meshes);
		const renderer = recordingRenderer();
		const sceneChildren = [...s.scene.children];

		pass._renderMask(renderer);

		expect(renderer.calls).toHaveLength(1);
		const call = renderer.calls[0];
		expect(call.scene).not.toBe(s.scene);
		expect(call.children).toEqual([s.head, s.body]);
		expect(call.autoMatrix).toBe(false);
		expect(call.override).toBe(pass._maskMaterial);
		expect(call.layers).toBe(1 << SKIN_MASK_LAYER);
		expect(call.shadowAuto).toBe(false);
		// Nothing about the real scene, camera or renderer is left changed.
		expect(s.scene.children).toEqual(sceneChildren);
		expect(s.head.parent).toBe(s.avatar);
		expect(call.scene.children).toEqual([]);
		expect(camera.layers.mask).toBe(1);
		expect(renderer.shadowMap.autoUpdate).toBe(true);
		expect(renderer.autoClear).toBe(false);
		pass.dispose();
	});

	it('finds the skin meshes itself when the pipeline never handed it a list', () => {
		const s = stage();
		const pass = new SkinSSSPass(s.scene, new PerspectiveCamera());
		const renderer = recordingRenderer();
		pass._renderMask(renderer);
		expect(renderer.calls[0].children).toEqual([s.head, s.body]);
		pass.dispose();
	});
});
