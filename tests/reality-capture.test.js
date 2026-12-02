// Scan to plan and IFC output (src/reality/). The fixtures are real extractions
// from the worker over the HL2 apartment C scans (CC BY 4.0, see
// docs/reality-capture-twin.md); the reference sizes are the IfcSpace extents in
// that dataset's own reference IFC, a tape-measure truth independent of our code.

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { scanToPlan, faceSpans, rasterToRgba, makeToWorld } from '../src/reality/scan-to-plan.js';
import { writeIfc, ifcGuid } from '../src/reality/ifc-writer.js';

const load = (n) => JSON.parse(fs.readFileSync(new URL(`./fixtures/reality/hl2-apartmentC-${n}.extract.json`, import.meta.url), 'utf8'));
const TOL_M = 0.05;

// [x size, y size] of the reference IfcSpace, metres. null where our scan has no
// second long wall on that axis (the scan never saw it), which is not measured.
const CASES = {
	bathRoom2: { x: 1.5, y: 2.75 },
	corridor: { x: 1.24, y: 9.55 },
	bedRoom2: { x: 3.54, y: null },
};

describe('scan to plan accuracy', () => {
	for (const [name, ref] of Object.entries(CASES)) {
		it(`${name}: wall to wall distances are within 5 cm of the reference`, () => {
			const ex = load(name);
			const { plan } = scanToPlan(ex);
			expect(plan.scaleSource).toBe('scan');
			expect(plan.pxPerM).toBeCloseTo(1 / ex.raster.pixel_m, 6);
			const spans = faceSpans(plan, ex.raster);
			for (const axis of ['x', 'y']) {
				if (ref[axis] == null) continue;
				expect(spans[axis], `${name} ${axis}`).not.toBeNull();
				expect(Math.abs(spans[axis] - ref[axis])).toBeLessThan(TOL_M);
			}
		});
	}

	it('maps plan pixels back to scan coordinates', () => {
		const ex = load('bathRoom2');
		const toWorld = makeToWorld(ex.raster);
		const a = toWorld(0, 0);
		expect(a.x).toBeCloseTo(ex.raster.origin_h1, 9);
		expect(a.y).toBeCloseTo(ex.raster.origin_h2, 9);
		const b = toWorld(100, 50);
		expect(b.x - a.x).toBeCloseTo(100 * ex.raster.pixel_m, 9);
		expect(a.y - b.y).toBeCloseTo(50 * ex.raster.pixel_m, 9); // rows run down, northing up
	});

	it('rejects a raster whose byte count does not match its size', () => {
		const ex = load('bathRoom2');
		expect(() => rasterToRgba({ ...ex.raster, width: ex.raster.width + 1 })).toThrow(/bytes/);
	});

	it('falls back to the scanned floor footprint when walls enclose no room', () => {
		const ex = load('bedRoom2');
		const { rooms } = scanToPlan(ex);
		expect(rooms.length).toBeGreaterThan(0);
		const f = ex.floor_footprint;
		const area = (f.max_h1 - f.min_h1) * (f.max_h2 - f.min_h2);
		const fp = rooms.find((r) => r.footprint);
		if (fp) expect(fp.areaM2).toBeCloseTo(area, 3);
	});
});

describe('IFC writer', () => {
	let n = 0;
	const guid = () => ifcGuid(new Uint8Array(16).fill(0).map((_, i) => (i === 15 ? ++n : 0)));

	it('writes a 22 character GUID from the IFC alphabet', () => {
		const g = ifcGuid(new Uint8Array(16).fill(255));
		expect(g).toHaveLength(22);
		expect(g).toMatch(/^[0-9A-Za-z_$]{22}$/);
		expect(g[0]).toBe('3'); // 2 leading bits set
	});

	const build = (name) => {
		const ex = load(name);
		const r = scanToPlan(ex);
		const text = writeIfc({ plan: r.plan, rooms: r.rooms, toWorld: r.toWorld, upAxis: r.upAxis, floorHeight: r.floorHeight, ceilingHeight: r.ceilingHeight, pixelM: ex.raster.pixel_m, name, guid });
		return { text, plan: r.plan, rooms: r.rooms };
	};

	it('emits one IfcWall per wall, one IfcSpace per room, in IFC4', () => {
		const { text, plan, rooms } = build('bathRoom2');
		expect(text).toContain("FILE_SCHEMA(('IFC4'))");
		expect((text.match(/=IFCWALL\(/g) || []).length).toBe(plan.walls.length);
		expect((text.match(/=IFCSPACE\(/g) || []).length).toBe(rooms.length);
		expect(text).toContain('=IFCBUILDINGSTOREY(');
		expect(text.trimEnd().endsWith('END-ISO-10303-21;')).toBe(true);
	});

	it('escapes quotes and non-ASCII in names', () => {
		const ex = load('bathRoom2');
		const r = scanToPlan(ex);
		const text = writeIfc({ plan: r.plan, rooms: [], toWorld: r.toWorld, upAxis: 'z', floorHeight: 0, ceilingHeight: 2.5, pixelM: 0.02, name: "O'Brien Zürich", guid });
		expect(text).toContain("O''Brien Z\\X2\\00FC\\X0\\rich");
	});

	const hasIfcOpenShell = spawnSync('python3', ['-c', 'import ifcopenshell.validate']).status === 0;
	it.skipIf(!hasIfcOpenShell)('opens in IfcOpenShell with a valid schema', () => {
		for (const name of Object.keys(CASES)) {
			const { text, plan } = build(name);
			const file = path.join(os.tmpdir(), `reality-${process.pid}-${name}.ifc`);
			fs.writeFileSync(file, text);
			try {
				const res = spawnSync('python3', ['scripts/reality-validate-ifc.py', file], { encoding: 'utf8' });
				const out = JSON.parse(res.stdout);
				expect(out.issues, name).toEqual([]);
				expect(out.schema).toBe('IFC4');
				expect(out.walls).toBe(plan.walls.length);
				expect(out.spaces).toBeGreaterThan(0);
				expect(res.status).toBe(0);
			} finally {
				fs.rmSync(file, { force: true });
			}
		}
	});
});
