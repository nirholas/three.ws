// Viewer.clear() hands the outgoing model to disposeContent (src/viewer/internal.js).
// Each swap of a skinned avatar used to leave one bone texture per skinned mesh on
// the GPU (renderer.info.memory.textures grew by 10 per swap of the default
// avatar), because skeletons were never disposed. These tests pin every resource
// a loaded model owns to being freed, and the shared environment map to surviving.

import { describe, it, expect } from 'vitest';
import {
	Bone,
	BoxGeometry,
	Float32BufferAttribute,
	Group,
	Mesh,
	MeshStandardMaterial,
	Skeleton,
	SkinnedMesh,
	Texture,
	Uint16BufferAttribute,
} from 'three';
import { disposeContent } from '../src/viewer/internal.js';

function watchDispose(target) {
	const seen = { count: 0 };
	target.addEventListener('dispose', () => seen.count++);
	return seen;
}

function skinnedMesh(skeleton, material) {
	const geometry = new BoxGeometry(1, 1, 1);
	const n = geometry.attributes.position.count;
	geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Array(n * 4).fill(0), 4));
	geometry.setAttribute('skinWeight', new Float32BufferAttribute(new Array(n * 4).fill(0).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
	const mesh = new SkinnedMesh(geometry, material);
	mesh.add(skeleton.bones[0]);
	mesh.bind(skeleton);
	return mesh;
}

function avatar() {
	const root = new Group();
	const bodySkeleton = new Skeleton([new Bone()]);
	const headSkeleton = new Skeleton([new Bone()]);
	bodySkeleton.computeBoneTexture();
	headSkeleton.computeBoneTexture();
	const skinMap = new Texture();
	const envMap = new Texture();
	const skin = new MeshStandardMaterial({ map: skinMap, envMap });
	const body = skinnedMesh(bodySkeleton, skin);
	// Outfit meshes share the body skeleton, as Wolf3D and VRM avatars do.
	const top = skinnedMesh(bodySkeleton, new MeshStandardMaterial());
	const head = skinnedMesh(headSkeleton, skin);
	const prop = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
	root.add(body, top, head, prop);
	return { root, body, top, head, prop, skinMap, envMap, bodySkeleton, headSkeleton };
}

describe('disposeContent', () => {
	it('disposes the bone texture of every skeleton in the model', () => {
		const a = avatar();
		const bodyBones = watchDispose(a.bodySkeleton.boneTexture);
		const headBones = watchDispose(a.headSkeleton.boneTexture);

		disposeContent(a.root);

		expect(bodyBones.count).toBe(1);
		expect(headBones.count).toBe(1);
	});

	it('disposes a skeleton shared by several meshes once', () => {
		const a = avatar();
		let disposals = 0;
		const original = a.bodySkeleton.dispose.bind(a.bodySkeleton);
		a.bodySkeleton.dispose = () => {
			disposals++;
			original();
		};

		disposeContent(a.root);

		expect(disposals).toBe(1);
	});

	it('disposes geometries and material textures but keeps the shared environment map', () => {
		const a = avatar();
		const geometries = [a.body, a.top, a.head, a.prop].map((m) => watchDispose(m.geometry));
		const skinMap = watchDispose(a.skinMap);
		const envMap = watchDispose(a.envMap);

		disposeContent(a.root);

		for (const g of geometries) expect(g.count).toBe(1);
		expect(skinMap.count).toBe(1);
		expect(envMap.count).toBe(0);
	});

	it('handles a model with no skinned meshes and a skinned mesh with no bone texture yet', () => {
		const root = new Group();
		root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
		const unrendered = new Skeleton([new Bone()]);
		root.add(skinnedMesh(unrendered, new MeshStandardMaterial()));

		expect(() => disposeContent(root)).not.toThrow();
	});
});
