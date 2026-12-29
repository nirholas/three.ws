import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	BatchedMesh,
	BoxGeometry,
	BufferAttribute,
	BufferGeometry,
	Float32BufferAttribute,
	Group,
	IcosahedronGeometry,
	InstancedBufferGeometry,
	IntType,
	InterleavedBuffer,
	InterleavedBufferAttribute,
	Mesh,
	MeshBasicMaterial,
	PlaneGeometry,
	SphereGeometry,
} from 'three';
import {
	REFINE_PRESETS,
	decimateGeometry,
	geometryStats,
	laplacianSmooth,
	recomputeSmoothNormals,
	refineGeometry,
	refineScene,
	sceneStats,
	specForPreset,
	subdivideGeometry,
	weldGeometry,
} from '../src/index.js';

const close = (actual, expected, within = 1e-5) =>
	assert.ok(Math.abs(actual - expected) <= within, `${actual} is not within ${within} of ${expected}`);

// Two triangles that share an edge, written as six separate vertices.
function splitQuad() {
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
	return g;
}

const corner = (g, i) => (g.getIndex() ? g.getIndex().getX(i) : i);
const cornerCount = (g) => (g.getIndex() ?? g.getAttribute('position')).count;
const place = (g, i) => {
	const p = g.getAttribute('position');
	return [p.getX(i), p.getY(i), p.getZ(i)].map((v) => Math.round(v * 1e4)).join();
};

/** Edges with a triangle on one side only, matching vertices by position. */
function openEdges(g) {
	const uses = new Map();
	for (let t = 0; t < cornerCount(g); t += 3) {
		const p = [0, 1, 2].map((k) => place(g, corner(g, t + k)));
		if (new Set(p).size < 3) continue;
		for (let e = 0; e < 3; e++) {
			const key = [p[e], p[(e + 1) % 3]].sort().join('|');
			uses.set(key, (uses.get(key) ?? 0) + 1);
		}
	}
	return [...uses.values()].filter((n) => n === 1).length;
}

/** The largest angle, in degrees, between normals at the same position. */
function widestCrease(g) {
	const n = g.getAttribute('normal');
	const seen = new Map();
	let widest = 0;
	for (let i = 0; i < n.count; i++) {
		const key = place(g, i);
		const own = [n.getX(i), n.getY(i), n.getZ(i)];
		const other = seen.get(key);
		if (!other) seen.set(key, own);
		else {
			const dot = own.reduce((s, v, k) => s + v * other[k], 0);
			widest = Math.max(widest, (Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI);
		}
	}
	return widest;
}

const snapshot = (g) => JSON.stringify([Object.entries(g.attributes).map(([k, a]) => [k, [...a.array]]), g.index && [...g.index.array]]);

// ── stats ────────────────────────────────────────────────────────────────────

test('counts triangles and vertices of a geometry and a scene', () => {
	assert.deepEqual(geometryStats(splitQuad()), { vertices: 6, triangles: 2 });
	const root = new Group().add(new Mesh(splitQuad()), new Mesh(splitQuad()));
	assert.deepEqual(sceneStats(root), { vertices: 12, triangles: 4 });
});

// ── weld ─────────────────────────────────────────────────────────────────────

test('weld joins coincident vertices and indexes the result', () => {
	const welded = weldGeometry(splitQuad());
	assert.deepEqual(geometryStats(welded), { vertices: 4, triangles: 2 });
	assert.ok(welded.getIndex());
});

test('weld joins vertices that differ only in their normals', () => {
	const faceted = new IcosahedronGeometry(1, 3);
	faceted.deleteAttribute('uv');
	faceted.computeVertexNormals(); // not indexed, so one normal per face
	const welded = weldGeometry(faceted);
	assert.equal(geometryStats(faceted).vertices, 960);
	assert.equal(geometryStats(welded).vertices, 162);
	assert.equal(widestCrease(welded), 0);
});

test('weld with keepNormals leaves hard edges alone', () => {
	const box = new BoxGeometry(1, 1, 1);
	box.deleteAttribute('uv');
	assert.equal(geometryStats(weldGeometry(box, undefined, { keepNormals: true })).vertices, 24);
	assert.equal(geometryStats(weldGeometry(box)).vertices, 8);
});

test('weld keeps UV seams split', () => {
	const sphere = new SphereGeometry(1, 16, 8);
	const uvs = (g) => {
		const uv = g.getAttribute('uv');
		return Array.from({ length: cornerCount(g) }, (_, i) => [uv.getX(corner(g, i)), uv.getY(corner(g, i))]);
	};
	assert.deepEqual(uvs(weldGeometry(sphere)), uvs(sphere));
});

test('weld keeps the detail of very small models', () => {
	const weldedVertices = (radius) => {
		const sphere = new SphereGeometry(radius, 64, 32);
		sphere.deleteAttribute('uv');
		sphere.deleteAttribute('normal');
		return geometryStats(weldGeometry(sphere)).vertices;
	};
	assert.equal(weldedVertices(1e-4), weldedVertices(1));
});

test('weld does not join vertices that a morph target moves apart', () => {
	const lips = new BufferGeometry();
	lips.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, -1, 0], 3));
	const open = [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0];
	lips.morphAttributes.position = [new Float32BufferAttribute(open, 3)];
	lips.morphTargetsRelative = true;
	assert.equal(geometryStats(weldGeometry(lips)).vertices, 6);
});

