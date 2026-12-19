// The geometry half of "Edit a part" (api/_lib/glb-region-replace.js): cut a
// face set out of a model, fit a newly generated part into the oriented box the
// cut left, and join it as its own node. Every mesh here is built in code, so
// each assertion is about exact numbers rather than a fixture's history.

import { describe, it, expect } from 'vitest';
import { Document, NodeIO } from '@gltf-transform/core';
import { validateBytes } from 'gltf-validator';
import {
	RegionEditError,
	normalizeSelection,
	selectionFromPartName,
	selectionFromBox,
	selectionFaceCount,
	orientedBox,
	fitTransform,
	applyMat4,
	regionViews,
	readGlb,
	writeGlb,
	removeFaces,
	replaceRegion,
	regionGlb,
} from '../api/_lib/glb-region-replace.js';

// A W x H grid of quads in the XZ plane at height y, as one indexed primitive.
function gridPrimitive(doc, buffer, { w = 4, h = 4, y = 0, name = 'grid' } = {}) {
	const pos = [];
	const nrm = [];
	for (let j = 0; j <= h; j++) {
		for (let i = 0; i <= w; i++) {
			pos.push(i, y, j);
			nrm.push(0, 1, 0);
		}
	}
	const idx = [];
	for (let j = 0; j < h; j++) {
		for (let i = 0; i < w; i++) {
			const a = j * (w + 1) + i;
			const b = a + 1;
			const c = a + (w + 1);
			const d = c + 1;
			idx.push(a, c, b, b, c, d);
		}
	}
	const position = doc.createAccessor(`${name}_pos`).setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buffer);
	const normal = doc.createAccessor(`${name}_nrm`).setType('VEC3').setArray(new Float32Array(nrm)).setBuffer(buffer);
	const indices = doc.createAccessor(`${name}_idx`).setType('SCALAR').setArray(new Uint16Array(idx)).setBuffer(buffer);
	return doc.createPrimitive().setAttribute('POSITION', position).setAttribute('NORMAL', normal).setIndices(indices);
}

// A closed box with the given center and half extents, rotated about +Y by yaw
// radians, as one non-indexed-free indexed primitive (8 corners, 12 triangles).
function boxPrimitive(doc, buffer, { center = [0, 0, 0], half = [0.5, 0.5, 0.5], yaw = 0 } = {}) {
	const c = Math.cos(yaw);
	const s = Math.sin(yaw);
	const pos = [];
	for (const sx of [-1, 1]) {
		for (const sy of [-1, 1]) {
			for (const sz of [-1, 1]) {
				const x = sx * half[0];
				const z = sz * half[2];
				pos.push(center[0] + c * x + s * z, center[1] + sy * half[1], center[2] - s * x + c * z);
			}
		}
	}
	const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
	const position = doc.createAccessor().setType('VEC3').setArray(new Float32Array(pos)).setBuffer(buffer);
	const indices = doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(idx)).setBuffer(buffer);
	return doc.createPrimitive().setAttribute('POSITION', position).setIndices(indices);
}

function sceneWith(build) {
	const doc = new Document();
	const buffer = doc.createBuffer();
	const scene = doc.createScene('scene');
	doc.getRoot().setDefaultScene(scene);
	build(doc, buffer, scene);
	return doc;
}

async function bytesOf(doc) {
	return new Uint8Array(await new NodeIO().writeBinary(doc));
}

async function validatorErrors(bytes) {
	const report = await validateBytes(bytes);
	return report.issues.messages.filter((m) => m.severity === 0);
}

// The model the edits run against: a floor grid (node 0) and a post box on top
// (node 1, translated so its world transform matters).
function floorAndPost() {
	return sceneWith((doc, buffer, scene) => {
		const floor = doc.createNode('floor').setMesh(doc.createMesh('floor').addPrimitive(gridPrimitive(doc, buffer)));
		const post = doc
			.createNode('post')
			.setTranslation([2, 1, 2])
			.setMesh(doc.createMesh('post').addPrimitive(boxPrimitive(doc, buffer, { half: [0.25, 1, 0.25] })));
		scene.addChild(floor).addChild(post);
	});
}

function cornersOf({ center, axes, half }) {
	const out = [];
	for (const a of [-1, 1]) {
		for (const b of [-1, 1]) {
			for (const c of [-1, 1]) {
				out.push([0, 1, 2].map((k) => center[k] + a * half[0] * axes[0][k] + b * half[1] * axes[1][k] + c * half[2] * axes[2][k]));
			}
		}
	}
	return out;
}

