import { describe, expect, it } from 'vitest';

import { buildPrintJob, createPrintJobTool } from '../api/_mcp3d/tools/print-job.js';
import { loadMesh } from '../api/_lib/print/mesh-io.js';
import { readStlHeader } from '../api/_lib/print/export-stl.js';
import { cubeGlb, openBoxGlb } from './_helpers/print-glb.js';

const ORIGIN = 'https://three.ws';
const ID = '3f6a2c1e-8b47-4d09-a1c5-9e72d04b6f13';
const BED = [256, 256, 256];
const cube = async (size) => loadMesh(await cubeGlb(size));

function stlBounds(stl) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let o = 84; o < stl.length; o += 50)
		for (let v = 0; v < 3; v += 1)
			for (let a = 0; a < 3; a += 1) {
				const n = stl.readFloatLE(o + 12 + v * 12 + a * 4);
				min[a] = Math.min(min[a], n);
				max[a] = Math.max(max[a], n);
			}
	return { min, max };
}

function tool({ title = 'a small robot', size = 0.05, ...over } = {}) {
	const stored = new Map();
	const calls = [];
	const load = (kind) => async (ref) => (calls.push([kind, ref]), { mesh: await cube(size), title: kind === 'creation' ? title : '' });
	const t = createPrintJobTool({
		loadCreation: load('creation'),
		loadUrl: load('url'),
		store: async (key, body) => (stored.set(key, body), `${ORIGIN}/cdn/${key}`),
		limiter: async () => ({ success: true }),
		origin: () => ORIGIN,
		...over,
	});
	return { t, stored, calls };
}

describe('buildPrintJob', () => {
	it('puts a small model on one plate, on the bed, uncut', async () => {
		const job = await buildPrintJob(await cube(0.05), { bed: BED });
		expect(job.plates).toHaveLength(1);
		expect(job.report).toMatchObject({ longest_mm: 50, cuts: { x: 0, y: 0, z: 0 }, volume_cm3: 125, dowels: [] });
		const { min, max } = stlBounds(job.plates[0].stl);
		expect(min[2]).toBeCloseTo(0, 4);
		expect(max[2]).toBeCloseTo(50, 3);
		expect((min[0] + max[0]) / 2).toBeCloseTo(123, 3);
	});

	it('cuts a 400 mm model for a 256 mm printer, dowels included, every plate inside the bed', async () => {
		const job = await buildPrintJob(await cube(0.05), { bed: BED, sizeMm: 400 });
		expect(job.report.cuts).toEqual({ x: 1, y: 1, z: 1 });
		expect(job.parts.filter((p) => p.name.startsWith('part-'))).toHaveLength(8);
		expect(job.parts.filter((p) => p.name.startsWith('dowel-'))).toHaveLength(24);
		expect(job.report.warnings).toEqual([]);
		for (const plate of job.plates) {
			const { min, max } = stlBounds(plate.stl);
			expect(min[2]).toBeCloseTo(0, 3);
			[0, 1].forEach((a) => {
				expect(min[a]).toBeGreaterThanOrEqual(-1e-3);
				expect(max[a]).toBeLessThanOrEqual(246.001);
			});
			expect(max[2]).toBeLessThanOrEqual(256);
			const h = readStlHeader(plate.stl);
			expect(h.actualBytes).toBe(h.expectedBytes);
		}
	});

	// openBoxGlb leaves two adjacent faces off, so its rim bends around an edge
	// and the centroid patch cuts the corner: 7/9 of the full cube.
	it('closes an open model first', async () => {
		const job = await buildPrintJob(await loadMesh(await openBoxGlb(0.05)), { bed: BED });
		expect(job.report.repair).toBe('topology');
		expect(job.report.volume_cm3).toBeCloseTo((125 * 7) / 9, 1);
	});
});