test('the two sides of a thin sheet stay separate and keep their normals', () => {
	const sheet = new BufferGeometry();
	sheet.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0], 3));
	sheet.computeVertexNormals();
	const welded = weldGeometry(sheet);
	assert.equal(geometryStats(welded).vertices, 6);
	const n = welded.getAttribute('normal');
	assert.deepEqual([0, 3].map((i) => n.getZ(corner(welded, i))), [1, -1]);
});

// Six corners of two triangles, with one attribute that differs at the two
// places where they meet.
const quadWith = (name, itemSize, first, second) => {
	const g = splitQuad();
	g.setAttribute(name, new Float32BufferAttribute([0, 1, 2, 3, 4, 5].flatMap((i) => (i < 3 ? first : second)), itemSize));
	return g;
};

test('weld keeps vertices apart that differ in color or in the sign of the tangent', () => {
	const vertices = (g) => geometryStats(weldGeometry(g)).vertices;
	assert.equal(vertices(quadWith('color', 3, [1, 0, 0], [1, 0, 0])), 4);
	assert.equal(vertices(quadWith('color', 3, [1, 0, 0], [0, 0, 1])), 6);
	assert.equal(vertices(quadWith('tangent', 4, [1, 0, 0, 1], [0, 1, 0, 1])), 4);
	assert.equal(vertices(quadWith('tangent', 4, [1, 0, 0, 1], [1, 0, 0, -1])), 6);
});

test('weld takes a tolerance, and 0 means the default', () => {
	const gap = (d) => {
		const g = splitQuad();
		g.getAttribute('position').setX(3, 1 + d);
		return g;
	};
	assert.equal(geometryStats(weldGeometry(gap(1e-5), 0)).vertices, 4);
	assert.equal(geometryStats(weldGeometry(gap(1e-5), 1e-6)).vertices, 5);
	assert.equal(geometryStats(weldGeometry(gap(1e-2))).vertices, 5);
	assert.equal(geometryStats(weldGeometry(gap(1e-2), 0.1)).vertices, 4);
});

test('weld keeps the draw range', () => {
	const g = splitQuad();
	g.setDrawRange(3, 3);
	assert.deepEqual(weldGeometry(g).drawRange, { start: 3, count: 3 });
});

test('integer attributes stay integer attributes in every pass', async () => {
	const plane = new PlaneGeometry(1, 1, 8, 8);
	const ids = new BufferAttribute(Int32Array.from({ length: 81 }, (_, i) => i * 10), 1);
	ids.gpuType = IntType;
	plane.setAttribute('id', ids);
	for (const out of [weldGeometry(plane), subdivideGeometry(plane), await decimateGeometry(plane)]) {
		const id = out.getAttribute('id');
		assert.equal(id.gpuType, IntType);
		assert.ok(id.array instanceof Int32Array);
	}
});

