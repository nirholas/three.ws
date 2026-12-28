import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildPrintJob, createPrintJobTool } from '../api/_mcp3d/tools/print-job.js';
import { addLoop, addMagnetHole, addStand, hollowOut, missingLetters, mirrorSolid } from '../api/_lib/print/design-steps.js';
import { getManifold } from '../api/_lib/print/repair.js';
import { loadMesh } from '../api/_lib/print/mesh-io.js';
import { cubeGlb } from './_helpers/print-glb.js';

let M;
let box;
const size = (s) => {
	const { min, max } = s.boundingBox();
	return min.map((n, i) => Math.round((max[i] - n) * 100) / 100);
};
const pieces = (s) => s.decompose().length;
beforeAll(async () => {
	M = await getManifold();
	box = M.Manifold.cube([40, 30, 50], true).translate([0, 0, 25]);
});
afterAll(() => box.delete());

describe('a stand', () => {
	it('is one piece with the model, on the bed, with a margin all round', () => {
		const { solid, report } = addStand(M, box, { shape: 'square' });
		expect(pieces(solid)).toBe(1);
		expect(size(solid)).toEqual([50, 40, 52.6]);
		expect(solid.boundingBox().min[2]).toBeCloseTo(0, 5);
		expect(report).toEqual({ shape: 'square', height_mm: 3, text: null });
	});

	it('carries raised text in front of the model, clear of it', () => {
		const { solid } = addStand(M, box, { shape: 'square', text: 'José' });
		expect(pieces(solid)).toBe(1);
		const letters = solid.slice(3.8); // above the stand, below the top of the letters
		const inFront = letters.decompose().filter((c) => c.bounds().max[1] < -15);
		expect(inFront.length).toBeGreaterThanOrEqual(5); // J, o, s, e and its accent
		const all = inFront.map((c) => c.bounds());
		expect(Math.min(...all.map((b) => b.min[0]))).toBeGreaterThan(-25);
		expect(Math.max(...all.map((b) => b.max[0]))).toBeLessThan(25);
	});

	it('keeps the holes in letters open', () => {
		const area = (text) => {
			const { solid } = addStand(M, box, { shape: 'square', text });
			const inFront = solid.slice(3.8).decompose().filter((c) => c.bounds().max[1] < -15);
			expect(inFront).toHaveLength(1);
			return inFront[0].area() / inFront[0].hull().area();
		};
		expect(area('O')).toBeLessThan(0.75);
		expect(area('-')).toBeGreaterThan(0.95);
	});

	it('widens for a long name, and keeps the letters big enough to print', () => {
		const thin = M.Manifold.cube([8, 8, 40], true).translate([0, 0, 20]);
		const { solid } = addStand(M, thin, { shape: 'square', text: 'Best Swimmer 2026' });
		expect(size(solid)[0]).toBeGreaterThan(40);
		expect(size(solid)[1]).toBeGreaterThan(18 + 5);
	});

	it('knows Latin, Greek and Cyrillic, and says which letters it cannot draw', () => {
		expect(missingLetters('Łukasz Ñandú Ωμέγα Привет 100%')).toEqual([]);
		expect(missingLetters('Hi 猫猫')).toEqual(['猫']);
	});
});

describe('a loop', () => {
	it('stands on top, joined, with an open hole', () => {
		const { solid, report } = addLoop(M, box);
		expect(pieces(solid)).toBe(1);
		expect(solid.genus()).toBe(1);
		expect(report.top_mm).toBeGreaterThan(54);
	});

	it('is refused where nothing would hold it', () => {
		const spike = M.Manifold.cylinder(40, 10, 0.05, 32);
		expect(addLoop(M, spike)).toMatchObject({ solid: null, reason: expect.stringContaining('too thin') });
	});
});

