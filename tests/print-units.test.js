// Print size in the unit the buyer thinks in.
//
// A slicer, Craftcloud and every exporter here speak millimetres, and many
// buyers measure in inches. The conversion is one constant, but the edges are
// where a size goes wrong in front of a buyer: a 2 in figure rounded to 51 mm
// in the URL, "2,5" read as 25, a 0.1 in request that no printer can make
// sailing through to a server error. Each is pinned here, and the price check
// runs the real quote engine so "the volume and price follow the size" is
// measured, not asserted.

import { describe, expect, it } from 'vitest';

import {
	MM_PER_INCH,
	PRINT_SIZE_LIMITS_MM,
	checkPrintSize,
	formatLength,
	fromMm,
	parseLength,
	sizeSegmentMm,
	toMm,
} from '../src/print-units.js';
import { SIZE_LIMITS_MM } from '../api/_lib/print/slicer.js';
import { quotePrint } from '../api/_lib/print/quote.js';
import { slicerModelUrl } from '../src/slicer-handoff.js';

const ID = '5b1e8c21-6516-4741-ab2b-1efc838c0cdc';

describe('mm and inch conversion', () => {
	it('uses the exact international inch', () => {
		expect(MM_PER_INCH).toBe(25.4);
		expect(toMm(1, 'in')).toBe(25.4);
		expect(toMm(2.5, 'in')).toBeCloseTo(63.5, 10);
		expect(toMm(80, 'mm')).toBe(80);
		expect(fromMm(254, 'in')).toBeCloseTo(10, 10);
		expect(fromMm(80, 'mm')).toBe(80);
	});

	it('round-trips without drift', () => {
		for (const v of [0.2, 1, 1.75, 3.3, 7.874, 19.68]) expect(fromMm(toMm(v, 'in'), 'in')).toBeCloseTo(v, 12);
	});

	it('refuses a unit it does not know instead of guessing', () => {
		expect(() => toMm(1, 'cm')).toThrow(RangeError);
		expect(() => fromMm(1, 'ft')).toThrow(RangeError);
	});
});

describe('parseLength', () => {
	it('reads a bare number in the selected unit', () => {
		expect(parseLength('50', 'mm')).toEqual({ mm: 50, unit: 'mm' });
		expect(parseLength('2', 'in')).toEqual({ mm: 50.8, unit: 'in' });
	});

	it('honours a unit typed with the number, whatever is selected', () => {
		expect(parseLength('2in', 'mm')).toEqual({ mm: 50.8, unit: 'in' });
		expect(parseLength('2 "', 'mm')).toEqual({ mm: 50.8, unit: 'in' });
		expect(parseLength('2.5 inches', 'mm')).toEqual({ mm: 63.5, unit: 'in' });
		expect(parseLength('80 mm', 'in')).toEqual({ mm: 80, unit: 'mm' });
		expect(parseLength('8 cm', 'in')).toEqual({ mm: 80, unit: 'mm' });
	});

	it('reads a decimal comma as a decimal point', () => {
		expect(parseLength('2,5', 'in')).toEqual({ mm: 63.5, unit: 'in' });
	});

	it('returns null for anything that is not one positive length', () => {
		for (const bad of ['', '   ', 'abc', '-5', '0', '2 3', '1/2', 'Infinity', 'NaN', '5 parsecs']) {
			expect(parseLength(bad, 'mm'), bad).toBeNull();
		}
	});
});

describe('the size the URL and the server carry', () => {
	it('keeps a tenth of a millimetre, so an inch size is not rounded to the nearest mm', () => {
		expect(sizeSegmentMm(toMm(2, 'in'))).toBe(50.8);
		expect(sizeSegmentMm(toMm(3.3, 'in'))).toBe(83.8);
		expect(sizeSegmentMm(80)).toBe(80);
		expect(slicerModelUrl('https://three.ws', ID, { sizeMm: toMm(2, 'in') })).toBe(
			`https://three.ws/api/slicer/${ID}/50.8mm/model.stl`,
		);
	});

	it('shares its limits with the server', () => {
		expect(PRINT_SIZE_LIMITS_MM).toEqual(SIZE_LIMITS_MM);
	});

	it('explains an out-of-range size in the unit the buyer used', () => {
		expect(checkPrintSize(50.8).ok).toBe(true);
		const tiny = checkPrintSize(toMm(0.1, 'in'), 'in');
		expect(tiny.ok).toBe(false);
		expect(tiny.message).toBe('Pick a size from 0.2 in to 19.69 in (5 mm to 500 mm).');
		const huge = checkPrintSize(600, 'mm');
		expect(huge.ok).toBe(false);
		expect(huge.message).toBe('Pick a size from 5 mm to 500 mm.');
		expect(checkPrintSize(Number.NaN).ok).toBe(false);
	});
});

describe('formatLength', () => {
	it('prints millimetres to a tenth and inches to a hundredth, without trailing zeros', () => {
		expect(formatLength(80, 'mm')).toBe('80 mm');
		expect(formatLength(50.8, 'mm')).toBe('50.8 mm');
		expect(formatLength(50.8, 'in')).toBe('2 in');
		expect(formatLength(83.82, 'in')).toBe('3.3 in');
		expect(formatLength(100, 'in')).toBe('3.94 in');
	});
});

describe('the price follows the size', () => {
	const report = {
		version: 1,
		bbox_mm: { x: 40, y: 50.8, z: 30, diagonal: 70 },
		volume_cm3: 20,
		surface_area_cm2: 60,
		min_wall_mm: 3,
		triangles: 5000,
	};

	it('quotes eight times the material at twice the height, whichever unit picked it', () => {
		const one = quotePrint({ report, materialId: 'nylon-sls', targetHeightMm: toMm(2, 'in'), country: 'US' });
		const two = quotePrint({ report, materialId: 'nylon-sls', targetHeightMm: toMm(4, 'in'), country: 'US' });
		expect(one.ok, JSON.stringify(one.rejection)).toBe(true);
		expect(two.ok, JSON.stringify(two.rejection)).toBe(true);
		const vol = (q) => q.quote.lines.find((l) => l.id === 'material').volumeCm3;
		expect(vol(one)).toBeCloseTo(20, 3);
		expect(vol(two)).toBeCloseTo(160, 3);
		expect(two.quote.total).toBeGreaterThan(one.quote.total);
	});
});