test('more than 65,535 vertices get a 32 bit index', () => {
	const plane = new PlaneGeometry(1, 1, 256, 256);
	const index = weldGeometry(plane).getIndex();
	assert.ok(index.array instanceof Uint32Array);
	assert.deepEqual(place(weldGeometry(plane), index.getX(index.count - 1)), place(plane, corner(plane, index.count - 1)));
});

test('weld refuses an index that points past the last vertex', () => {
	const g = splitQuad();
	g.setIndex([0, 1, 99]);
	assert.throws(() => weldGeometry(g), RangeError);
});

// ── normals ──────────────────────────────────────────────────────────────────

test('smooth normals: one unit normal per vertex, straight up on a flat quad', () => {
	const n = recomputeSmoothNormals(weldGeometry(splitQuad())).getAttribute('normal');
	assert.equal(n.count, 4);
	for (let i = 0; i < 4; i++) close(n.getZ(i), 1);
});

test('smooth normals leave no crease along a UV seam', () => {
	const sphere = new SphereGeometry(1, 12, 8);
	sphere.computeVertexNormals();
	assert.ok(widestCrease(sphere) > 5);
	close(widestCrease(recomputeSmoothNormals(sphere)), 0, 0.1);
});

test('a vertex with no area around it still gets a unit normal', () => {
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 2, 0, 0], 3));
	const n = recomputeSmoothNormals(g).getAttribute('normal');
	for (let i = 0; i < 3; i++) close(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)), 1);
});

test('tangents stay unit length, at a right angle to the new normals, with their sign', () => {
	const sphere = new SphereGeometry(1, 12, 8);
	sphere.computeTangents();
	const signs = new Set(Array.from({ length: sphere.attributes.tangent.count }, (_, i) => sphere.attributes.tangent.getW(i)));
	const { normal, tangent } = laplacianSmooth(sphere, { iterations: 3 }).attributes;
	for (let i = 0; i < normal.count; i++) {
		// The poles have no usable tangent to begin with.
		if (Math.abs(normal.getY(i)) > 0.99) continue;
		const n = [normal.getX(i), normal.getY(i), normal.getZ(i)];
		const t = [tangent.getX(i), tangent.getY(i), tangent.getZ(i)];
		close(Math.hypot(...t), 1);
		close(n.reduce((s, v, k) => s + v * t[k], 0), 0);
		assert.ok(signs.has(tangent.getW(i)));
	}
});

// ── smooth ───────────────────────────────────────────────────────────────────

test('smoothing relaxes a spike, pins the border and leaves its input alone', () => {
	const plane = new PlaneGeometry(4, 4, 4, 4); // 5 x 5 vertices, 12 is the middle
	plane.getAttribute('position').setXYZ(12, 0, 0, 5);
	plane.getAttribute('position').setZ(0, 1);
	const before = snapshot(plane);
	const p = laplacianSmooth(plane, { iterations: 4 }).getAttribute('position');
	assert.ok(p.getZ(12) < 3);
	assert.equal(p.getZ(0), 1);
	assert.equal(snapshot(plane), before);
});

test('smoothing gives new normals', () => {
	const plane = new PlaneGeometry(4, 4, 4, 4);
	plane.getAttribute('position').setZ(12, 5);
	const n = laplacianSmooth(plane).getAttribute('normal');
	assert.ok(n.getX(11) < -0.1 && n.getX(13) > 0.1);
});

test('smoothing runs at most 100 passes, with a strength of at most 1', () => {
	const bumpy = new PlaneGeometry(4, 4, 24, 24);
	bumpy.getAttribute('position').setZ(312, 5);
	const run = (options) => [...laplacianSmooth(bumpy, options).getAttribute('position').array];
	assert.deepEqual(run({ iterations: 1e6 }), run({ iterations: 100 }));
	assert.notDeepEqual(run({ iterations: 100 }), run({ iterations: 99 }));
	assert.deepEqual(run({ lambda: 7 }), run({ lambda: 1 }));
	assert.notDeepEqual(run({ lambda: 1 }), run({ lambda: 0.9 }));
});