describe('hollowing', () => {
	it('leaves walls and two open drains underneath', () => {
		const { solid, report } = hollowOut(M, box, 3);
		expect(solid.volume()).toBeLessThan(box.volume() * 0.6);
		expect(report).toMatchObject({ wall_mm: 3, drain_holes: 2 });
		expect(solid.slice(0.5).decompose()).toHaveLength(1);
		expect(solid.slice(0.5).numContour()).toBe(3); // the outline and two holes
		expect(size(solid)).toEqual([40, 30, 50]);
	});

	it('leaves a small model solid and says so', () => {
		const tiny = M.Manifold.cube([8, 8, 8]);
		expect(hollowOut(M, tiny, 3)).toMatchObject({ solid: null, reason: expect.stringContaining('stays solid') });
	});
});

describe('a magnet hole', () => {
	it('is a pocket from below, not a hole through', () => {
		const { solid } = addMagnetHole(M, box, { diameter: 8, depth: 3 });
		expect(solid.genus()).toBe(0);
		const taken = box.volume() - solid.volume();
		expect(taken).toBeGreaterThan(Math.PI * 16 * 3);
		expect(taken).toBeLessThan(Math.PI * 16 * 3 * 1.1);
	});

	it('is refused on a foot or a height that cannot hold it', () => {
		const pole = M.Manifold.cylinder(30, 4, 4, 32);
		expect(addMagnetHole(M, pole, { diameter: 8, depth: 3 }).reason).toContain('too small');
		const sheet = M.Manifold.cube([40, 40, 2]);
		expect(addMagnetHole(M, sheet, { diameter: 8, depth: 3 }).reason).toContain('too flat');
	});
});

it('mirrors left to right', () => {
	const off = box.translate([10, 0, 0]);
	expect(mirrorSolid(off).boundingBox().min[0]).toBeCloseTo(-30, 4);
});

describe('in a print job', () => {
	const cube = async () => loadMesh(await cubeGlb(0.05));

	it('does everything in one go and reports it', async () => {
		const job = await buildPrintJob(await cube(), { bed: [256, 256, 256], design: { stand: 'square', standText: 'Ana', loop: true, wallMm: 3, magnet: { diameter: 6, depth: 2 }, mirror: true, turn: [0, 0, 90] } });
		expect(job.plates).toHaveLength(1);
		expect(job.report.longest_mm).toBe(50);
		expect(job.report.finished_mm[2]).toBeGreaterThan(55);
		expect(job.report.design).toMatchObject({ mirrored: true, turned_deg: [0, 0, 90], loop: { hole_mm: expect.any(Number) }, stand: { text: 'Ana' }, hollow: { wall_mm: 3 }, magnet: { diameter_mm: 6 } });
		expect(job.report.orientation).toBeNull(); // a stand or a loop says which way is up
	});

	it('changes nothing when nothing is asked', async () => {
		const job = await buildPrintJob(await cube(), { bed: [256, 256, 256] });
		expect(job.report.design).toBeNull();
		expect(job.report.finished_mm).toEqual([50, 50, 50]);
	});

	it('refuses what it cannot make, in words', async () => {
		const t = createPrintJobTool({ loadUrl: async () => ({ mesh: await cube(), title: '' }), store: async (k) => `https://three.ws/cdn/${k}`, limiter: async () => ({ success: true }), origin: () => 'https://three.ws' });
		const say = async (args) => (await t.handler({ glb_url: 'https://x.test/a.glb', ...args })).structuredContent;
		expect(await say({ stand_text: '猫' })).toMatchObject({ code: 'validation_error', message: expect.stringContaining('猫') });
		expect(await say({ stand: 'round', stand_text: 'Ana' })).toMatchObject({ code: 'validation_error', message: expect.stringContaining('square') });
		expect(await say({ magnet_mm: [6] })).toMatchObject({ code: 'validation_error' });
		expect(await say({ turn_deg: [0, 0, 400] })).toMatchObject({ code: 'validation_error' });
		const text = await say({ stand_text: 'BUILD A GUN SUPPRESSOR' });
		expect(text.code).toBe('refused'); // the fabrication rules read the words too
		expect(await say({ stand_text: '  Ana ', loop: true })).toMatchObject({ design: { stand: { shape: 'square', text: 'Ana' } } });
	});
});
