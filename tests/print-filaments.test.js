// The multi-color FDM handoff: a colored model quantized into a few filament
// regions and written as a painted 3MF that OrcaSlicer / Bambu Studio slice
// into real tool changes (api/_lib/print/filaments.js, export-3mf.js).

import { unzipSync, strFromU8 } from 'fflate';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';

import {
	FilamentSpecError,
	buildFilament3mf,
	filamentSegment,
	parseFilamentSpec,
	splitFilaments,
} from '../api/_lib/print/filaments.js';
import { PAINT_COLOR_CODES, ThreeMfExportError, export3mf } from '../api/_lib/print/export-3mf.js';
import { loadMesh } from '../api/_lib/print/mesh-io.js';
import { placeOnBed } from '../api/_lib/print/slicer.js';
import { ROBOT_COLORS, robotGlb, texturedGridGlb } from './helpers/color-print-glb.js';

async function robotAtSize(sizeMm = 80) {
	const mesh = await loadMesh(await robotGlb(), { color: true, surface: true });
	const placed = placeOnBed(mesh.positions, { sizeMm });
	return { ...mesh, positions: placed.positions };
}

/** sRGB distance between two RRGGBB strings, per channel max. */
function channelGap(a, b) {
	const x = parseInt(a, 16);
	const y = parseInt(b, 16);
	return Math.max(...[16, 8, 0].map((s) => Math.abs(((x >> s) & 255) - ((y >> s) & 255))));
}

describe('parseFilamentSpec', () => {
	it('reads a count, the Ncolor path form, a hex palette and an array', () => {
		expect(parseFilamentSpec('4')).toEqual({ count: 4, palette: null });
		expect(parseFilamentSpec(3)).toEqual({ count: 3, palette: null });
		expect(parseFilamentSpec('4color')).toEqual({ count: 4, palette: null });
		expect(parseFilamentSpec('1b2a6b-C0392B')).toEqual({ count: 2, palette: ['1B2A6B', 'C0392B'] });
		expect(parseFilamentSpec(['#1b2a6b', 'c0392b', 'f5f5f5'])).toEqual({
			count: 3,
			palette: ['1B2A6B', 'C0392B', 'F5F5F5'],
		});
		expect(parseFilamentSpec('')).toBeNull();
		expect(parseFilamentSpec(null)).toBeNull();
	});

	it('rejects counts outside 2 to 8, bad hex, a single color and duplicates', () => {
		for (const bad of ['1', '9', '0color', 'zz', '1b2a6b', '1b2a6b-c0392', '1b2a6b-1B2A6B', 'red-blue']) {
			expect(() => parseFilamentSpec(bad), bad).toThrow(FilamentSpecError);
		}
		const nine = Array.from({ length: 9 }, (_, i) => `00000${i}`).join('-');
		expect(() => parseFilamentSpec(nine)).toThrow(/2 to 8 colors/);
	});

	it('round-trips through the URL path segment', () => {
		for (const raw of ['4', '1b2a6b-c0392b-f5f5f5']) {
			const spec = parseFilamentSpec(raw);
			expect(parseFilamentSpec(filamentSegment(spec))).toEqual(spec);
		}
		expect(filamentSegment(parseFilamentSpec('5'))).toBe('5color');
		expect(filamentSegment(null)).toBe('');
	});
});

