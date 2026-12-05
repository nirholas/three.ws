// Real GLB fixtures for the multi-color print path (api/_lib/print/filaments.js):
// colored models built in memory with glTF-Transform, so the tests exercise the
// same loader (mesh-io.js) and the same material and texture decoding a
// generated creation goes through.

import { Document, NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';

/** sRGB 0-255 to the linear baseColorFactor glTF stores. */
function linear(c) {
	const s = c / 255;
	return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export const ROBOT_COLORS = Object.freeze({ navy: '1B2A6B', red: 'C0392B', white: 'F5F5F5' });

function factor(hex) {
	const n = parseInt(hex, 16);
	return [linear((n >> 16) & 255), linear((n >> 8) & 255), linear(n & 255), 1];
}

function box(doc, buffer, [x0, y0, z0], [x1, y1, z1], material) {
	const p = new Float32Array([
		x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
		x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
	]);
	const i = new Uint16Array([
		0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4,
		1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7,
	]);
	return doc
		.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(p).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(i).setBuffer(buffer))
		.setMaterial(material);
}

/**
 * A blocky robot, 0.12 m tall (glTF Y-up): navy body and head, a red trim band
 * and antenna, white eyes. Six closed boxes, 72 triangles. Surface shares:
 * navy 77.6%, red 20.0%, white 2.4%.
 */
export async function robotGlb() {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const navy = doc.createMaterial('navy').setBaseColorFactor(factor(ROBOT_COLORS.navy));
	const red = doc.createMaterial('red').setBaseColorFactor(factor(ROBOT_COLORS.red));
	const white = doc.createMaterial('white').setBaseColorFactor(factor(ROBOT_COLORS.white));
	const mesh = doc
		.createMesh('robot')
		.addPrimitive(box(doc, buffer, [-0.03, 0, -0.02], [0.03, 0.06, 0.02], navy))
		.addPrimitive(box(doc, buffer, [-0.031, 0.06, -0.021], [0.031, 0.065, 0.021], red))
		.addPrimitive(box(doc, buffer, [-0.025, 0.065, -0.018], [0.025, 0.1, 0.018], navy))
		.addPrimitive(box(doc, buffer, [-0.018, 0.08, 0.018], [-0.006, 0.09, 0.022], white))
		.addPrimitive(box(doc, buffer, [0.006, 0.08, 0.018], [0.018, 0.09, 0.022], white))
		.addPrimitive(box(doc, buffer, [-0.003, 0.1, -0.003], [0.003, 0.12, 0.003], red));
	doc.createScene('s').addChild(doc.createNode('n').setMesh(mesh));
	return new NodeIO().writeBinary(doc);
}

/**
 * A flat N x N quad grid, 0.1 m square in the XY plane, UV-mapped onto a PNG
 * whose left half is `left` and right half is `right`. The split has to come
 * from the texture: the material itself is plain white.
 */
export async function texturedGridGlb({ n = 8, left = ROBOT_COLORS.navy, right = ROBOT_COLORS.red } = {}) {
	const size = 64;
	const pixels = Buffer.alloc(size * size * 3);
	const l = parseInt(left, 16);
	const r = parseInt(right, 16);
	for (let y = 0; y < size; y += 1) {
		for (let x = 0; x < size; x += 1) {
			const c = x < size / 2 ? l : r;
			const o = (y * size + x) * 3;
			pixels[o] = (c >> 16) & 255;
			pixels[o + 1] = (c >> 8) & 255;
			pixels[o + 2] = c & 255;
		}
	}
	const png = await sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();

	const positions = [];
	const uvs = [];
	const indices = [];
	for (let y = 0; y <= n; y += 1) {
		for (let x = 0; x <= n; x += 1) {
			positions.push((x / n) * 0.1, (y / n) * 0.1, 0);
			uvs.push(x / n, 1 - y / n);
		}
	}
	for (let y = 0; y < n; y += 1) {
		for (let x = 0; x < n; x += 1) {
			const a = y * (n + 1) + x;
			indices.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
		}
	}

	const doc = new Document();
	const buffer = doc.createBuffer();
	const texture = doc.createTexture('two-tone').setImage(new Uint8Array(png)).setMimeType('image/png');
	const material = doc.createMaterial('textured').setBaseColorFactor([1, 1, 1, 1]).setBaseColorTexture(texture);
	const prim = doc
		.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(new Float32Array(positions)).setBuffer(buffer))
		.setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(new Float32Array(uvs)).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(indices)).setBuffer(buffer))
		.setMaterial(material);
	doc.createScene('s').addChild(doc.createNode('n').setMesh(doc.createMesh('grid').addPrimitive(prim)));
	return new NodeIO().writeBinary(doc);
}
