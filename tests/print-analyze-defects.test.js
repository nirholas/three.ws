// The printability report against the defects a print actually fails on.
//
// Quotes multiply money by `volume_cm3`, the materialize page renders `score`
// and its deductions, and the slicer hand-off trusts `watertight`. So each
// defect gets its own mesh, built here from arithmetic (never a committed
// blob), and the report is checked against numbers a person can work out on
// paper: a 10 mm cube is 1 cm³, two of them overlapping by a 5 mm corner cube
// enclose 1.875 cm³, and an inside-out cube is still 1 cm³ of material that a
// slicer will mis-read.

import { describe, expect, it } from 'vitest';

import { analyzeMesh } from '../api/_lib/print/analyze.js';

const EDGE_M = 0.01; // 10 mm, in glTF meters

const CUBE_TRIS = [
	0, 2, 1, 0, 3, 2, // -z
	4, 5, 6, 4, 6, 7, // +z
	0, 1, 5, 0, 5, 4, // -y
	2, 3, 7, 2, 7, 6, // +y
	1, 2, 6, 1, 6, 5, // +x
	0, 4, 7, 0, 7, 3, // -x
];

function box([x, y, z] = [0, 0, 0], [sx, sy, sz] = [EDGE_M, EDGE_M, EDGE_M]) {
	return {
		positions: [
			x, y, z, x + sx, y, z, x + sx, y + sy, z, x, y + sy, z,
			x, y, z + sz, x + sx, y, z + sz, x + sx, y + sy, z + sz, x, y + sy, z + sz,
		],
		indices: [...CUBE_TRIS],
	};
}

function reverse(indices) {
	const out = [...indices];
	for (let i = 0; i < out.length; i += 3) [out[i + 1], out[i + 2]] = [out[i + 2], out[i + 1]];
	return out;
}

function merge(...parts) {
	const positions = [];
	const indices = [];
	for (const p of parts) {
		const base = positions.length / 3;
		positions.push(...p.positions);
		indices.push(...p.indices.map((v) => v + base));
	}
	return mesh({ positions, indices });
}

