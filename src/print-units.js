// Print size in the unit the buyer thinks in, carried to the server in mm.
//
// Every exporter, the slicer route and Craftcloud speak millimetres; a buyer
// may think in inches. This module is the one place the two meet, so the
// slicer hand-off and the Craftcloud quote panel convert the same way and
// round the same way. Pure functions, no DOM, safe to import anywhere.
//
// The server keeps a tenth of a millimetre (api/slicer/model.js), which is
// finer than any FDM or resin printer resolves and close enough that an inch
// size survives the trip: 2 in is 50.8 mm, not 51.

export const MM_PER_INCH = 25.4;

/**
 * The size limits the server enforces. Mirrors SIZE_LIMITS_MM in
 * api/_lib/print/slicer.js; tests/print-units.test.js fails if they drift.
 */
export const PRINT_SIZE_LIMITS_MM = Object.freeze([5, 500]);

export const PRINT_UNITS = Object.freeze({
	mm: Object.freeze({ id: 'mm', label: 'mm', perUnitMm: 1, decimals: 1 }),
	in: Object.freeze({ id: 'in', label: 'in', perUnitMm: MM_PER_INCH, decimals: 2 }),
});

const TYPED_UNITS = [
	[/^(?:mm|millimet(?:er|re)s?)$/, 'mm', 1],
	[/^(?:cm|centimet(?:er|re)s?)$/, 'mm', 10],
	[/^(?:in|inch|inches|"|'')$/, 'in', MM_PER_INCH],
];

function unitOf(unit) {
	const u = PRINT_UNITS[unit];
	if (!u) throw new RangeError(`unknown length unit "${unit}"; use "mm" or "in"`);
	return u;
}

/** A length in `unit` as millimetres. */
export function toMm(value, unit) {
	return Number(value) * unitOf(unit).perUnitMm;
}

/** Millimetres as a length in `unit`. */
export function fromMm(mm, unit) {
	return Number(mm) / unitOf(unit).perUnitMm;
}

/**
 * Read what a buyer typed into a size field. A unit typed with the number
 * ("2in", '2"', "8 cm") wins over the selected one; a bare number takes the
 * selected unit. A decimal comma reads as a point. Returns null for anything
 * that is not one positive, finite length, so the caller can say so.
 *
 * @returns {{ mm: number, unit: 'mm'|'in' } | null}
 */
export function parseLength(text, selectedUnit = 'mm') {
	unitOf(selectedUnit);
	const m = /^\s*([0-9]+(?:[.,][0-9]+)?|[.,][0-9]+)\s*([a-z"']*)\s*$/i.exec(String(text ?? ''));
	if (!m) return null;
	const value = Number(m[1].replace(',', '.'));
	if (!Number.isFinite(value) || value <= 0) return null;
	const typed = m[2].toLowerCase();
	if (!typed) return { mm: round(toMm(value, selectedUnit), 6), unit: selectedUnit };
	for (const [re, unit, factor] of TYPED_UNITS) {
		if (re.test(typed)) return { mm: round(value * factor, 6), unit };
	}
	return null;
}

/** The size as the URL and the server carry it: millimetres to a tenth. */
export function sizeSegmentMm(mm) {
	return round(Number(mm), 1);
}

/** "50.8 mm", "2 in": a tenth of a mm, a hundredth of an inch, no trailing zeros. */
export function formatLength(mm, unit = 'mm') {
	const u = unitOf(unit);
	return `${round(fromMm(mm, unit), u.decimals)} ${u.label}`;
}

/**
 * Whether a size can be made, and if not, what range can, worded in the unit
 * the buyer used (with millimetres alongside, since that is what the slicer
 * will show them).
 */
export function checkPrintSize(mm, unit = 'mm') {
	const [lo, hi] = PRINT_SIZE_LIMITS_MM;
	const n = Number(mm);
	if (Number.isFinite(n) && n >= lo && n <= hi) return { ok: true, message: '' };
	const range =
		unit === 'mm'
			? `${formatLength(lo, 'mm')} to ${formatLength(hi, 'mm')}`
			: `${formatLength(lo, unit)} to ${formatLength(hi, unit)} (${formatLength(lo, 'mm')} to ${formatLength(hi, 'mm')})`;
	return { ok: false, message: `Pick a size from ${range}.` };
}

function round(n, places) {
	const f = 10 ** places;
	return Math.round(n * f) / f;
}
