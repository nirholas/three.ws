// Changes people make to a model before printing it: a stand with a name on it,
// a loop to hang it by, a hollow inside, a hole for a magnet, a mirror copy.
//
// Each step takes a closed Manifold solid in millimetres with Z up and returns a
// new one, so what comes out is still a closed solid. The caller frees them all.
// A step that would not hold (a loop on a hair, a magnet wider than the foot)
// returns no solid and a sentence saying why, instead of a part that breaks.

import { readFileSync } from 'node:fs';
import { ShapeUtils } from 'three';
import { Font } from 'three/addons/loaders/FontLoader.js';
import { hollowSolid } from './repair.js';

export const STANDS = Object.freeze(['round', 'square']);
export const STAND_TEXT_MAX = 40;
export const WALL_MM = Object.freeze([1, 20]);
export const MAGNET_DIAMETER_MM = Object.freeze([2, 30]);
export const MAGNET_DEPTH_MM = Object.freeze([0.5, 15]);

const STAND_HEIGHT_MM = 3;
const STAND_MARGIN_MM = 5;
/** How far a model sinks into its stand, so the two print as one. */
const SINK_MM = 0.4;
const LETTER_RAISE_MM = 1;
const LETTER_MM = Object.freeze([5, 14]); // smallest a 0.4 mm nozzle draws clearly, largest useful
/** Printed holes come out small; this much is added all round. */
const HOLE_CLEARANCE_MM = 0.15;
const ROOF_MM = 1;

const SEGMENTS = 64;

/** Height of a capital, as a share of the font size. */
const CAPITAL = 0.698;

// Outlines of IBM Plex Sans SemiBold (OFL 1.1, ../fonts/IBMPlex-OFL.txt), made by
// scripts/print-letters.py: Latin, Greek and Cyrillic.
let font = null;
const letters = () => (font ??= new Font(JSON.parse(readFileSync(new URL('./letters.json', import.meta.url), 'utf8'))));

/** Letters of `text` this font cannot draw. */
export function missingLetters(text) {
	const { glyphs } = letters().data;
	return [...new Set([...text])].filter((c) => !Object.hasOwn(glyphs, c));
}

const sizeOf = (solid) => {
	const { min, max } = solid.boundingBox();
	return { min, max, x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] };
};

const facing = (ring, clockwise) => (ShapeUtils.isClockWise(ring) === clockwise ? ring : ring.toReversed()).map((p) => [p.x, p.y]);

/** Raised lettering centred on the origin, standing on Z = 0. Capitals are `heightMm` tall. */
function lettering(wasm, text, heightMm, maxWidthMm) {
	const contours = letters()
		.generateShapes(text, 10)
		.flatMap((shape) => {
			const { shape: outline, holes } = shape.extractPoints(6);
			// Manifold fills what runs counter-clockwise and cuts out what runs clockwise.
			return [facing(outline, false), ...holes.map((ring) => facing(ring, true))];
		});
	const flat = new wasm.CrossSection(contours);
	const box = flat.bounds();
	const [w, h] = [box.max[0] - box.min[0], box.max[1] - box.min[1]];
	const k = Math.min(heightMm / (10 * CAPITAL), maxWidthMm / w);
	const placed = flat.translate([-(box.min[0] + box.max[0]) / 2, -(box.min[1] + box.max[1]) / 2]).scale(k);
	const solid = placed.extrude(LETTER_RAISE_MM + SINK_MM);
	flat.delete();
	placed.delete();
	return { solid, width: w * k, height: h * k };
}

/** Turn by degrees around X, then Y, then Z, and rest on the bed. */
export function turnSolid(solid, degrees) {
	const turned = solid.rotate(degrees);
	const seated = turned.translate([0, 0, -turned.boundingBox().min[2]]);
	turned.delete();
	return seated;
}

export const mirrorSolid = (solid) => solid.mirror([1, 0, 0]);

/**
 * Put the model on a stand that is part of the print. With text, the stand
 * reaches forward to carry it in raised letters.
 *
 * @returns {{ solid: object, report: { shape: string, height_mm: number, text: string | null } }}
 */
export function addStand(wasm, solid, { shape = 'square', text = null } = {}) {
	const box = sizeOf(solid);
	const [cx, cy] = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2];
	const pieces = [];
	const keep = (s) => (pieces.push(s), s);
	try {
		let base;
		let words = null;
		if (shape === 'round') {
			const radius = Math.hypot(box.x, box.y) / 2 + STAND_MARGIN_MM / 2;
			base = keep(keep(wasm.Manifold.cylinder(STAND_HEIGHT_MM, radius, radius, SEGMENTS * 2)).translate([cx, cy, 0]));
		} else {
			let width = box.x + 2 * STAND_MARGIN_MM;
			let strip = 0;
			if (text) {
				// Wide enough to read: a long name on a narrow model widens the stand.
				const wanted = Math.min(LETTER_MM[1], Math.max(LETTER_MM[0], width * 0.16));
				const natural = lettering(wasm, text, wanted, Infinity);
				natural.solid.delete();
				const room = Math.max(width - 2 * STAND_MARGIN_MM, (natural.width * LETTER_MM[0]) / wanted);
				words = lettering(wasm, text, wanted, room);
				keep(words.solid);
				width = Math.max(width, words.width + 2 * STAND_MARGIN_MM);
				strip = words.height + STAND_MARGIN_MM;
			}
			const depth = box.y + 2 * STAND_MARGIN_MM + strip;
			const corner = Math.min(STAND_MARGIN_MM, width / 4, depth / 4);
			const outline = keep(keep(wasm.CrossSection.square([width - 2 * corner, depth - 2 * corner], true)).offset(corner, 'Round', 2, SEGMENTS));
			base = keep(keep(outline.extrude(STAND_HEIGHT_MM)).translate([cx, cy - strip / 2, 0]));
			if (words) {
				const y = box.min[1] - STAND_MARGIN_MM - words.height / 2;
				words = keep(words.solid.translate([cx, y, STAND_HEIGHT_MM - SINK_MM]));
			}
		}
		const raised = keep(solid.translate([0, 0, STAND_HEIGHT_MM - SINK_MM - box.min[2]]));
		return {
			solid: wasm.Manifold.union([base, raised, ...(words ? [words] : [])]),
			report: { shape, height_mm: STAND_HEIGHT_MM, text },
		};
	} finally {
		for (const s of pieces) s.delete();
	}
}