function mesh({ positions, indices }) {
	return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

const ids = (report) => report.deductions.map((d) => d.id);

describe('analyzeMesh: one mesh per print defect', () => {
	it('a closed cube is a watertight 1 cm³ solid with a perfect score', async () => {
		const r = await analyzeMesh(mesh(box()));
		expect(r.watertight).toBe(true);
		expect(r.manifold).toBe(true);
		expect(r.inverted).toBe(false);
		expect(r.zero_thickness).toBe(false);
		expect(r.shells).toBe(1);
		expect(r.open_edges).toBe(0);
		expect(r.volume_cm3).toBeCloseTo(1, 6);
		expect(r.volume_source).toBe('manifold');
		expect(r.bbox_mm).toMatchObject({ x: 10, y: 10, z: 10 });
		expect(r.min_wall_mm).toBeCloseTo(10, 3);
		expect(r.score).toBe(100);
		expect(r.deductions).toEqual([]);
	});

	it('a cube with a missing face reports the hole and an estimated volume', async () => {
		const cube = box();
		const r = await analyzeMesh(mesh({ positions: cube.positions, indices: cube.indices.slice(6) }));
		expect(r.watertight).toBe(false);
		expect(r.manifold).toBe(false);
		expect(r.open_edges).toBe(4);
		// The divergence sum over an open soup is an estimate and must say so.
		expect(r.volume_source).toBe('signed_sum');
		expect(r.bbox_mm).toMatchObject({ x: 10, y: 10, z: 10 });
		expect(ids(r)).toContain('open_edges');
		expect(r.score).toBeLessThan(100);
	});

	it('a zero-thickness sheet is refused as having nothing to print', async () => {
		const s = EDGE_M;
		const r = await analyzeMesh(mesh({ positions: [0, 0, 0, s, 0, 0, s, 0, s, 0, 0, s], indices: [0, 2, 1, 0, 3, 2] }));
		expect(r.watertight).toBe(false);
		expect(r.volume_cm3).toBe(0);
		expect(r.zero_thickness).toBe(true);
		expect(r.bbox_mm.y).toBe(0);
		expect(ids(r)).toContain('zero_thickness');
		const d = r.deductions.find((x) => x.id === 'zero_thickness');
		expect(d.detail).toMatch(/no thickness/i);
	});

	it('a double-sided zero-thickness sheet is refused even though every edge is shared', async () => {
		const s = EDGE_M;
		const r = await analyzeMesh(
			mesh({ positions: [0, 0, 0, s, 0, 0, s, 0, s, 0, 0, s], indices: [0, 2, 1, 0, 3, 2, 0, 1, 2, 0, 2, 3] }),
		);
		expect(r.watertight).toBe(false);
		expect(r.volume_cm3).toBe(0);
		expect(r.zero_thickness).toBe(true);
		expect(ids(r)).toContain('zero_thickness');
	});

	it('a 0.1 mm slab is a closed solid whose thin wall is measured and flagged', async () => {
		const r = await analyzeMesh(mesh(box([0, 0, 0], [EDGE_M, 0.0001, EDGE_M])));
		expect(r.watertight).toBe(true);
		expect(r.zero_thickness).toBe(false);
		expect(r.min_wall_mm).toBeCloseTo(0.1, 3);
		expect(r.volume_cm3).toBeCloseTo(0.01, 6);
		expect(ids(r)).toContain('thin_walls');
	});

	it('two intersecting shells count their overlap once, not twice', async () => {
		// Two 10 mm cubes, the second offset by 5 mm on every axis: they share a
		// 5 mm corner cube (0.125 cm³), so the material is 2 - 0.125 = 1.875 cm³.
		const r = await analyzeMesh(merge(box([0, 0, 0]), box([0.005, 0.005, 0.005])));
		expect(r.shells).toBe(2);
		expect(r.self_intersections).toBeGreaterThan(0);
		expect(r.volume_cm3).toBeCloseTo(1.875, 4);
		expect(r.volume_source).toBe('manifold_union');
		expect(r.bbox_mm).toMatchObject({ x: 15, y: 15, z: 15 });
		expect(ids(r)).toEqual(expect.arrayContaining(['self_intersections', 'multiple_shells']));
	});

	it('two separate shells keep their full combined volume', async () => {
		const r = await analyzeMesh(merge(box([0, 0, 0]), box([0.02, 0, 0])));
		expect(r.shells).toBe(2);
		expect(r.self_intersections).toBe(0);
		expect(r.volume_cm3).toBeCloseTo(2, 4);
	});

	it('a cube with an inward-facing cavity subtracts the cavity', async () => {
		const inner = box([0.0025, 0.0025, 0.0025], [0.005, 0.005, 0.005]);
		const r = await analyzeMesh(merge(box(), { ...inner, indices: reverse(inner.indices) }));
		expect(r.shells).toBe(2);
		expect(r.inverted).toBe(false);
		expect(r.volume_cm3).toBeCloseTo(1 - 0.125, 4);
	});

	it('an inverted-normal cube is flagged inside out, and its wall is still measured', async () => {
		const cube = box();
		const r = await analyzeMesh(mesh({ positions: cube.positions, indices: reverse(cube.indices) }));
		expect(r.watertight).toBe(true);
		expect(r.inverted).toBe(true);
		expect(r.volume_cm3).toBeCloseTo(1, 6);
		expect(r.min_wall_mm).toBeCloseTo(10, 3);
		expect(ids(r)).toContain('inverted_normals');
		expect(r.score).toBeLessThan(100);
	});

	it('a cube with one face wound backwards names the winding problem', async () => {
		const cube = box();
		const indices = [...cube.indices];
		[indices[1], indices[2]] = [indices[2], indices[1]];
		const r = await analyzeMesh(mesh({ positions: cube.positions, indices }));
		expect(r.open_edges).toBe(0);
		expect(r.flipped_edges).toBeGreaterThan(0);
		expect(ids(r)).toContain('inconsistent_winding');
	});

	it('is deterministic: the same mesh produces the same report', async () => {
		const m = merge(box([0, 0, 0]), box([0.005, 0.005, 0.005]));
		expect(await analyzeMesh(m)).toEqual(await analyzeMesh(m));
	});
});
