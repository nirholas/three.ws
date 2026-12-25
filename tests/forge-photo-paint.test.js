// Photo painting (src/photo-paint, api/_lib/glb-photo-paint.js): find the camera a
// picture was taken from, bake it onto a bare shape, and leave every model that
// already has colour, or does not match its picture, exactly as it was.

import { Buffer } from 'node:buffer';
import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { fitPose, meshFrame, viewMatrix } from '../src/photo-paint/pose.js';
import { bakePhoto, projectVertices, depthMap, spreadColors, unwrap } from '../src/photo-paint/bake.js';
import { paintGlb, paintGlbInWorker } from '../api/_lib/glb-photo-paint.js';

const RED = [200, 40, 30];
const BLUE = [30, 60, 200];

/** An axis-aligned box as a grid of welded quads. */
function box([x0, y0, z0], [x1, y1, z1], n = 8) {
	const lo = [x0, y0, z0];
	const hi = [x1, y1, z1];
	const positions = [];
	const indices = [];
	const seen = new Map();
	const vertex = (p) => {
		const key = p.map((v) => v.toFixed(5)).join();
		if (!seen.has(key)) {
			seen.set(key, positions.length / 3);
			positions.push(...p);
		}
		return seen.get(key);
	};
	for (let d = 0; d < 3; d++) {
		const u = (d + 1) % 3;
		const v = (d + 2) % 3;
		for (const side of [0, 1]) {
			const at = (i, j) => {
				const p = [0, 0, 0];
				p[d] = side ? hi[d] : lo[d];
				p[u] = lo[u] + ((hi[u] - lo[u]) * i) / n;
				p[v] = lo[v] + ((hi[v] - lo[v]) * j) / n;
				return vertex(p);
			};
			for (let i = 0; i < n; i++)
				for (let j = 0; j < n; j++) {
					const q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
					if (side) indices.push(q[0], q[1], q[2], q[0], q[2], q[3]);
					else indices.push(q[0], q[2], q[1], q[0], q[3], q[2]);
				}
		}
	}
	return { positions, indices };
}

function join(...parts) {
	const positions = [];
	const indices = [];
	for (const p of parts) {
		const base = positions.length / 3;
		positions.push(...p.positions);
		indices.push(...p.indices.map((i) => i + base));
	}
	return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

// A boot: tall leg, long toe, a peg on one side. No two directions share an outline.
const boot = () =>
	join(box([-0.3, 0, -0.4], [0.3, 1.4, 0.2]), box([-0.3, 0, 0.2], [0.3, 0.4, 1]), box([0.3, 0.9, -0.2], [0.7, 1.1, 0]));

/** Photograph a mesh with a known camera: lit faces, red above y = 0.7 and blue below. */
function photograph(mesh, pose, size = 320) {
	const frame = meshFrame(mesh.positions);
	const fit = { frame, pose, project: { scale: size * 0.42, cx: size / 2, cy: size / 2 } };
	const screen = projectVertices(mesh.positions, fit);
	const { depth } = depthMap(screen, mesh.indices, size, size, size);
	const m = viewMatrix(pose);
	const data = new Uint8Array(size * size * 4);
	const mask = new Uint8Array(size * size);
	const gray = new Uint8Array(size * size);
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			const i = y * size + x;
			if (depth[i] === -Infinity) continue;
			const vz = depth[i];
			const s = pose.persp ? 1 / (1 - vz * pose.persp) : 1;
			const vx = (x + 0.5 - size / 2) / (fit.project.scale * s);
			const vy = -(y + 0.5 - size / 2) / (fit.project.scale * s);
			const world = m[1] * vx + m[4] * vy + m[7] * vz;
			const dx = x + 1 < size && depth[i + 1] > -Infinity ? depth[i + 1] - vz : 0;
			const light = Math.abs(dx) < 0.05 ? 1 - Math.min(0.4, Math.max(-0.1, dx * 40)) : 1;
			const paint = world * frame.radius + frame.center[1] > 0.7 ? RED : BLUE;
			for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.min(255, paint[c] * light);
			data[i * 4 + 3] = 255;
			mask[i] = 255;
			gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
		}
	return { data, mask, gray, width: size, height: size, fit };
}