/**
 * Stand a ring on the highest point, for a key ring, an ornament or an earring.
 * It sinks until enough plastic holds it.
 *
 * @returns {{ solid: object | null, report: { hole_mm: number, top_mm: number } | null, reason: string | null }}
 */
export function addLoop(wasm, solid) {
	const box = sizeOf(solid);
	const hole = Math.min(5, Math.max(3, Math.max(box.x, box.y, box.z) * 0.06));
	const rim = Math.max(1.8, hole * 0.45);
	const outer = hole / 2 + rim;
	const thick = Math.max(2.4, rim);
	// Enough to hang from: about the cross-section of the rim itself, a rim deep.
	const enough = rim * thick * rim;
	const flat = wasm.Manifold.cylinder(thick, outer, outer, SEGMENTS, true);
	const punch = wasm.Manifold.cylinder(thick * 2, hole / 2, hole / 2, SEGMENTS, true);
	const lying = flat.subtract(punch);
	const ring = lying.rotate([90, 0, 0]);
	for (const s of [flat, punch, lying]) s.delete();
	try {
		// Never so deep that the hole itself disappears into the model.
		for (let sink = rim * 0.5; sink <= rim + 1e-6; sink += rim * 0.25) {
			const at = topPoint(solid, box.max[2] - Math.max(sink * 0.6, 0.2));
			if (!at) continue;
			const placed = ring.translate([at[0], at[1], box.max[2] - sink + outer]);
			const shared = solid.intersect(placed);
			const held = shared.volume();
			shared.delete();
			if (held < enough * 0.35) {
				placed.delete();
				continue;
			}
			const joined = solid.add(placed);
			placed.delete();
			return { solid: joined, report: { hole_mm: round(hole), top_mm: round(joined.boundingBox().max[2]) }, reason: null };
		}
		return { solid: null, report: null, reason: 'The top of this model is too thin to hold a loop, so none was added.' };
	} finally {
		ring.delete();
	}
}

/** Middle of the largest patch of plastic at height `z`. */
function topPoint(solid, z) {
	const cut = solid.slice(z);
	const patches = cut.decompose();
	cut.delete();
	let best = null;
	for (const p of patches) {
		if (!best || p.area() > best.area()) best = p;
	}
	const box = best?.bounds();
	const at = box && best.area() > 0.5 ? [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2] : null;
	for (const p of patches) p.delete();
	return at;
}

/**
 * Empty the inside, leaving walls of `wallMm` and two drain holes underneath.
 * For resin, where a solid model wastes material; a filament printer's infill
 * already does this.
 */
export function hollowOut(wasm, solid, wallMm) {
	// hollowSolid drains through its lowest Y face, ours is Z.
	const yUp = solid.rotate([-90, 0, 0]);
	const made = hollowSolid(wasm, yUp, { wallThickness: wallMm });
	if (!made.hollowed) {
		yUp.delete();
		return { solid: null, report: null, reason: `This model is too small or too thin for ${wallMm} mm walls, so it stays solid.` };
	}
	const zUp = made.solid.rotate([90, 0, 0]);
	const { solidVolume, hollowVolume, drainHoles, drainRadius } = made.metrics;
	made.solid.delete();
	yUp.delete();
	return {
		solid: zUp,
		report: { wall_mm: wallMm, drain_holes: drainHoles, drain_mm: round(drainRadius * 2), saved_cm3: round((solidVolume - hollowVolume) / 1000) },
		reason: null,
	};
}

/** A pocket for a magnet in the middle of the foot, open at the bottom. */
export function addMagnetHole(wasm, solid, { diameter, depth }) {
	const box = sizeOf(solid);
	const refuse = (reason) => ({ solid: null, report: null, reason });
	if (box.z < depth + ROOF_MM) return refuse(`This model is too flat for a ${depth} mm deep magnet hole, so none was made.`);
	const radius = diameter / 2 + HOLE_CLEARANCE_MM;
	const at = topPoint(solid, box.min[2] + 0.05);
	if (!at) return refuse('This model barely touches the bed, so there is no room for a magnet hole.');
	const wall = wasm.Manifold.cylinder(depth + ROOF_MM, radius + ROOF_MM, radius + ROOF_MM, SEGMENTS).translate([at[0], at[1], box.min[2]]);
	const around = solid.intersect(wall);
	const whole = around.volume() / wall.volume();
	around.delete();
	wall.delete();
	if (whole < 0.985) return refuse(`The bottom of this model is too small for a ${diameter} mm magnet, so no hole was made. A stand gives it room.`);
	const pocket = wasm.Manifold.cylinder(depth + 1, radius, radius, SEGMENTS).translate([at[0], at[1], box.min[2] - 1]);
	const drilled = solid.subtract(pocket);
	pocket.delete();
	return { solid: drilled, report: { diameter_mm: diameter, depth_mm: depth }, reason: null };
}

const round = (n) => Math.round(n * 100) / 100;
