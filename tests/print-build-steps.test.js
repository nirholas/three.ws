import { afterEach, describe, expect, it } from 'vitest';

import { getKernel, fromSolid } from '../api/_lib/print/manifold-kernel.js';
import {
	BuildStepError,
	cutToFit,
	dowelSolid,
	flattenBase,
	layoutPlates,
	orientForPrint,
} from '../api/_lib/print/build-steps.js';

const wasm = await getKernel();
const { Manifold } = wasm;
const live = [];
const keep = (s) => (live.push(s), s);
afterEach(() => live.splice(0).forEach((s) => s.delete()));
const size = (s) => {
	const b = s.boundingBox();
	return [0, 1, 2].map((a) => b.max[a] - b.min[a]);
};

describe('orientForPrint', () => {
	it('keeps a cube as authored', () => {
		const { positions, indices } = fromSolid(keep(Manifold.cube([20, 20, 20], true)));
		const out = orientForPrint(positions, indices);
		expect(out.turned).toBe(false);
		expect(out.after).toMatchObject({ height_mm: 20, bed_contact_mm2: 400, support_cm3_max: 0 });
		expect(Math.min(...out.positions.filter((_, i) => i % 3 === 2))).toBeCloseTo(0, 9);
	});

	it('turns a table upside down so its top needs no support', () => {
		const top = keep(Manifold.cube([60, 60, 4], true).translate([0, 0, 42]));
		const legs = [-1, 1].flatMap((x) => [-1, 1].map((y) => keep(Manifold.cube([5, 5, 40.5], true).translate([x * 25, y * 25, 20.25]))));
		const { positions, indices } = fromSolid(keep(Manifold.union([top, ...legs])));
		const out = orientForPrint(positions, indices);
		expect(out.before.support_cm3_max).toBeCloseTo(((3600 - 100) * 40) / 1000, 0);
		expect(out.turned).toBe(true);
		expect(out.after.support_cm3_max).toBe(0);
		expect(out.after.bed_contact_mm2).toBeCloseTo(3600, 0);
	});

	it('lays a tilted block back on a face with a rigid, right-handed rotation', () => {
		const { positions, indices } = fromSolid(keep(Manifold.cube([40, 30, 10], true).rotate([33, 21, 57])));
		const out = orientForPrint(positions, indices);
		expect(out.after.height_mm).toBeCloseTo(10, 0);
		const m = out.matrix;
		const det =
			m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
		expect(det).toBeCloseTo(1, 9);
		const zs = [...out.positions].filter((_, i) => i % 3 === 2);
		expect(Math.max(...zs)).toBeCloseTo(10, 1);
	});
});

describe('flattenBase', () => {
	it('gives a sphere a foot of the exact area', () => {
		const ball = keep(Manifold.sphere(20, 256).translate([0, 0, 20]));
		const out = flattenBase(ball, 1);
		keep(out.solid);
		expect(out.contactMm2).toBeCloseTo(Math.PI * (400 - 361), 0);
		expect(out.solid.boundingBox().min[2]).toBeCloseTo(0, 5);
	});
	it('refuses to cut away most of the model', () => {
		expect(() => flattenBase(keep(Manifold.cube([5, 5, 5])), 3)).toThrow(BuildStepError);
	});
});