test('smoothing moves UV seams and keeps them closed', () => {
	const bumpy = new SphereGeometry(1, 24, 16);
	const p = bumpy.getAttribute('position');
	// Vertices 0 and 24 of each row are the two sides of the seam. Leave out the
	// first and last row, the poles.
	for (let i = 25; i < p.count - 25; i++) {
		const f = i % 25 === 0 || i % 25 === 24 ? 1.3 : 1;
		p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f);
	}
	assert.equal(openEdges(bumpy), 0);
	const smooth = laplacianSmooth(bumpy, { iterations: 3 });
	assert.equal(openEdges(smooth), 0);
	const q = smooth.getAttribute('position');
	const middle = 8 * 25;
	assert.ok(Math.hypot(q.getX(middle), q.getY(middle), q.getZ(middle)) < 1.2);
});

test('smoothing reads interleaved positions', () => {
	const plane = new PlaneGeometry(4, 4, 4, 4);
	plane.getAttribute('position').setZ(12, 5);
	const expected = laplacianSmooth(plane).getAttribute('position');
	const buffer = new InterleavedBuffer(new Float32Array(25 * 5), 5);
	const position = new InterleavedBufferAttribute(buffer, 3, 1);
	const source = plane.getAttribute('position');
	for (let i = 0; i < 25; i++) position.setXYZ(i, source.getX(i), source.getY(i), source.getZ(i));
	const g = new BufferGeometry();
	g.setAttribute('position', position);
	g.setIndex(plane.getIndex());
	assert.deepEqual([...laplacianSmooth(g).getAttribute('position').array], [...expected.array]);
});

test('unusable smoothing settings give a finite result in finite time', () => {
	const plane = new PlaneGeometry(1, 1, 3, 3);
	for (const options of [{ lambda: NaN }, { iterations: Infinity }, { iterations: 0 }]) {
		const p = laplacianSmooth(plane, options).getAttribute('position');
		assert.ok(p.array.every(Number.isFinite));
	}
});

// ── subdivide ────────────────────────────────────────────────────────────────

test('each subdivision pass gives four times the triangles and opens no cracks', () => {
	const sphere = new SphereGeometry(1, 12, 8);
	const { triangles } = geometryStats(sphere);
	for (const iterations of [1, 2, 3]) {
		const out = subdivideGeometry(sphere, { iterations });
		assert.equal(geometryStats(out).triangles, triangles * 4 ** iterations);
		assert.equal(openEdges(out), 0);
	}
});

test('subdivision does not run a pass that would exceed maxTriangles', () => {
	const plane = new PlaneGeometry(1, 1, 4, 4); // 32 triangles
	assert.equal(geometryStats(subdivideGeometry(plane, { iterations: 3, maxTriangles: 600 })).triangles, 512);
	assert.equal(subdivideGeometry(plane, { maxTriangles: 100 }), plane);
});

test('subdivision runs at most 3 passes, and stops at 2,000,000 triangles by default', () => {
	const triangle = new PlaneGeometry(1, 1);
	assert.equal(geometryStats(subdivideGeometry(triangle, { iterations: 9 })).triangles, 128);
	// 500,002 triangles: four times that is over.
	const large = new PlaneGeometry(1, 1, 250_001, 1);
	assert.equal(subdivideGeometry(large), large);
});

test('subdivision copies feature numbers and tangent signs instead of averaging them', () => {
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
	g.setIndex([0, 1, 2]);
	g.setAttribute('feature', new BufferAttribute(new Uint16Array([10, 20, 40]), 1));
	g.setAttribute('tangent', new Float32BufferAttribute([1, 0, 0, 1, 1, 0, 0, -1, 1, 0, 0, 1], 4));
	const { feature, tangent } = subdivideGeometry(g).attributes;
	assert.equal(feature.count, 6);
	assert.ok(feature.array.every((v) => [10, 20, 40].includes(v)));
	for (let i = 0; i < 6; i++) assert.equal(Math.abs(tangent.getW(i)), 1);
});

test('subdivision keeps the four strongest joints', () => {
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
	g.setIndex([0, 1, 2]);
	g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array([1, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3, 4]), 4));
	const weights = [0.1, 0.2, 0.3, 0.4, 0.15, 0.05, 0.35, 0.45, 0.1, 0.2, 0.3, 0.4];
	g.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
	const { position, skinIndex } = subdivideGeometry(g).attributes;
	const middle = [3, 4, 5].find((i) => position.getX(i) === 0.5 && position.getY(i) === 0);
	assert.deepEqual([0, 1, 2, 3].map((k) => skinIndex.getComponent(middle, k)), [8, 4, 7, 3]);
});