function expectSameCorners(got, want, tol = 1e-4) {
	for (const w of want) {
		const hit = got.some((g) => g.every((v, k) => Math.abs(v - w[k]) < tol));
		expect(hit, `corner ${w.map((v) => v.toFixed(3)).join(',')} not reached`).toBe(true);
	}
}

describe('selection', () => {
	it('normalizes node/primitive face ranges and counts each face once', () => {
		const sel = normalizeSelection([
			{ node: 0, primitive: 0, faces: [[0, 3], 7, [2, 4]] },
			{ node: 1, primitive: 0, faces: [5] },
		]);
		expect(selectionFaceCount(sel)).toBe(7);
		expect([...sel.get('0:0')].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 7]);
	});

	it('refuses an empty or malformed selection with a reason', () => {
		expect(() => normalizeSelection([])).toThrow(RegionEditError);
		expect(() => normalizeSelection([{ node: -1, primitive: 0, faces: [1] }])).toThrow(/node/);
		expect(() => normalizeSelection([{ node: 0, primitive: 0, faces: [[5, 2]] }])).toThrow(/range/);
	});

	it('picks a named part (the segmenter writes parts as named nodes)', async () => {
		const doc = await readGlb(await bytesOf(floorAndPost()));
		const sel = selectionFromPartName(doc, 'post');
		expect(selectionFaceCount(sel)).toBe(12);
		expect(() => selectionFromPartName(doc, 'wheel')).toThrow(/wheel/);
	});

	it('picks the faces whose centre lies in a world-space box', async () => {
		const doc = await readGlb(await bytesOf(floorAndPost()));
		// Only the post (world y from 0 to 2) reaches above y = 0.5.
		const sel = selectionFromBox(doc, { min: [-10, 0.5, -10], max: [10, 10, 10] });
		expect([...sel.keys()]).toEqual(['1:0']);
		expect(() => selectionFromBox(doc, { min: [50, 50, 50], max: [60, 60, 60] })).toThrow(RegionEditError);
	});
});

describe('removeFaces', () => {
	it('cuts exactly the selected triangles and leaves every vertex byte-identical', async () => {
		const sourceBytes = await bytesOf(floorAndPost());
		const before = await readGlb(sourceBytes);
		const after = await readGlb(sourceBytes);
		const cut = removeFaces(after, normalizeSelection([{ node: 0, primitive: 0, faces: [[0, 5]] }]));
		expect(cut).toBe(6);

		const written = await readGlb(await writeGlb(after));
		const nodesBefore = before.getRoot().listNodes();
		const nodesAfter = written.getRoot().listNodes();
		for (let n = 0; n < nodesBefore.length; n++) {
			const pa = nodesBefore[n].getMesh().listPrimitives()[0];
			const pb = nodesAfter[n].getMesh().listPrimitives()[0];
			for (const sem of pa.listSemantics()) {
				const a = pa.getAttribute(sem).getArray();
				const b = pb.getAttribute(sem).getArray();
				expect(Buffer.from(b.buffer, b.byteOffset, b.byteLength).equals(Buffer.from(a.buffer, a.byteOffset, a.byteLength))).toBe(true);
			}
		}
		const floorBefore = nodesBefore[0].getMesh().listPrimitives()[0].getIndices().getArray();
		const floorAfter = nodesAfter[0].getMesh().listPrimitives()[0].getIndices().getArray();
		expect(floorAfter.length).toBe(floorBefore.length - 18);
		expect([...floorAfter]).toEqual([...floorBefore.slice(18)]);
		// The post was not selected, so its index buffer is the same too.
		expect([...nodesAfter[1].getMesh().listPrimitives()[0].getIndices().getArray()]).toEqual([
			...nodesBefore[1].getMesh().listPrimitives()[0].getIndices().getArray(),
		]);
	});

	it('drops a primitive the selection empties instead of writing a zero-length accessor', async () => {
		const doc = await readGlb(await bytesOf(floorAndPost()));
		removeFaces(doc, selectionFromPartName(doc, 'post'));
		const bytes = await writeGlb(doc);
		expect(await validatorErrors(bytes)).toEqual([]);
		const back = await readGlb(bytes);
		expect(back.getRoot().listNodes().find((n) => n.getName() === 'post').getMesh()).toBeNull();
	});

	it('cuts only the selected instance when two nodes share one mesh', async () => {
		const doc = await readGlb(
			await bytesOf(
				sceneWith((d, buffer, scene) => {
					const mesh = d.createMesh('shared').addPrimitive(gridPrimitive(d, buffer, { w: 2, h: 2 }));
					scene.addChild(d.createNode('a').setMesh(mesh)).addChild(d.createNode('b').setMesh(mesh).setTranslation([5, 0, 0]));
				}),
			),
		);
		removeFaces(doc, normalizeSelection([{ node: 0, primitive: 0, faces: [[0, 3]] }]));
		const back = await readGlb(await writeGlb(doc));
		const [a, b] = back.getRoot().listNodes();
		expect(a.getMesh().listPrimitives()[0].getIndices().getCount()).toBe(12);
		expect(b.getMesh().listPrimitives()[0].getIndices().getCount()).toBe(24);
	});

	it('refuses a selection that names faces the model does not have', async () => {
		const doc = await readGlb(await bytesOf(floorAndPost()));
		expect(() => removeFaces(doc, normalizeSelection([{ node: 0, primitive: 0, faces: [999] }]))).toThrow(/face 999/);
		expect(() => removeFaces(doc, normalizeSelection([{ node: 7, primitive: 0, faces: [0] }]))).toThrow(/node 7/);
	});
});

