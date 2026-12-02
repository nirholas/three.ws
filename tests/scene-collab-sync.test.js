// Scene Studio co-editing: the per-object JSON that goes into the shared
// document must be the object itself (type, geometry and material references),
// so a remote peer rebuilds a Mesh and not an empty Object3D.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { nodeJSON } from '../src/scene-studio/collab/scene-sync.js';

describe('nodeJSON', () => {
	it('is the object JSON with geometry and material as uuid references', () => {
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 3), new THREE.MeshStandardMaterial({ color: 0x336699 }));
		mesh.name = 'Crate';
		const json = nodeJSON(mesh);
		expect(json.type).toBe('Mesh');
		expect(json.name).toBe('Crate');
		expect(json.geometry).toBe(mesh.geometry.uuid);
		expect(json.material).toBe(mesh.material.uuid);
		expect(json.matrix).toBeUndefined();
		expect(json.children).toBeUndefined();
	});

	it('leaves the live object untouched', () => {
		const group = new THREE.Group();
		group.add(new THREE.Object3D());
		nodeJSON(group);
		expect(group.children).toHaveLength(1);
	});
});