test('subdivision keeps skinning, adding up the joints of both ends of an edge', () => {
	const g = new BufferGeometry();
	g.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
	g.setIndex([0, 1, 2]);
	g.setAttribute('skinIndex', new BufferAttribute(new Uint16Array([5, 0, 0, 0, 7, 5, 0, 0, 1, 2, 3, 4]), 4));
	const weights = [1, 0, 0, 0, 0.5, 0.5, 0, 0, 0.4, 0.3, 0.2, 0.1];
	g.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
	const { position, skinIndex, skinWeight } = subdivideGeometry(g).attributes;
	assert.equal(skinIndex.count, position.count);
	for (let i = 0; i < position.count; i++) {
		close([0, 1, 2, 3].reduce((s, k) => s + skinWeight.getComponent(i, k), 0), 1);
	}
	const middle = Array.from({ length: 6 }, (_, i) => i).find((i) => position.getX(i) === 0.5 && position.getY(i) === 0);
	assert.deepEqual([skinIndex.getX(middle), skinIndex.getY(middle)], [5, 7]);
	close(skinWeight.getX(middle), 0.75);
	close(skinWeight.getY(middle), 0.25);
});

test('subdivision keeps morph targets, RGBA colors and quantized positions', () => {
	const plane = new PlaneGeometry(1, 1, 2, 2);
	const { count } = plane.getAttribute('position');
	const quantized = Int16Array.from(plane.getAttribute('position').array, (v) => Math.round(v * 32767));
	plane.setAttribute('position', new BufferAttribute(quantized, 3, true));
	plane.setAttribute('color', new BufferAttribute(new Uint8Array(count * 4).fill(51), 4, true));
	plane.morphAttributes.position = [new BufferAttribute(new Float32Array(count * 3).fill(0.25), 3)];
	plane.morphTargetsRelative = true;

	const out = subdivideGeometry(plane);
	const total = out.getAttribute('position').count;
	const xs = Array.from({ length: total }, (_, i) => out.getAttribute('position').getX(i));
	close(Math.max(...xs), 0.5, 1e-4);
	assert.equal(out.getAttribute('color').itemSize, 4);
	for (let i = 0; i < total; i++) close(out.getAttribute('color').getW(i), 0.2);
	assert.equal(out.morphTargetsRelative, true);
	assert.deepEqual([...out.morphAttributes.position[0].array], Array(total * 3).fill(0.25));
});

// ── decimate ─────────────────────────────────────────────────────────────────

test('decimation goes down to about the kept fraction', async () => {
	const dense = weldGeometry(new SphereGeometry(1, 48, 32));
	const before = geometryStats(dense).triangles;
	const after = geometryStats(await decimateGeometry(dense, { keep: 0.4 })).triangles;
	assert.ok(after <= before * 0.42 && after > before * 0.3, `${after} of ${before}`);
});

test('decimation limits keep to at most 0.95', async () => {
	const plane = new PlaneGeometry(2, 2, 4, 4);
	const { vertices } = geometryStats(await decimateGeometry(plane, { keep: 5 }));
	assert.ok(vertices <= 25 && vertices >= 22);
});

test('decimation limits keep to at least 0.05', async () => {
	const plane = new PlaneGeometry(2, 2, 16, 16);
	const [least, none] = await Promise.all([0.05, 1e-9].map((keep) => decimateGeometry(plane, { keep })));
	assert.deepEqual(geometryStats(none), geometryStats(least));
	// A flat plane could go down to two triangles.
	assert.ok(geometryStats(least).triangles > 10);
});