describe('orientedBox and fitTransform', () => {
	it('finds the yaw, extents and centre of a rotated box, keeping +Y up', () => {
		const want = { center: [3, 1, -2], half: [2, 0.5, 0.75], yaw: (30 * Math.PI) / 180 };
		const doc = sceneWith((d, buffer, scene) => {
			scene.addChild(d.createNode('t').setMesh(d.createMesh().addPrimitive(boxPrimitive(d, buffer, want))));
		});
		const points = doc.getRoot().listAccessors()[0].getArray();
		const box = orientedBox(points);
		expect(box.center.map((v) => +v.toFixed(4))).toEqual(want.center);
		expect(box.axes[1]).toEqual([0, 1, 0]);
		const halves = [...box.half].sort((a, b) => a - b).map((v) => +v.toFixed(4));
		expect(halves).toEqual([0.5, 0.75, 2]);
		const yawOfLongAxis = Math.atan2(-box.axes[box.half.indexOf(Math.max(...box.half))][2], box.axes[box.half.indexOf(Math.max(...box.half))][0]);
		expect(Math.abs(Math.sin(yawOfLongAxis - want.yaw))).toBeLessThan(1e-4);
	});

	it('puts a unit cube into a rotated, scaled target box', () => {
		const unit = orientedBox(cornersOf({ center: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], half: [0.5, 0.5, 0.5] }).flat());
		const yaw = (30 * Math.PI) / 180;
		const target = {
			center: [1, 2, 3],
			axes: [
				[Math.cos(yaw), 0, -Math.sin(yaw)],
				[0, 1, 0],
				[Math.sin(yaw), 0, Math.cos(yaw)],
			],
			half: [2, 0.25, 0.5],
		};
		const targetBox = orientedBox(cornersOf(target).flat());
		const m = fitTransform(unit, targetBox);
		const moved = cornersOf(unit).map((p) => applyMat4(m, p));
		expectSameCorners(moved, cornersOf(target));
	});

	it('keeps the up axis: a fitted part never tips over', () => {
		const tall = orientedBox(cornersOf({ center: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], half: [0.2, 1, 0.4] }).flat());
		const flat = orientedBox(cornersOf({ center: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], half: [1, 0.1, 0.6] }).flat());
		const m = fitTransform(tall, flat);
		const up = applyMat4(m, [0, 1, 0]).map((v, k) => v - applyMat4(m, [0, 0, 0])[k]);
		expect(Math.abs(up[0])).toBeLessThan(1e-9);
		expect(Math.abs(up[2])).toBeLessThan(1e-9);
		expect(up[1]).toBeGreaterThan(0);
	});

	it('turns the part by the smallest yaw, so a part generated facing front stays facing front', () => {
		const part = orientedBox(cornersOf({ center: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], half: [1, 0.5, 0.3] }).flat());
		const m = fitTransform(part, part);
		for (const p of [[1, 0, 0], [0, 0, 1], [0.3, 0.2, -0.1]]) {
			applyMat4(m, p).forEach((v, k) => expect(v).toBeCloseTo(p[k], 6));
		}
	});
});

describe('regionViews', () => {
	it('starts with the front and adds the two sides that show the most of the region', async () => {
		// A wall facing +X: the right side (azimuth 90) sees all of it.
		const doc = sceneWith((d, buffer, scene) => {
			const pos = new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1]);
			const prim = d
				.createPrimitive()
				.setAttribute('POSITION', d.createAccessor().setType('VEC3').setArray(pos).setBuffer(buffer))
				.setIndices(d.createAccessor().setType('SCALAR').setArray(new Uint16Array([0, 1, 2, 2, 1, 3])).setBuffer(buffer));
			scene.addChild(d.createNode('wall').setMesh(d.createMesh().addPrimitive(prim)));
		});
		const views = regionViews(doc, selectionFromPartName(doc, 'wall'));
		expect(views).toHaveLength(3);
		expect(views[0].azimuth).toBe(0);
		expect(views[1].azimuth).toBe(90);
	});
});

