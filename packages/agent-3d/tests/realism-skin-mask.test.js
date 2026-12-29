import { describe, it, expect } from 'vitest';
import { Group, Mesh, BoxGeometry, MeshStandardMaterial } from 'three';
import {
	SKIN_MASK_LAYER,
	SKIN_NAME_RE,
	WOLF3D_SKIN_RE,
	EYE_NAME_RE,
	HAIR_NAME_RE,
	isSkinMaterial,
	isEyeMaterial,
	isHairMaterial,
	tagSkinMeshes,
	untagSkinMeshes,
	hasSkinMeshes,
} from '../src/shared/realism/skin-mask.js';
import * as base from '../src/shared/avatar-material-realism.js';

function mesh(name, materialName = '') {
	const m = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ name: materialName }));
	m.name = name;
	return m;
}

describe('skin-mask classification', () => {
	it('reuses the base module regexes instead of forking them', () => {
		expect(SKIN_NAME_RE).toBe(base.SKIN_NAME_RE);
		expect(WOLF3D_SKIN_RE).toBe(base.WOLF3D_SKIN_RE);
		expect(EYE_NAME_RE).toBe(base.EYE_NAME_RE);
		expect(HAIR_NAME_RE).toBe(base.HAIR_NAME_RE);
	});

	it('classifies by mesh name and material name like the base pass', () => {
		const skin = mesh('Wolf3D_Head');
		const eye = mesh('EyeLeft');
		const hair = mesh('Wolf3D_Hair');
		const prop = mesh('Sword');
		expect(isSkinMaterial(skin.material, skin)).toBe(true);
		expect(isEyeMaterial(eye.material, eye)).toBe(true);
		expect(isHairMaterial(hair.material, hair)).toBe(true);
		expect(isSkinMaterial(prop.material, prop)).toBe(false);
		const viaMaterial = mesh('Mesh_0', 'skin');
		expect(isSkinMaterial(viaMaterial.material, viaMaterial)).toBe(true);
	});
});

describe('skin mesh tagging', () => {
	it('puts skin meshes on the mask layer and leaves everything else alone', () => {
		const root = new Group();
		const head = mesh('Wolf3D_Head');
		const eye = mesh('EyeLeft');
		const hair = mesh('Wolf3D_Hair');
		root.add(head, eye, hair);
		const { meshes, materials } = tagSkinMeshes(root);
		expect(meshes).toEqual([head]);
		expect(materials).toEqual([head.material]);
		expect(head.layers.isEnabled(SKIN_MASK_LAYER)).toBe(true);
		expect(head.layers.isEnabled(0)).toBe(true);
		expect(eye.layers.isEnabled(SKIN_MASK_LAYER)).toBe(false);
		expect(hair.layers.isEnabled(SKIN_MASK_LAYER)).toBe(false);
		expect(head.material.userData.realism.class).toBe('skin');
		expect(hasSkinMeshes(root)).toBe(true);
	});

	it('tags skin slots of a multi-material mesh and is idempotent', () => {
		const root = new Group();
		const body = mesh('Mesh_1');
		body.material = [new MeshStandardMaterial({ name: 'skin' }), new MeshStandardMaterial({ name: 'cloth' })];
		root.add(body);
		tagSkinMeshes(root);
		const again = tagSkinMeshes(root);
		expect(again.materials).toHaveLength(1);
		expect(body.layers.isEnabled(SKIN_MASK_LAYER)).toBe(true);
	});

	it('untags cleanly', () => {
		const root = new Group();
		const head = mesh('Wolf3D_Head');
		root.add(head);
		tagSkinMeshes(root);
		untagSkinMeshes(root);
		expect(head.layers.isEnabled(SKIN_MASK_LAYER)).toBe(false);
		expect(head.layers.isEnabled(0)).toBe(true);
		expect(head.material.userData.realism).toBeUndefined();
		expect(hasSkinMeshes(root)).toBe(false);
	});

	it('finds nothing on a prop or an empty value', () => {
		const root = new Group();
		root.add(mesh('Crate'));
		expect(tagSkinMeshes(root).meshes).toEqual([]);
		expect(tagSkinMeshes(null).meshes).toEqual([]);
	});
});