test('decimation takes an 8 bit index, leftover corners and an index without a triangle', async () => {
	const plane = new PlaneGeometry(1, 1, 8, 8);
	const corners = [...plane.getIndex().array];
	const expected = geometryStats(await decimateGeometry(plane));
	assert.ok(expected.triangles < 128);

	const bytes = plane.clone().setIndex(new BufferAttribute(Uint8Array.from(corners), 1));
	assert.deepEqual(geometryStats(await decimateGeometry(bytes)), expected);
	for (const extra of [[0], [0, 1]]) {
		const leftover = plane.clone().setIndex([...corners, ...extra]);
		assert.deepEqual(geometryStats(await decimateGeometry(leftover)), expected);
	}
	const empty = plane.clone().setIndex([0, 1]);
	assert.equal(await decimateGeometry(empty), empty);
});

test('decimation keeps skinning, morph targets and a single material group', async () => {
	const plane = new PlaneGeometry(1, 1, 16, 16);
	const { count } = plane.getAttribute('position');
	plane.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(count * 4).fill(3), 4));
	plane.setAttribute('skinWeight', new BufferAttribute(new Float32Array(count * 4).fill(0.25), 4));
	// The target is twice the position, so it shows whether vertices kept their own.
	plane.morphAttributes.position = [new Float32BufferAttribute(plane.getAttribute('position').array.map((v) => v * 2), 3)];
	plane.morphTargetsRelative = true;
	plane.addGroup(0, plane.getIndex().count, 0);

	const out = await decimateGeometry(plane, { keep: 0.3 });
	const total = out.getAttribute('position').count;
	assert.ok(total < count);
	assert.equal(out.getAttribute('skinIndex').count, total);
	assert.deepEqual([...out.morphAttributes.position[0].array], [...out.getAttribute('position').array].map((v) => v * 2));
	assert.equal(out.morphTargetsRelative, true);
	assert.deepEqual(out.groups, [{ start: 0, count: out.getIndex().count, materialIndex: 0 }]);
});

// ── pipeline ─────────────────────────────────────────────────────────────────

test('Clean welds and shades smoothly without changing the triangles', async () => {
	const out = await refineGeometry(splitQuad(), specForPreset('clean'));
	assert.deepEqual(geometryStats(out), { vertices: 4, triangles: 2 });
	assert.ok(out.getAttribute('normal'));
});

test('every preset leaves its input alone and gives finite unit normals', async () => {
	for (const { key } of REFINE_PRESETS) {
		const sphere = new SphereGeometry(1, 16, 12);
		const before = snapshot(sphere);
		const out = await refineGeometry(sphere, specForPreset(key));
		assert.equal(snapshot(sphere), before, key);
		const n = out.getAttribute('normal');
		for (let i = 0; i < n.count; i++) close(Math.hypot(n.getX(i), n.getY(i), n.getZ(i)), 1);
	}
});

test('without welding, a bad index is still refused', async () => {
	const g = new PlaneGeometry(1, 1, 2, 2);
	g.getIndex().setX(0, 99);
	for (const pass of [{ subdivide: 1 }, { smooth: 1 }, { decimate: 0.5 }]) {
		await assert.rejects(refineGeometry(g, { weld: false, ...pass }), RangeError);
	}
});

test('weldTolerance reaches every pass', async () => {
	// A sheet of 2 x 2 units with a patch whose vertices are 5e-5 apart.
	const patch = new PlaneGeometry(5e-4, 5e-4, 10, 10);
	const detailed = new BufferGeometry();
	const positions = [...new PlaneGeometry(2, 2).getAttribute('position').array, ...patch.getAttribute('position').array];
	detailed.setAttribute('position', new Float32BufferAttribute(positions, 3));
	detailed.setIndex([0, 2, 1, 2, 3, 1, ...Array.from(patch.getIndex().array, (i) => i + 4)]);
	const loose = detailed.toNonIndexed();
	const places = (g) => {
		const p = g.getAttribute('position');
		return new Set(Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)].join())).size;
	};
	assert.equal(places(detailed), 125);

	const run = (g, spec) => refineGeometry(g, { weldTolerance: 1e-6, ...spec });
	for (const spec of [{}, { smooth: 1 }, { weld: false, smooth: 1 }]) {
		assert.equal(places(await run(detailed, spec)), 125, JSON.stringify(spec));
		assert.equal(places(await run(loose, spec)), 125, JSON.stringify(spec));
	}
	// Without an index, these two weld on their own first.
	const fine = await run(loose, { weld: false, subdivide: 1 });
	assert.equal(places(fine), places(subdivideGeometry(detailed)));
	const fewer = await run(loose, { weld: false, decimate: 0.95 });
	assert.ok(places(fewer) > 100);
});