describe('cutToFit', () => {
	it('leaves a model that fits in one part', () => {
		const out = cutToFit(wasm, keep(Manifold.cube([50, 50, 50])), { partMm: [100, 100, 100] });
		out.parts.forEach(keep);
		expect(out.parts).toHaveLength(1);
		expect(out.pins).toHaveLength(0);
	});

	it('cuts a bar into fitting parts and loses only the dowel holes', () => {
		const bar = keep(Manifold.cube([300, 40, 40]));
		const plain = cutToFit(wasm, bar, { partMm: [120, 120, 120], dowels: false });
		plain.parts.forEach(keep);
		expect(plain.parts).toHaveLength(3);
		expect(plain.parts.reduce((v, p) => v + p.volume(), 0)).toBeCloseTo(bar.volume(), 0);

		const pinned = cutToFit(wasm, bar, { partMm: [120, 120, 120] });
		pinned.parts.forEach(keep);
		expect(pinned.pins).toHaveLength(4);
		expect(pinned.plainJoints).toBe(0);
		for (const p of pinned.parts) {
			expect(p.status()).toBe('NoError');
			expect(p.genus()).toBe(0); // blind holes, never through the part
			size(p).forEach((n) => expect(n).toBeLessThanOrEqual(120.001));
		}
		const removed = bar.volume() - pinned.parts.reduce((v, p) => v + p.volume(), 0);
		const hole = Math.PI * 4.15 ** 2 * 20;
		expect(removed / (4 * hole)).toBeGreaterThan(0.98);
		expect(removed / (4 * hole)).toBeLessThanOrEqual(1);
	});

	it('puts both halves of a hole on the same line, so the dowel seats', () => {
		const out = cutToFit(wasm, keep(Manifold.cube([200, 60, 30])), { partMm: [110, 110, 110] });
		out.parts.forEach(keep);
		const [a, b] = out.parts;
		// A dowel-sized rod through either hole must miss both parts.
		const joined = keep(Manifold.union([a, b]));
		const bare = keep(Manifold.cube([200, 60, 30]));
		const holes = keep(bare.subtract(joined));
		const found = holes.decompose();
		found.forEach(keep);
		expect(found.filter((h) => h.volume() > 1)).toHaveLength(2);
		for (const h of found.filter((x) => x.volume() > 1)) {
			expect(h.boundingBox().min[0]).toBeCloseTo(90, 3);
			expect(h.boundingBox().max[0]).toBeCloseTo(110, 3);
		}
	});

	it('cuts on three axes without two dowel holes meeting', () => {
		const out = cutToFit(wasm, keep(Manifold.cube([150, 150, 150])), { partMm: [100, 100, 100] });
		out.parts.forEach(keep);
		expect(out.parts).toHaveLength(8);
		expect(out.pins).toHaveLength(24);
		out.parts.forEach((p) => expect(p.genus()).toBe(0));
	});

	it('reports a joint too thin for any dowel instead of breaking through it', () => {
		const out = cutToFit(wasm, keep(Manifold.cube([200, 60, 3])), { partMm: [110, 110, 110] });
		out.parts.forEach(keep);
		expect(out.pins).toHaveLength(0);
		expect(out.plainJoints).toBe(1);
	});

	it('returns loose pieces of one cell as separate parts, and keeps a hollow part hollow', () => {
		const legs = keep(Manifold.union([Manifold.cube([10, 10, 200]), Manifold.cube([10, 10, 200]).translate([50, 0, 0])]));
		const cut = cutToFit(wasm, legs, { partMm: [150, 150, 150] });
		cut.parts.forEach(keep);
		expect(cut.parts).toHaveLength(4);

		const shell = keep(Manifold.cube([200, 60, 60]).subtract(Manifold.cube([40, 40, 40]).translate([20, 10, 10])));
		const hollow = cutToFit(wasm, shell, { partMm: [110, 110, 110], dowels: false });
		hollow.parts.forEach(keep);
		expect(hollow.parts).toHaveLength(2);
		expect(hollow.parts.reduce((v, p) => v + p.volume(), 0)).toBeCloseTo(shell.volume(), 0);
	});

	it('refuses an absurd number of parts', () => {
		expect(() => cutToFit(wasm, keep(Manifold.cube([500, 500, 500])), { partMm: [100, 100, 100] })).toThrow(/limit is 64/);
	});

	it('makes a dowel that lies flat', () => {
		const pin = keep(dowelSolid(wasm, { diameter_mm: 6, length_mm: 19 }));
		expect(size(pin)[0]).toBeCloseTo(19, 5);
		expect(pin.boundingBox().min[2]).toBeCloseTo(0, 5);
	});
});

describe('layoutPlates', () => {
	const bed = { x: 200, y: 200 };
	const boxes = (sizes, out) =>
		out.spots.map((s, i) => {
			const [w, d] = s.turned ? [sizes[i].y, sizes[i].x] : [sizes[i].x, sizes[i].y];
			return { plate: s.plate, x0: s.x - w / 2, x1: s.x + w / 2, y0: s.y - d / 2, y1: s.y + d / 2 };
		});

	it('keeps every part on its plate and apart from its neighbours', () => {
		const sizes = Array.from({ length: 40 }, (_, i) => ({ x: 20 + ((i * 37) % 90), y: 15 + ((i * 53) % 110) }));
		const out = layoutPlates(sizes, bed, { gapMm: 5 });
		const placed = boxes(sizes, out);
		placed.forEach((a, i) => {
			expect(a.x0).toBeGreaterThanOrEqual(-1e-6);
			expect(a.y0).toBeGreaterThanOrEqual(-1e-6);
			expect(a.x1).toBeLessThanOrEqual(200 + 1e-6);
			expect(a.y1).toBeLessThanOrEqual(200 + 1e-6);
			placed.slice(i + 1).forEach((b) => {
				if (a.plate !== b.plate) return;
				const apart = Math.max(a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1);
				expect(apart).toBeGreaterThanOrEqual(5 - 1e-6);
			});
		});
		expect(new Set(placed.map((p) => p.plate)).size).toBe(out.plates);
	});

	it('refuses a part larger than the plate', () => {
		expect(() => layoutPlates([{ x: 210, y: 210 }], bed)).toThrow(/does not fit/);
	});
});
