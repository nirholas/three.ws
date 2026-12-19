// Box on a rendered view -> Magic Brush UV mask (api/_lib/critique-region-mask.js).
// A real glTF document: one unit quad in the XY plane facing +Z, UVs following
// glTF's convention (v 0 at the top), so the expected mask is known exactly.

import { describe, it, expect } from 'vitest';
import { Document } from '@gltf-transform/core';
import sharp from 'sharp';
import { worldTriangles, visibleTrianglesInBox, viewProjector, uvMask, regionMaskFromView, RegionMaskError } from '../api/_lib/critique-region-mask.js';

function quadDoc({ doubleSided = false, withUv = true } = {}) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const pos = doc.createAccessor().setType('VEC3').setBuffer(buffer).setArray(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]));
	const idx = doc.createAccessor().setType('SCALAR').setBuffer(buffer).setArray(new Uint32Array([0, 1, 2, 0, 2, 3]));
	const material = doc.createMaterial('cloth').setDoubleSided(doubleSided);
	const prim = doc.createPrimitive().setAttribute('POSITION', pos).setIndices(idx).setMaterial(material);
	if (withUv) prim.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setBuffer(buffer).setArray(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0])));
	doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(prim)).setTranslation([-0.5, 0, 0]));
	return doc;
}

describe('critique region mask', () => {
	it('frames the model the way the turntable does: the front view sees the quad centred', () => {
		const prims = worldTriangles(quadDoc());
		const project = viewProjector(prims, 'front');
		const left = project(-0.5, 0.5, 0);
		const right = project(0.5, 0.5, 0);
		expect(left.sx).toBeLessThan(0.5);
		expect(right.sx).toBeGreaterThan(0.5);
		expect((left.sx + right.sx) / 2).toBeCloseTo(0.5, 5);
	});

	it('marks only the surface inside the box, in UV space', () => {
		const prims = worldTriangles(quadDoc());
		const tris = visibleTrianglesInBox(prims, 'front', [0, 0, 0.5, 1]);
		expect(tris.length).toBeGreaterThan(0);
		const mask = uvMask(prims, tris, 64);
		expect(mask.some((v) => v === 255)).toBe(true);
	});

	it('sees nothing from behind a single-sided surface, and the back of a double-sided one', async () => {
		await expect(regionMaskFromView(quadDoc(), { view: 'back', box: [0, 0, 1, 1] })).rejects.toBeInstanceOf(RegionMaskError);
		const out = await regionMaskFromView(quadDoc({ doubleSided: true }), { view: 'back', box: [0, 0, 1, 1], size: 64 });
		expect(out.triangles).toBe(2);
	});

	it('writes a one-channel PNG of the requested size', async () => {
		const out = await regionMaskFromView(quadDoc(), { view: 'front', box: [0, 0, 1, 1], size: 128 });
		const meta = await sharp(Buffer.from(out.maskB64, 'base64')).metadata();
		expect(meta).toMatchObject({ format: 'png', width: 128, height: 128, channels: 1 });
		expect(out.coverage).toBeGreaterThan(0.9);
	});

	it('refuses a model with no UV map', async () => {
		await expect(regionMaskFromView(quadDoc({ withUv: false }), { view: 'front', box: [0, 0, 1, 1] })).rejects.toMatchObject({ code: 'no_uvs' });
	});
});