test('normals follow weldTolerance too', async () => {
	// Two slopes that meet with a gap of 0.01.
	const ridge = new BufferGeometry();
	const corners = [0, 0, 1, 0, 1, 1, -1, 0, 0, 0.01, 0, 1, 1, 0, 0, 0.01, 1, 1];
	ridge.setAttribute('position', new Float32BufferAttribute(corners, 3));
	// With an index, no pass welds it first.
	ridge.setIndex([0, 1, 2, 3, 4, 5]);
	for (const spec of [{ weld: false }, { weld: false, smooth: 1, normals: false }, { weld: false, subdivide: 1, normals: false }]) {
		const up = async (weldTolerance) => (await refineGeometry(ridge, { ...spec, weldTolerance })).getAttribute('normal').getX(0);
		assert.ok(Math.abs(await up(0.05)) < 0.02, JSON.stringify(spec));
		assert.ok(Math.abs(await up(undefined)) > 0.5, JSON.stringify(spec));
	}
});

test('a spec passes on lambda and maxTriangles, and decimates before it subdivides', async () => {
	const plane = new PlaneGeometry(4, 4, 8, 8); // 40 is the middle
	plane.getAttribute('position').setZ(40, 5);
	const height = async (lambda) => {
		const p = (await refineGeometry(plane, { weld: false, smooth: 1, lambda })).getAttribute('position');
		return p.getZ(40);
	};
	close(await height(0.2), 4);
	close(await height(0.8), 1);
	assert.equal(geometryStats(await refineGeometry(plane, { subdivide: 2, maxTriangles: 600 })).triangles, 512);

	const { triangles } = geometryStats(await refineGeometry(plane, { decimate: 0.5 }));
	const both = await refineGeometry(plane, { decimate: 0.5, subdivide: 1 });
	assert.equal(geometryStats(both).triangles, triangles * 4);
});

test('refining without welding does not change the input either', async () => {
	const plane = new PlaneGeometry(1, 1, 2, 2);
	plane.getAttribute('normal').setXYZ(0, 1, 0, 0);
	const before = snapshot(plane);
	await refineGeometry(plane, { weld: false });
	assert.equal(snapshot(plane), before);
});

test('normals: false keeps the authored normals', async () => {
	const box = new BoxGeometry(1, 1, 1);
	const out = await refineGeometry(box, { normals: false });
	assert.deepEqual([...out.getAttribute('normal').array], [...box.getAttribute('normal').array]);
});

test('geometry with several material groups keeps its triangles and groups', async () => {
	const g = new PlaneGeometry(2, 2, 8, 8);
	g.addGroup(0, 96, 0);
	g.addGroup(96, g.getIndex().count - 96, 1);
	for (const spec of [specForPreset('gameready', 30), specForPreset('hero')]) {
		const out = await refineGeometry(g, spec);
		assert.equal(geometryStats(out).triangles, geometryStats(g).triangles);
		assert.deepEqual(out.groups, g.groups);
	}
	assert.equal(await decimateGeometry(g), g);
	assert.equal(subdivideGeometry(g), g);
});

test('refineScene reports totals, and shared geometry stays shared', async () => {
	const g = splitQuad();
	const root = new Group().add(new Mesh(g), new Mesh(g));
	const { before, after } = await refineScene(root, specForPreset('clean'));
	assert.equal(before.vertices, 12);
	assert.equal(after.vertices, 8);
	assert.notEqual(root.children[0].geometry, g);
	assert.equal(root.children[0].geometry, root.children[1].geometry);
});

test('refineScene changes nothing when one mesh fails', async () => {
	const good = splitQuad();
	const bad = splitQuad();
	bad.setIndex([0, 1, 99]);
	const root = new Group().add(new Mesh(good), new Mesh(bad));
	await assert.rejects(refineScene(root, specForPreset('clean')), RangeError);
	assert.equal(root.children[0].geometry, good);
});

