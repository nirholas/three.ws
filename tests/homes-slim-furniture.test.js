// The builder CLI slims every furniture model before a home references it (scripts/homes.mjs
// slim and furnish). These run the real gltf-transform, meshoptimizer and sharp passes on GLBs
// built here: a dense mesh with a 2048 px PNG must come out inside the triangle budget with a
// WebP texture no larger than 1024 px, and a model already inside every budget is left as is.
import { describe, expect, it } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
import { measure, slimGlb } from '../scripts/lib/slim-furniture.mjs';

/** A wavy n x n grid (2 n^2 triangles) with UVs and a base-colour texture of the given side. */
async function model(n, side) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const pos = [], uv = [], idx = [];
	for (let y = 0; y <= n; y++) {
		for (let x = 0; x <= n; x++) {
			pos.push(x / n, Math.sin(x * 0.7) * Math.cos(y * 0.5) * 0.05, y / n);
			uv.push(x / n, y / n);
		}
	}
	for (let y = 0; y < n; y++) {
		for (let x = 0; x < n; x++) {
			const a = y * (n + 1) + x, b = a + 1, c = a + n + 1, d = c + 1;
			idx.push(a, c, b, b, c, d);
		}
	}
	const prim = doc.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buffer))
		.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uv)).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(idx)).setBuffer(buffer));
	const png = await sharp({ create: { width: side, height: side, channels: 3, background: { r: 180, g: 120, b: 60 } } })
		.composite([{ input: Buffer.from(`<svg width="${side}" height="${side}"><circle cx="${side / 2}" cy="${side / 2}" r="${side / 3}" fill="#335"/></svg>`) }])
		.png()
		.toBuffer();
	const tex = doc.createTexture('base').setImage(new Uint8Array(png)).setMimeType('image/png');
	prim.setMaterial(doc.createMaterial('wood').setBaseColorTexture(tex));
	doc.createScene().addChild(doc.createNode('piece').setMesh(doc.createMesh('piece').addPrimitive(prim)));
	return new NodeIO().writeBinary(doc);
}

describe('slimGlb', () => {
	it('brings a dense, heavily textured model inside the triangle and texture budgets', async () => {
		const input = await model(180, 2048); // 64,800 triangles
		const { glb, before, after, changed } = await slimGlb(input, { maxTris: 25000, maxTexture: 1024 });
		expect(changed).toBe(true);
		expect(before.tris).toBe(64800);
		expect(before.texture).toBe(2048);
		expect(after.tris).toBeLessThanOrEqual(25000);
		expect(after.tris).toBeGreaterThan(5000);
		expect(after.texture).toBeLessThanOrEqual(1024);
		// The written GLB reads back and carries the re-encoded texture.
		const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).readBinary(glb);
		expect(measure(doc, glb.byteLength)).toEqual(after);
		expect(doc.getRoot().listTextures().map((t) => t.getMimeType())).toEqual(['image/webp']);
	});

	it('leaves a model that is already inside every budget untouched', async () => {
		const input = await model(20, 512);
		const res = await slimGlb(input);
		expect(res.changed).toBe(false);
		expect(res.glb).toBe(input);
		expect(res.after.tris).toBe(800);
	});
});
