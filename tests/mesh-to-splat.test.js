// Mesh → Splats in the Forge Studio lab: the .splat it writes must be a valid
// antimatter15 array (32 bytes a splat) whose points sit on the mesh surface,
// in the mesh's colour, with an identity rotation, and repeatable for a seed.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { meshToSplatBuffer } from '../src/forge-studio/lab/mesh-to-splat.js';

function redCube() {
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xff0000 }));
	const group = new THREE.Group();
	group.add(mesh);
	return group;
}

describe('meshToSplatBuffer', () => {
	it('writes count splats of 32 bytes, each on the surface of the mesh', async () => {
		const { buffer, count, textured } = await meshToSplatBuffer(redCube(), { count: 2000, seed: 3 });
		expect(count).toBe(2000);
		expect(textured).toBe(false);
		expect(buffer.byteLength).toBe(2000 * 32);
		const view = new DataView(buffer);
		const bytes = new Uint8Array(buffer);
		for (let i = 0; i < count; i++) {
			const o = i * 32;
			const p = [view.getFloat32(o, true), view.getFloat32(o + 4, true), view.getFloat32(o + 8, true)];
			for (const c of p) expect(Math.abs(c)).toBeLessThanOrEqual(0.5 + 1e-5);
			// On a cube's surface at least one coordinate is on a face.
			expect(Math.max(...p.map(Math.abs))).toBeCloseTo(0.5, 5);
			expect(view.getFloat32(o + 12, true)).toBeGreaterThan(0);
			expect([bytes[o + 24], bytes[o + 25], bytes[o + 26], bytes[o + 27]]).toEqual([255, 0, 0, 255]);
			expect([bytes[o + 28], bytes[o + 29], bytes[o + 30], bytes[o + 31]]).toEqual([255, 128, 128, 128]);
		}
	});

	it('covers every face, so the result reads as the whole object', async () => {
		const { buffer, count } = await meshToSplatBuffer(redCube(), { count: 3000, seed: 9 });
		const view = new DataView(buffer);
		const faces = new Set();
		for (let i = 0; i < count; i++) {
			for (let axis = 0; axis < 3; axis++) {
				const v = view.getFloat32(i * 32 + axis * 4, true);
				if (Math.abs(Math.abs(v) - 0.5) < 1e-5) faces.add(`${axis}${Math.sign(v)}`);
			}
		}
		expect(faces.size).toBe(6);
	});

	it('gives the same cloud for the same seed and a different one for another seed', async () => {
		const a = new Uint8Array((await meshToSplatBuffer(redCube(), { count: 600, seed: 5 })).buffer);
		const b = new Uint8Array((await meshToSplatBuffer(redCube(), { count: 600, seed: 5 })).buffer);
		const c = new Uint8Array((await meshToSplatBuffer(redCube(), { count: 600, seed: 6 })).buffer);
		expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
		expect(Buffer.from(a).equals(Buffer.from(c))).toBe(false);
	});

	it('refuses an object with no mesh in it', async () => {
		await expect(meshToSplatBuffer(new THREE.Group())).rejects.toThrow('No mesh geometry to convert.');
	});
});