describe('replaceRegion', () => {
	it('swaps the selected post for the new part, fitted into its box, as node edited_1', async () => {
		const sourceBytes = await bytesOf(floorAndPost());
		// The generator returns a part at its own scale and place: a unit cube at the origin.
		const partBytes = await bytesOf(
			sceneWith((d, buffer, scene) => {
				scene.addChild(d.createNode('generated').setMesh(d.createMesh('part').addPrimitive(boxPrimitive(d, buffer))));
			}),
		);
		const src = await readGlb(sourceBytes);
		const out = await replaceRegion({ sourceBytes, partBytes, selection: selectionFromPartName(src, 'post') });
		expect(out.nodeName).toBe('edited_1');
		expect(out.replacedFaces).toBe(12);
		expect(await validatorErrors(out.bytes)).toEqual([]);

		const doc = await readGlb(out.bytes);
		const edited = doc.getRoot().listNodes().find((n) => n.getName() === 'edited_1');
		expect(edited).toBeTruthy();
		expect(doc.getRoot().getDefaultScene().listChildren()).toContain(edited);
		const pts = edited.getMesh().listPrimitives()[0].getAttribute('POSITION').getArray();
		const box = orientedBox(pts);
		// The post's world box: centre (2, 1, 2), half extents 0.25 x 1 x 0.25.
		box.center.forEach((v, k) => expect(v).toBeCloseTo([2, 1, 2][k], 4));
		expect([...box.half].sort((a, b) => a - b).map((v) => +v.toFixed(4))).toEqual([0.25, 0.25, 1]);
		// One GLB buffer, as the binary format requires.
		expect(doc.getRoot().listBuffers()).toHaveLength(1);

		// The floor, which was not selected, kept every byte of its vertices.
		const floorBefore = src.getRoot().listNodes()[0].getMesh().listPrimitives()[0];
		const floorAfter = doc.getRoot().listNodes().find((n) => n.getName() === 'floor').getMesh().listPrimitives()[0];
		for (const sem of floorBefore.listSemantics()) {
			expect([...floorAfter.getAttribute(sem).getArray()]).toEqual([...floorBefore.getAttribute(sem).getArray()]);
		}
		expect([...floorAfter.getIndices().getArray()]).toEqual([...floorBefore.getIndices().getArray()]);
	});

	it('numbers a second edit edited_2', async () => {
		const sourceBytes = await bytesOf(floorAndPost());
		const partBytes = await bytesOf(
			sceneWith((d, buffer, scene) => {
				scene.addChild(d.createNode('generated').setMesh(d.createMesh().addPrimitive(boxPrimitive(d, buffer))));
			}),
		);
		const first = await replaceRegion({
			sourceBytes,
			partBytes,
			selection: normalizeSelection([{ node: 0, primitive: 0, faces: [[0, 7]] }]),
		});
		const second = await replaceRegion({
			sourceBytes: first.bytes,
			partBytes,
			selection: selectionFromPartName(await readGlb(first.bytes), 'post'),
		});
		expect(second.nodeName).toBe('edited_2');
		expect(await validatorErrors(second.bytes)).toEqual([]);
	});

	it('refuses a part with no triangles', async () => {
		const sourceBytes = await bytesOf(floorAndPost());
		const empty = await bytesOf(sceneWith((d, _b, scene) => scene.addChild(d.createNode('nothing'))));
		const src = await readGlb(sourceBytes);
		await expect(replaceRegion({ sourceBytes, partBytes: empty, selection: selectionFromPartName(src, 'post') })).rejects.toThrow(
			/no triangles/,
		);
	});
});

describe('regionGlb', () => {
	it('writes just the selected faces, in world space, as a valid GLB to render', async () => {
		const sourceBytes = await bytesOf(floorAndPost());
		const src = await readGlb(sourceBytes);
		const bytes = await regionGlb(sourceBytes, selectionFromPartName(src, 'post'));
		expect(await validatorErrors(bytes)).toEqual([]);
		const doc = await readGlb(bytes);
		let tris = 0;
		for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) tris += p.getIndices().getCount() / 3;
		expect(tris).toBe(12);
	});
});