const png = (p) => sharp(Buffer.from(p.data), { raw: { width: p.width, height: p.height, channels: 4 } }).png().toBuffer();

async function glbOf(mesh, decorate = () => {}) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const prim = doc
		.createPrimitive()
		.setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(mesh.positions).setBuffer(buffer))
		.setIndices(doc.createAccessor().setType('SCALAR').setArray(mesh.indices).setBuffer(buffer));
	doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh('boot').addPrimitive(prim)));
	await decorate(doc, prim, buffer);
	return Buffer.from(await new NodeIO().writeBinary(doc));
}

/** Mean texture colour over the vertices a test picks out. */
function paintedColor(out, pick) {
	const { data, width } = out.texture;
	const sum = [0, 0, 0];
	let n = 0;
	for (let v = 0; v < out.positions.length / 3; v++) {
		if (!pick(out.positions.subarray(v * 3, v * 3 + 3), out.normals.subarray(v * 3, v * 3 + 3))) continue;
		const x = Math.min(width - 1, Math.floor(out.uvs[v * 2] * width));
		const y = Math.min(width - 1, Math.floor(out.uvs[v * 2 + 1] * width));
		for (let c = 0; c < 3; c++) sum[c] += data[(y * width + x) * 4 + c];
		n++;
	}
	expect(n).toBeGreaterThan(0);
	return sum.map((v) => v / n);
}

describe('fitPose', () => {
	it.each([
		{ yaw: 35, pitch: 20 },
		{ yaw: -50, pitch: 5 },
		{ yaw: 140, pitch: 30 },
	])('recovers the camera at $yaw / $pitch', ({ yaw, pitch }) => {
		const mesh = boot();
		const fit = fitPose(mesh, photograph(mesh, { yaw, pitch, persp: 0.2 }));
		const off = Math.abs(((fit.pose.yaw - yaw + 540) % 360) - 180);
		expect(fit.iou).toBeGreaterThan(0.9);
		expect(off).toBeLessThan(10);
		expect(Math.abs(fit.pose.pitch - pitch)).toBeLessThan(10);
	});

	it('reads a shape that looks the same from both sides as seen from the front', () => {
		const slab = join(box([-0.6, 0, -0.1], [0.6, 1.6, 0.1]));
		const fit = fitPose(slab, photograph(slab, { yaw: 25, pitch: 15, persp: 0.1 }));
		expect(Math.cos((fit.pose.yaw * Math.PI) / 180)).toBeGreaterThan(0.5);
	});

	it('answers null for a picture with no subject', () => {
		const blank = { mask: new Uint8Array(64 * 64), gray: new Uint8Array(64 * 64), width: 64, height: 64 };
		expect(fitPose(boot(), blank)).toBeNull();
	});
});

describe('bakePhoto', () => {
	const mesh = boot();
	const photo = photograph(mesh, { yaw: 35, pitch: 20, persp: 0.2 });
	const out = bakePhoto(mesh, photo, photo.fit, { size: 512 });

	it('puts the picture on the side the camera saw', () => {
		const top = paintedColor(out, (p, n) => p[1] > 1 && p[1] < 1.3 && n[2] > 0.9);
		const toe = paintedColor(out, (p, n) => p[1] < 0.3 && p[1] > 0.1 && n[2] > 0.9 && p[2] > 0.9);
		expect(top[0]).toBeGreaterThan(top[2] + 60);
		expect(toe[2]).toBeGreaterThan(toe[0] + 60);
	});

	it('carries colour round to the side it did not see', () => {
		const back = paintedColor(out, (p, n) => p[1] > 1.1 && p[1] < 1.3 && n[2] < -0.9);
		expect(back[0]).toBeGreaterThan(back[2] + 30);
	});

	it('keeps every texture coordinate inside the atlas', () => {
		for (const v of out.uvs) expect(v >= 0 && v <= 1).toBe(true);
		expect(out.indices.length).toBe(mesh.indices.length);
	});
});