test('refineScene counts all geometries together against maxTriangles', async () => {
	const scene = () => {
		const shared = new PlaneGeometry(1, 1, 4, 4); // 32 triangles
		return new Group().add(new Mesh(shared), new Mesh(shared), new Mesh(new PlaneGeometry(1, 1, 4, 4)));
	};
	const triangles = async (root, maxTriangles) => {
		await refineScene(root, { subdivide: 2, maxTriangles });
		return root.children.map((mesh) => geometryStats(mesh.geometry).triangles);
	};
	assert.deepEqual(await triangles(scene(), 1024), [512, 512, 512]);
	assert.deepEqual(await triangles(scene(), 1023), [128, 128, 128]);
	assert.deepEqual(await triangles(scene(), 255), [32, 32, 32]);

	// Geometry with several material groups is not subdivided, but counts.
	const withGroups = () => {
		const grouped = new PlaneGeometry(1, 1, 4, 4);
		grouped.addGroup(0, 48, 0);
		grouped.addGroup(48, 48, 1);
		return scene().add(new Mesh(grouped));
	};
	assert.deepEqual(await triangles(withGroups(), 1056), [512, 512, 512, 32]);
	assert.deepEqual(await triangles(withGroups(), 1055), [128, 128, 128, 32]);
});

test('two refineScene calls at once leave every mesh with a geometry', async () => {
	const mesh = new Mesh(new SphereGeometry(1, 16, 12));
	const results = await Promise.all([1, 2].map(() => refineScene(mesh, specForPreset('gameready'))));
	assert.ok(geometryStats(mesh.geometry).triangles > 0);
	for (const { after } of results) assert.deepEqual(after, geometryStats(mesh.geometry));
});

test('refineScene keeps a geometry the app swapped in while it ran', async () => {
	const mesh = new Mesh(splitQuad());
	const other = splitQuad();
	const running = refineScene(mesh, specForPreset('clean'));
	mesh.geometry = other;
	await running;
	assert.equal(mesh.geometry, other);
});

test('refineScene frees the old geometry, and skips batched and instanced geometry', async () => {
	const old = splitQuad();
	let disposed = 0;
	old.addEventListener('dispose', () => disposed++);
	const batched = new BatchedMesh(1, 6, 6, new MeshBasicMaterial());
	batched.addGeometry(splitQuad());
	const instanced = new InstancedBufferGeometry().copy(splitQuad());
	const kept = [batched.geometry, instanced];
	const root = new Group().add(new Mesh(old), batched, new Mesh(instanced));
	await refineScene(root, specForPreset('clean'));
	assert.equal(disposed, 1);
	assert.equal(root.children[1].geometry, kept[0]);
	assert.equal(root.children[2].geometry, kept[1]);
});

test('one mesh with an odd index does not stop the others', async () => {
	const odd = new PlaneGeometry(1, 1, 8, 8);
	odd.setIndex([...odd.getIndex().array, 0]);
	const root = new Group().add(new Mesh(new PlaneGeometry(1, 1, 8, 8)), new Mesh(odd), new Mesh(splitQuad().setIndex([0, 1])));
	const { before, after } = await refineScene(root, specForPreset('gameready'));
	assert.ok(after.triangles < before.triangles);
});

// ── presets ──────────────────────────────────────────────────────────────────

test('presets have unique keys, and slider values become spec overrides', () => {
	assert.equal(new Set(REFINE_PRESETS.map((p) => p.key)).size, REFINE_PRESETS.length);
	assert.deepEqual(specForPreset('clean'), { weld: true, normals: true });
	assert.equal(specForPreset('smooth', 6).smooth, 6);
	assert.equal(specForPreset('gameready', '40').decimate, 0.4);
	assert.equal(specForPreset('hero', 2).subdivide, 2);
});

test('slider values are limited to the range of the slider', () => {
	assert.equal(specForPreset('smooth', 1e9).smooth, 8);
	assert.equal(specForPreset('smooth', 'many').smooth, 3);
});

test('unknown preset keys give null, also names every object has', () => {
	assert.equal(specForPreset('nope'), null);
	assert.equal(specForPreset('constructor'), null);
});