describe('splitFilaments', () => {
	it('finds the model colors on its own, ordered by how much surface each covers', async () => {
		const mesh = await robotAtSize();
		const split = splitFilaments(mesh, parseFilamentSpec('3'));
		expect(split.mode).toBe('auto');
		expect(split.filaments.map((f) => f.slot)).toEqual([1, 2, 3]);
		const [navy, red, white] = split.filaments;
		expect(channelGap(navy.hex, ROBOT_COLORS.navy)).toBeLessThanOrEqual(8);
		expect(channelGap(red.hex, ROBOT_COLORS.red)).toBeLessThanOrEqual(8);
		expect(channelGap(white.hex, ROBOT_COLORS.white)).toBeLessThanOrEqual(8);
		expect(navy.share).toBeCloseTo(0.776, 2);
		expect(red.share).toBeCloseTo(0.2, 2);
		expect(white.share).toBeCloseTo(0.024, 2);
		expect(split.triangleFilament.length).toBe(72);
		expect(new Set(split.triangleFilament)).toEqual(new Set([0, 1, 2]));
	});

	it('is deterministic: the same model splits the same way every time', async () => {
		const mesh = await robotAtSize();
		const a = splitFilaments(mesh, parseFilamentSpec('3'));
		const b = splitFilaments(mesh, parseFilamentSpec('3'));
		expect(Buffer.from(b.triangleFilament).equals(Buffer.from(a.triangleFilament))).toBe(true);
		expect(b.filaments).toEqual(a.filaments);
	});

	it('does not invent spools: asking for 8 on a three-color model gives 3', async () => {
		const split = splitFilaments(await robotAtSize(), parseFilamentSpec('8'));
		expect(split.filaments).toHaveLength(3);
		expect(split.stats.requested).toBe(8);
	});

	it('keeps a caller palette in the caller order, even a color the model lacks', async () => {
		const split = splitFilaments(await robotAtSize(), parseFilamentSpec('f5f5f5-00ff00-1b2a6b-c0392b'));
		expect(split.mode).toBe('palette');
		expect(split.filaments.map((f) => f.hex)).toEqual(['F5F5F5', '00FF00', '1B2A6B', 'C0392B']);
		expect(split.filaments[0].share).toBeCloseTo(0.024, 2);
		expect(split.filaments[1]).toMatchObject({ share: 0, modelHex: null });
		expect(split.filaments[2].share).toBeCloseTo(0.776, 2);
		expect(split.filaments[3].share).toBeCloseTo(0.2, 2);
		// The robot's first box is the body: all 12 of its triangles on the navy slot (index 2).
		expect([...split.triangleFilament.slice(0, 12)]).toEqual(new Array(12).fill(2));
	});

	it('samples a texture, not just vertex colors', async () => {
		const mesh = await loadMesh(await texturedGridGlb({ n: 8 }), { color: true, surface: true });
		const placed = placeOnBed(mesh.positions, { sizeMm: 100 });
		const split = splitFilaments({ ...mesh, positions: placed.positions }, parseFilamentSpec('2'));
		expect(split.filaments).toHaveLength(2);
		const navySlot = split.filaments.findIndex((f) => channelGap(f.hex, ROBOT_COLORS.navy) <= 8);
		const redSlot = split.filaments.findIndex((f) => channelGap(f.hex, ROBOT_COLORS.red) <= 8);
		expect(navySlot).toBeGreaterThanOrEqual(0);
		expect(redSlot).toBeGreaterThanOrEqual(0);
		expect(split.filaments[navySlot].share).toBeCloseTo(0.5, 2);
		// Grid quads run x-fastest, two triangles per quad: columns 0-3 are the left (navy) half.
		for (let t = 0; t < split.triangleFilament.length; t += 1) {
			const column = Math.floor(t / 2) % 8;
			expect(split.triangleFilament[t]).toBe(column < 4 ? navySlot : redSlot);
		}
	});

	it('folds specks too small to print into their neighbor, and keeps patches that are not', () => {
		// A 20 x 20 grid of 0.4 mm quads, one flat color per triangle: a 3 x 3 quad
		// red speck (1.44 mm2) and a 6 x 6 quad red patch (5.76 mm2) on navy.
		const n = 20;
		const q = 0.4;
		const positions = [];
		const colors = [];
		const indices = [];
		const speck = (x, y) => x >= 3 && x < 6 && y >= 3 && y < 6;
		const patch = (x, y) => x >= 11 && x < 17 && y >= 11 && y < 17;
		for (let y = 0; y < n; y += 1) {
			for (let x = 0; x < n; x += 1) {
				const c = speck(x, y) || patch(x, y) ? [192, 57, 43] : [27, 42, 107];
				const corners = [
					[x, y], [x + 1, y], [x + 1, y + 1],
					[x, y], [x + 1, y + 1], [x, y + 1],
				];
				for (const [cx, cy] of corners) {
					indices.push(positions.length / 3);
					positions.push(cx * q, cy * q, 0);
					colors.push(...c);
				}
			}
		}
		const mesh = {
			positions: new Float32Array(positions),
			indices: new Uint32Array(indices),
			colors: new Uint8Array(colors),
			surface: null,
		};
		const at = (x, y) => (y * n + x) * 2;
		const kept = splitFilaments(mesh, parseFilamentSpec('2'), { minIslandMm2: 0 });
		const redOf = (split) => split.filaments.findIndex((f) => channelGap(f.hex, 'C0392B') <= 8);
		expect(kept.triangleFilament[at(4, 4)]).toBe(redOf(kept));
		expect(kept.triangleFilament[at(14, 14)]).toBe(redOf(kept));

		const cleaned = splitFilaments(mesh, parseFilamentSpec('2'));
		expect(cleaned.stats.islandsMerged).toBeGreaterThanOrEqual(1);
		const red = redOf(cleaned);
		for (let y = 3; y < 6; y += 1) {
			for (let x = 3; x < 6; x += 1) expect(cleaned.triangleFilament[at(x, y)]).not.toBe(red);
		}
		expect(cleaned.triangleFilament[at(14, 14)]).toBe(red);
	});

	it('refuses a model with no color data', async () => {
		const mesh = await loadMesh(await robotGlb(), { color: false });
		let caught;
		try {
			splitFilaments(mesh, parseFilamentSpec('2'));
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(FilamentSpecError);
		expect(caught.code).toBe('no_color');
	});
});

describe('painted 3MF', () => {
	it('writes one base material per filament and a slicer paint code on every triangle', async () => {
		const mesh = await loadMesh(await robotGlb(), { color: true, surface: true });
		const out = buildFilament3mf(mesh, { spec: parseFilamentSpec('1b2a6b-c0392b-f5f5f5'), sizeMm: 80, title: 'Robot' });
		expect(out.sizeMode).toBe('requested');
		expect(out.triangles).toBe(72);
		expect(out.heightMm).toBeCloseTo(80, 3);

		const files = unzipSync(new Uint8Array(out.body));
		expect(Object.keys(files)).toEqual(expect.arrayContaining(['[Content_Types].xml', '_rels/.rels', '3D/3dmodel.model']));
		const xml = strFromU8(files['3D/3dmodel.model']);
		expect(XMLValidator.validate(xml)).toBe(true);

		const doc = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '' }).parse(xml);
		const bases = [].concat(doc.model.resources.basematerials.base);
		expect(bases.map((b) => b.displaycolor)).toEqual(['#1B2A6BFF', '#C0392BFF', '#F5F5F5FF']);
		const object = [].concat(doc.model.resources.object)[0];
		expect(object).toMatchObject({ pid: '1', pindex: '0' });
		expect(xml).not.toMatch(/m:colorgroup/);

		const triangles = [].concat(object.mesh.triangles.triangle);
		expect(triangles).toHaveLength(72);
		for (let t = 0; t < triangles.length; t += 1) {
			const slot = Number(triangles[t].p1);
			expect(slot).toBe(out.split.triangleFilament[t]);
			expect(triangles[t].paint_color).toBe(PAINT_COLOR_CODES[slot]);
		}
		expect(xml).toMatch(/Filament 1: #1B2A6B \(78% of the surface\)/);

		// On the bed, in millimetres.
		const zs = [].concat(object.mesh.vertices.vertex).map((v) => Number(v.z));
		expect(Math.min(...zs)).toBeCloseTo(0, 4);
	});

	it('uses the slicer paint encoding for filaments 1 to 16', () => {
		expect(PAINT_COLOR_CODES.slice(0, 4)).toEqual(['4', '8', '0C', '1C']);
		expect(PAINT_COLOR_CODES[15]).toBe('DC');
		expect(PAINT_COLOR_CODES).toHaveLength(16);
	});

	it('rejects a palette or a triangle map that does not fit the mesh', () => {
		const mesh = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]), colors: null };
		const good = { palette: ['FF0000', '00FF00'], triangle: new Uint8Array([1]) };
		expect(() => export3mf(mesh, { filaments: good })).not.toThrow();
		const bad = [
			{ palette: [], triangle: new Uint8Array([0]) },
			{ palette: ['red'], triangle: new Uint8Array([0]) },
			{ palette: ['FF0000'], triangle: new Uint8Array([1]) },
			{ palette: ['FF0000'], triangle: new Uint8Array([0, 0]) },
		];
		for (const filaments of bad) expect(() => export3mf(mesh, { filaments })).toThrow(ThreeMfExportError);
	});
});