describe('unwrap', () => {
	it('gives stacked layers their own patch of atlas', () => {
		// A deck above a shelf, joined by a wall: both face up and are one connected skin.
		const p = [0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1, 0, 0.4, 0, 1, 0.4, 0, 1, 0.4, 1, 0, 0.4, 1];
		const idx = [0, 2, 1, 0, 3, 2, 4, 6, 5, 4, 7, 6, 3, 7, 2, 2, 7, 6];
		const { uvs, remap } = unwrap(new Float32Array(p), new Uint32Array(idx), 256);
		const uvOf = (v) => [...remap].flatMap((s, i) => (s === v ? [`${uvs[i * 2].toFixed(1)},${uvs[i * 2 + 1].toFixed(1)}`] : []));
		for (const [upper, lower] of [[0, 4], [1, 5], [2, 6], [3, 7]]) {
			expect(uvOf(upper).some((uv) => uvOf(lower).includes(uv))).toBe(false);
		}
	});
});

describe('spreadColors', () => {
	it('gives a piece nothing reached the average colour, never black', () => {
		const mesh = join(box([0, 0, 0], [1, 1, 1], 2), box([3, 0, 0], [4, 1, 1], 2));
		const n = mesh.positions.length / 3;
		const colors = new Float32Array(n * 3).fill(0);
		const weights = new Float32Array(n);
		for (let v = 0; v < 8; v++) {
			colors.set([120, 90, 60], v * 3);
			weights[v] = 1;
		}
		const out = spreadColors(mesh.positions, mesh.indices, colors, weights);
		expect([...out.slice(-3)].map(Math.round)).toEqual([120, 90, 60]);
	});
});

describe('paintGlb', () => {
	const mesh = boot();
	const photo = photograph(mesh, { yaw: 35, pitch: 20, persp: 0.2 });

	it('turns a bare shape into a textured one', async () => {
		const r = await paintGlb(await glbOf(mesh), await png(photo));
		expect(r).toMatchObject({ painted: true, reason: null });
		const doc = await new NodeIO().readBinary(new Uint8Array(r.buffer));
		const [material] = doc.getRoot().listMaterials();
		expect(material.getBaseColorTexture().getMimeType()).toBe('image/jpeg');
		expect(material.getMetallicFactor()).toBe(0);
		expect(doc.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('TEXCOORD_0')).not.toBeNull();
	});

	it('returns a model that already has a texture byte for byte', async () => {
		const pixel = await png(photo);
		const glb = await glbOf(mesh, (doc, prim) =>
			prim.setMaterial(doc.createMaterial().setBaseColorTexture(doc.createTexture().setImage(new Uint8Array(pixel)).setMimeType('image/png'))),
		);
		const r = await paintGlb(glb, pixel);
		expect(r).toMatchObject({ painted: false, reason: 'has_texture' });
		expect(r.buffer).toBe(glb);
	});

	it('leaves vertex colours alone', async () => {
		const glb = await glbOf(mesh, (doc, prim, buffer) =>
			prim.setAttribute('COLOR_0', doc.createAccessor().setType('VEC3').setArray(new Float32Array(mesh.positions.length)).setBuffer(buffer)),
		);
		expect(await paintGlb(glb, await png(photo))).toMatchObject({ painted: false, reason: 'has_color' });
	});

	it('refuses a picture of something else', async () => {
		const pole = join(box([-0.05, 0, -0.05], [0.05, 3, 0.05]), box([-1, 2.9, -0.05], [1, 3, 0.05]));
		const other = photograph(pole, { yaw: 0, pitch: 0, persp: 0 });
		const glb = await glbOf(mesh);
		const r = await paintGlb(glb, await png(other));
		expect(r).toMatchObject({ painted: false, reason: 'shape_mismatch' });
		expect(r.buffer).toBe(glb);
	});

	it('hands the bare shape back when the deadline passes', async () => {
		const glb = await glbOf(mesh);
		const r = await paintGlbInWorker(glb, await png(photo), { timeoutMs: 1 });
		expect(r).toMatchObject({ painted: false, reason: 'timeout' });
		expect(r.buffer).toBe(glb);
	});

	it('paints on a worker thread and reports a broken file as an error', async () => {
		const image = await png(photo);
		expect((await paintGlbInWorker(await glbOf(mesh), image)).painted).toBe(true);
		await expect(paintGlbInWorker(Buffer.from('not a model at all, sorry'), image)).rejects.toThrow();
	}, 60_000);
});