describe('prepare_print_job', () => {
	it('prints a library listing only for someone allowed its file, and keeps paid plates private', async () => {
		const loadListing = async (_id, userId) => (userId === 'buyer' ? { mesh: await cube(0.05), title: 'vase', isPrivate: true } : null);
		const storePrivate = async (key) => `https://private.test/${key}`;
		const { t, stored } = tool({ loadListing, storePrivate });
		const denied = await t.handler({ listing_id: ID }, { rateKey: 'ip' });
		expect(denied.structuredContent.code).toBe('listing_not_available');
		const ok = await t.handler({ listing_id: ID }, { userId: 'buyer' });
		expect(ok.structuredContent.plates[0].stl_url).toMatch(/^https:\/\/private\.test\//);
		expect(stored.size).toBe(0);
	});

	it('stores an STL and a 3MF per plate and links each slicer to the one it opens', async () => {
		const { t, stored } = tool();
		const out = await t.handler({ creation_id: ID.toUpperCase(), size_mm: 300, printer: 'bambu-a1-mini' }, { userId: 'u' });
		expect(out.isError).toBeUndefined();
		const s = out.structuredContent;
		expect(s.printer).toBe('Bambu Lab A1 mini');
		expect(stored.size).toBe(2 * s.plates.length);
		s.plates.forEach((p, i) => {
			expect(p.stl_url).toMatch(new RegExp(`/print/job/[0-9a-f]{32}/plate-${i + 1}\\.stl$`));
			expect(p.threemf_url).toBe(p.stl_url.replace(/stl$/, '3mf'));
			expect(p.slicer_links.bambu_studio).toBe(`bambustudio://open?file=${encodeURIComponent(p.threemf_url)}`);
			expect(p.slicer_links.orcaslicer).toBe(`orcaslicer://open?file=${encodeURIComponent(p.stl_url)}`);
		});
		const again = await t.handler({ creation_id: ID, size_mm: 300, printer: 'bambu-a1-mini' }, {});
		expect(again.structuredContent.plates[0].stl_url).toBe(s.plates[0].stl_url);
	});

	it('refuses what the fabrication rules refuse, also when asked by this site\'s own GLB URL', async () => {
		for (const args of [{ creation_id: ID }, { glb_url: `${ORIGIN}/cdn/forge/${ID}.glb` }]) {
			const { t, stored } = tool({ title: 'AR-15 lower receiver' });
			const out = await t.handler(args, {});
			expect(out.structuredContent.code).toBe('refused');
			expect(out.structuredContent.policy_url).toBeTruthy();
			expect(stored.size).toBe(0);
		}
	});

	it('prints a free library object by id, and names one that does not exist', async () => {
		const loadLibrary = async (id) => (id === 'object:vase' ? { mesh: await cube(0.05), title: 'Vase' } : null);
		const ok = await tool({ loadLibrary }).t.handler({ catalog_id: 'object:vase' }, {});
		expect(ok.structuredContent.plates).toHaveLength(1);
		const none = await tool({ loadLibrary }).t.handler({ catalog_id: 'object:nope' }, {});
		expect(none.structuredContent.code).toBe('catalog_item_not_found');
	});

	it('rejects bad input before loading anything', async () => {
		const { t, calls } = tool();
		for (const args of [
			{},
			{ creation_id: ID, glb_url: 'https://a.example/x.glb' },
			{ creation_id: 'nope' },
			{ creation_id: ID, catalog_id: 'object:vase' },
			{ creation_id: ID, size_mm: 4 },
			{ creation_id: ID, size_mm: '100' },
			{ creation_id: ID, printer: 'constructor' },
			{ creation_id: ID, printer: 'bambu-a1', bed_mm: [200, 200, 200] },
			{ creation_id: ID, bed_mm: [200, 200] },
			{ creation_id: ID, bed_mm: [200, null, 200] },
			{ creation_id: ID, flat_base_mm: 11 },
			{ creation_id: ID, orient: 'no' },
		]) {
			const out = await t.handler(args, {});
			expect(out.structuredContent.code, JSON.stringify(args)).toBe('validation_error');
		}
		expect(calls).toEqual([]);
	});

	it('reports too many parts, a missing creation and the rate limit by name', async () => {
		const many = await tool().t.handler({ creation_id: ID, size_mm: 1500, bed_mm: [100, 100, 100] }, {});
		expect(many.structuredContent.code).toBe('too_many_parts');
		const missing = await tool({ loadCreation: async () => null }).t.handler({ creation_id: ID }, {});
		expect(missing.structuredContent.code).toBe('creation_not_found');
		const limited = await tool({ limiter: async () => ({ success: false, reset: Date.now() + 9000 }) }).t.handler({ creation_id: ID }, {});
		expect(limited.structuredContent.code).toBe('rate_limited');
	});
});
