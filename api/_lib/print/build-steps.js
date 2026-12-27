// The steps between "a closed solid" and "press print": which way up, a flat
// foot, cut to fit the printer, and arranged on plates.
//
// repair.js makes a mesh printable in principle. These steps make it printable
// on a particular machine:
//
//   orientForPrint  pick the side to print on, by the supports it would need
//   flattenBase     shave a sliver off the bottom so the first layer can grip
//   cutToFit        slice an oversized model into parts, with dowel holes that
//                   line the parts up again when they are glued
//   layoutPlates    place every part on as few build plates as possible
//
// Units: everything here is Z-up millimetres, the output of slicer.js
// placeOnBed(). Inputs are indexed soups or Manifold solids. A function that
// returns solids hands their ownership to the caller, who must delete() them.
//
// Every choice is deterministic: the same solid and options give the same parts
// in the same order, so a content-addressed file never drifts.

import { boundsOf } from './mesh-io.js';

const RAD = Math.PI / 180;

/** Steeper than this from vertical and a layer has too little under it. */
export const OVERHANG_DEG = 45;
/** Dowel diameters to try, largest first: a fat dowel is easier to print and glue. */
export const DOWEL_DIAMETERS_MM = Object.freeze([8, 6, 5, 4, 3]);
/** Gap added around the dowel, per side. Loose enough for a 0.4 mm nozzle. */
export const DOWEL_CLEARANCE_MM = 0.15;
/** Material that must remain around a dowel hole on every side. */
export const DOWEL_WALL_MM = 1.2;
export const MAX_PARTS = 64;
/** A cut can shave off specks no printer can make; below this they are dropped and counted. */
const SPECK_MM3 = 0.5;
// Facets this close to the lowest point, and this level, are touching the bed.
const BED_TOUCH_MM = 0.15;
const BED_LEVEL_COS = Math.cos(3 * RAD);
const MAX_ORIENT_FACETS = 60_000;

export class BuildStepError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'BuildStepError';
		this.code = code;
	}
}

const round = (n, places = 1) => Number(n.toFixed(places));

// ── Orientation ─────────────────────────────────────────────────────────────

/** Unit normal, area and centroid of every facet, strided down past the cap. */
function facetsOf(positions, indices) {
	const total = indices.length / 3;
	const stride = Math.max(1, Math.ceil(total / MAX_ORIENT_FACETS));
	const rows = [];
	for (let t = 0; t < total; t += stride) {
		const a = indices[t * 3] * 3;
		const b = indices[t * 3 + 1] * 3;
		const c = indices[t * 3 + 2] * 3;
		const ux = positions[b] - positions[a];
		const uy = positions[b + 1] - positions[a + 1];
		const uz = positions[b + 2] - positions[a + 2];
		const vx = positions[c] - positions[a];
		const vy = positions[c + 1] - positions[a + 1];
		const vz = positions[c + 2] - positions[a + 2];
		const nx = uy * vz - uz * vy;
		const ny = uz * vx - ux * vz;
		const nz = ux * vy - uy * vx;
		const len = Math.hypot(nx, ny, nz);
		if (!(len > 0)) continue;
		rows.push([
			nx / len,
			ny / len,
			nz / len,
			(len / 2) * stride,
			(positions[a] + positions[b] + positions[c]) / 3,
			(positions[a + 1] + positions[b + 1] + positions[c + 1]) / 3,
			(positions[a + 2] + positions[b + 2] + positions[c + 2]) / 3,
		]);
	}
	return { rows, sampled: stride > 1 };
}

/** Directions worth trying as "down": the 26 compass directions plus the largest flat sides. */
function downCandidates(rows) {
	const out = [[0, 0, -1]];
	const add = (x, y, z) => {
		const l = Math.hypot(x, y, z);
		const d = [x / l, y / l, z / l];
		if (!out.some((o) => o[0] * d[0] + o[1] * d[1] + o[2] * d[2] > 0.9995)) out.push(d);
	};
	for (let x = -1; x <= 1; x += 1)
		for (let y = -1; y <= 1; y += 1) for (let z = -1; z <= 1; z += 1) if (x || y || z) add(x, y, z);

	// Area per facing, binned to about 3 degrees. A part's own flat faces are
	// the sides a person would lay it on.
	const bins = new Map();
	for (const [nx, ny, nz, area] of rows) {
		const key = `${Math.round(nx * 20)},${Math.round(ny * 20)},${Math.round(nz * 20)}`;
		const bin = bins.get(key) || [0, 0, 0, 0];
		bin[0] += nx * area;
		bin[1] += ny * area;
		bin[2] += nz * area;
		bin[3] += area;
		bins.set(key, bin);
	}
	[...bins.values()]
		.sort((a, b) => b[3] - a[3])
		.slice(0, 24)
		.forEach(([x, y, z]) => (x || y || z) && add(x, y, z));
	return out;
}

/** What printing with `down` against the bed would cost. */
function measureDown(down, positions, rows, overhangCos) {
	const [dx, dy, dz] = down;
	let low = -Infinity;
	let high = Infinity;
	for (let i = 0; i < positions.length; i += 3) {
		const depth = positions[i] * dx + positions[i + 1] * dy + positions[i + 2] * dz;
		if (depth > low) low = depth;
		if (depth < high) high = depth;
	}
	let contact = 0;
	let overhang = 0;
	let support = 0;
	for (const [nx, ny, nz, area, cx, cy, cz] of rows) {
		const facing = nx * dx + ny * dy + nz * dz;
		if (facing <= overhangCos) continue;
		const above = low - (cx * dx + cy * dy + cz * dz);
		if (above < BED_TOUCH_MM && facing > BED_LEVEL_COS) {
			contact += area;
			continue;
		}
		overhang += area;
		// A column straight down to the bed. Real supports may land on the model
		// first, so this is an upper bound: right for ranking, not for billing.
		support += area * facing * above;
	}
	return { down, height: low - high, contact, overhang, support };
}

/** Row-major rotation taking unit vector `down` to -Z by the shortest turn. */
function rotationToBed([x, y, z]) {
	const c = -z;
	if (c > 1 - 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
	if (c < -1 + 1e-12) return [1, 0, 0, 0, -1, 0, 0, 0, -1];
	// Axis = down x (0,0,-1) = (-y, x, 0); Rodrigues with a unit down vector.
	const ax = -y;
	const ay = x;
	const k = 1 / (1 + c);
	return [
		c + ax * ax * k, ax * ay * k, ay,
		ax * ay * k, c + ay * ay * k, -ax,
		-ay, ax, c,
	];
}

/** Rotate, then rest on Z = 0 and centre in XY. */
function applyRotation(positions, m) {
	const out = new Float64Array(positions.length);
	for (let i = 0; i < positions.length; i += 3) {
		const x = positions[i];
		const y = positions[i + 1];
		const z = positions[i + 2];
		out[i] = m[0] * x + m[1] * y + m[2] * z;
		out[i + 1] = m[3] * x + m[4] * y + m[5] * z;
		out[i + 2] = m[6] * x + m[7] * y + m[8] * z;
	}
	const b = boundsOf(out);
	for (let i = 0; i < out.length; i += 3) {
		out[i] -= b.center[0];
		out[i + 1] -= b.center[1];
		out[i + 2] -= b.min[2];
	}
	return out;
}

const publicMeasure = (m) => ({
	height_mm: round(m.height),
	bed_contact_mm2: round(m.contact),
	overhang_mm2: round(m.overhang),
	support_cm3_max: round(m.support / 1000, 2),
});

/**
 * Turn the model onto the side that needs the least support.
 *
 * Cost, in one currency (mm3): the support columns, plus a tenth of the box the
 * print occupies for a tall print's extra time, plus the same again when the
 * part would stand on less than 2% of its footprint and tip. The pose the
 * author chose is kept unless another one is at least 10% cheaper.
 */
export function orientForPrint(positions, indices, { overhangDeg = OVERHANG_DEG } = {}) {
	const { rows, sampled } = facetsOf(positions, indices);
	const box = boundsOf(positions);
	if (!rows.length || !box) throw new BuildStepError('no_geometry', 'The model has no surface to orient.');
	const spread = Math.cbrt(Math.max(box.size[0] * box.size[1] * box.size[2], 1e-9));
	const footprint = spread * spread;
	const cost = (m) =>
		m.support + 0.1 * footprint * m.height + (m.contact < 0.02 * footprint ? 0.1 * footprint * m.height : 0);

	const overhangCos = Math.sin(overhangDeg * RAD) + 1e-6;
	const measured = downCandidates(rows).map((d) => measureDown(d, positions, rows, overhangCos));
	const asAuthored = measured[0];
	let best = asAuthored;
	for (const m of measured) if (cost(m) < cost(best)) best = m;
	if (cost(best) > 0.9 * cost(asAuthored)) best = asAuthored;

	const matrix = rotationToBed(best.down);
	return {
		positions: applyRotation(positions, matrix),
		matrix,
		turned: best !== asAuthored,
		candidates: measured.length,
		sampled,
		before: publicMeasure(asAuthored),
		after: publicMeasure(best),
	};
}

// ── Flat base ───────────────────────────────────────────────────────────────

/**
 * Shave `depthMm` off the bottom, so a rounded foot becomes a flat one, and set
 * the result back on the bed. Returns the same solid when there is nothing left.
 */
export function flattenBase(solid, depthMm) {
	const box = solid.boundingBox();
	const height = box.max[2] - box.min[2];
	if (!(depthMm > 0)) return { solid, depthMm: 0, contactMm2: null };
	if (depthMm >= height / 2) {
		throw new BuildStepError('base_too_deep', `Cutting ${depthMm} mm off the base would remove most of a ${round(height)} mm tall model.`);
	}
	const at = box.min[2] + depthMm;
	const trimmed = solid.trimByPlane([0, 0, 1], at);
	const seated = trimmed.translate([0, 0, -at]);
	trimmed.delete();
	const foot = seated.slice(1e-4);
	const contactMm2 = round(foot.area());
	foot.delete();
	return { solid: seated, depthMm, contactMm2 };
}

// ── Cut to fit ──────────────────────────────────────────────────────────────

/** Even cut positions so no piece is longer than `limit`. */
function cutsAlong(min, max, limit) {
	const pieces = Math.max(1, Math.ceil((max - min) / limit - 1e-6));
	return Array.from({ length: pieces - 1 }, (_, i) => min + ((max - min) * (i + 1)) / pieces);
}

const AXIS = [
	{ name: 'x', normal: [1, 0, 0] },
	{ name: 'y', normal: [0, 1, 0] },
	{ name: 'z', normal: [0, 0, 1] },
];

/** A cylinder of `length` centred on `at`, along axis `a`. */
function rod(wasm, a, at, radius, length) {
	const upright = wasm.Manifold.cylinder(length, radius, radius, 32, true);
	const turned = a === 0 ? upright.rotate([0, 90, 0]) : a === 1 ? upright.rotate([90, 0, 0]) : upright;
	if (turned !== upright) upright.delete();
	const placed = turned.translate(at);
	turned.delete();
	return placed;
}

/** Is a rod wholly inside the solid? Exact, by subtraction. */
function buried(wasm, solid, a, at, radius, length) {
	const probe = rod(wasm, a, at, radius, length);
	const outside = probe.subtract(solid);
	const ok = outside.isEmpty() || outside.volume() < 1e-3 * probe.volume();
	probe.delete();
	outside.delete();
	return ok;
}

/** Up to two well-separated dowel spots on one joint face, or none if nothing fits. */
function dowelSpots(wasm, solid, a, plane, cell, depth) {
	const [u, v] = [0, 1, 2].filter((i) => i !== a);
	const [u0, u1] = cell[u];
	const [v0, v1] = cell[v];
	const steps = 9;
	const grid = [];
	for (let i = 0; i < steps; i += 1) {
		for (let j = 0; j < steps; j += 1) {
			const at = [0, 0, 0];
			at[a] = plane;
			at[u] = u0 + ((u1 - u0) * (i + 0.5)) / steps;
			at[v] = v0 + ((v1 - v0) * (j + 0.5)) / steps;
			grid.push(at);
		}
	}
	for (const diameter of DOWEL_DIAMETERS_MM) {
		const guard = diameter / 2 + DOWEL_CLEARANCE_MM + DOWEL_WALL_MM;
		const inCell = grid.filter(
			(p) => p[u] - guard >= u0 && p[u] + guard <= u1 && p[v] - guard >= v0 && p[v] + guard <= v1,
		);
		const length = 2 * (depth + DOWEL_WALL_MM);
		const open = inCell.filter((p) => buried(wasm, solid, a, p, guard, length));
		if (!open.length) continue;
		// The two spots furthest apart stop the joint from twisting.
		let pair = [open[0]];
		let far = 0;
		for (let i = 0; i < open.length; i += 1) {
			for (let j = i + 1; j < open.length; j += 1) {
				const gap = Math.hypot(open[i][u] - open[j][u], open[i][v] - open[j][v]);
				if (gap > far && gap >= guard * 2) {
					far = gap;
					pair = [open[i], open[j]];
				}
			}
		}
		return { diameter, spots: pair };
	}
	return { diameter: null, spots: [] };
}

/**
 * Cut a solid into parts that each fit inside `partMm`, with matching dowel
 * holes across every joint. The dowels are separate round pins, which print
 * cleanly lying down and never leave a peg hanging off a part.
 *
 * Joints too thin for the smallest dowel are left plain and counted.
 *
 * @param {object} wasm      the manifold-3d module
 * @param {object} solid     the model; still owned by the caller
 * @param {{ partMm: number[], dowels?: boolean }} opts
 */
export function cutToFit(wasm, solid, { partMm, dowels = true }) {
	const box = solid.boundingBox();
	const cuts = [0, 1, 2].map((a) => cutsAlong(box.min[a], box.max[a], partMm[a]));
	const cellCount = cuts.reduce((n, c) => n * (c.length + 1), 1);
	if (cellCount > MAX_PARTS) {
		throw new BuildStepError(
			'too_many_parts',
			`This size would need up to ${cellCount} parts; the limit is ${MAX_PARTS}. Choose a smaller size or a larger printer.`,
		);
	}
	const edges = cuts.map((c, a) => [box.min[a], ...c, box.max[a]]);
	const cells = [];
	for (let i = 0; i < edges[0].length - 1; i += 1)
		for (let j = 0; j < edges[1].length - 1; j += 1)
			for (let k = 0; k < edges[2].length - 1; k += 1)
				cells.push([
					[edges[0][i], edges[0][i + 1]],
					[edges[1][j], edges[1][j + 1]],
					[edges[2][k], edges[2][k + 1]],
				]);

	let body = solid;
	const pins = [];
	let plainJoints = 0;
	if (dowels) {
		for (let a = 0; a < 3; a += 1) {
			for (const plane of cuts[a]) {
				for (const cell of cells.filter((c) => c[a][1] === plane)) {
					const depth = Math.min(10, (cell[a][1] - cell[a][0]) / 4);
					// Tested against the drilled body, so two holes can never meet.
					const found = dowelSpots(wasm, body, a, plane, cell, depth);
					if (!found.spots.length) {
						if (sectionArea(wasm, solid, a, plane, cell) > 1) plainJoints += 1;
						continue;
					}
					for (const at of found.spots) {
						const hole = rod(wasm, a, at, found.diameter / 2 + DOWEL_CLEARANCE_MM, depth * 2);
						const drilled = body.subtract(hole);
						hole.delete();
						if (body !== solid) body.delete();
						body = drilled;
						// A millimetre short, so glue has somewhere to go.
						pins.push({ axis: AXIS[a].name, diameter_mm: found.diameter, length_mm: round(depth * 2 - 1) });
					}
				}
			}
		}
	}

	const parts = [];
	let specks = 0;
	for (const cell of cells) {
		let piece = body;
		for (let a = 0; a < 3; a += 1) {
			const planes = [];
			if (cell[a][0] > box.min[a]) planes.push([AXIS[a].normal, cell[a][0]]);
			if (cell[a][1] < box.max[a]) planes.push([AXIS[a].normal.map((n) => -n), -cell[a][1]]);
			for (const [normal, offset] of planes) {
				const next = piece.trimByPlane(normal, offset);
				if (piece !== body) piece.delete();
				piece = next;
			}
		}
		// One cell can hold separate pieces (two legs of a table): each is a part.
		for (const shell of splitBodies(piece, cellCount > 1)) {
			if (shell.isEmpty() || (cellCount > 1 && shell.volume() < SPECK_MM3)) {
				if (!shell.isEmpty()) specks += 1;
				shell.delete();
			} else parts.push(shell);
		}
		if (piece !== body) piece.delete();
	}
	if (body !== solid) body.delete();
	if (parts.length > MAX_PARTS) {
		const count = parts.length;
		for (const p of parts) p.delete();
		throw new BuildStepError(
			'too_many_parts',
			`Cutting to this size makes ${count} parts; the limit is ${MAX_PARTS}. Choose a smaller size or a larger printer.`,
		);
	}
	return { parts, pins, plainJoints, specks, cuts: { x: cuts[0].length, y: cuts[1].length, z: cuts[2].length } };
}

/**
 * Separate the loose bodies of a cut piece. decompose() also returns internal
 * voids as inside-out bodies; a piece with one is kept whole, because splitting
 * it would turn a hollow part solid.
 */
function splitBodies(piece, split) {
	if (!split) return [piece.translate([0, 0, 0])];
	const bodies = piece.decompose();
	if (bodies.length > 1 && bodies.some((b) => b.volume() < 0)) {
		for (const b of bodies) b.delete();
		return [piece.translate([0, 0, 0])];
	}
	return bodies;
}

/** Area of the model's cross-section on one joint face, mm2. */
function sectionArea(wasm, solid, a, plane, cell) {
	const thickness = 0.01;
	const size = cell.map(([lo, hi]) => hi - lo);
	const corner = cell.map(([lo]) => lo);
	size[a] = thickness;
	corner[a] = plane - thickness / 2;
	const cube = wasm.Manifold.cube(size);
	const slab = cube.translate(corner);
	const hit = slab.intersect(solid);
	const area = hit.volume() / thickness;
	for (const m of [cube, slab, hit]) m.delete();
	return area;
}

/** A dowel lying on the bed, its underside shaved flat so it does not roll. */
export function dowelSolid(wasm, { diameter_mm: diameter, length_mm: length }) {
	const pin = rod(wasm, 0, [0, 0, diameter / 2], diameter / 2, length);
	const flat = pin.trimByPlane([0, 0, 1], diameter * 0.07);
	pin.delete();
	const seated = flat.translate([0, 0, -diameter * 0.07]);
	flat.delete();
	return seated;
}

// ── Plates ──────────────────────────────────────────────────────────────────

/**
 * Arrange footprints on build plates, tallest rows first (shelf packing). A
 * part turns 90 degrees when that is the only way it fits or it lies flatter.
 *
 * @param {{ x: number, y: number }[]} sizes   footprint of each part, mm
 * @param {{ x: number, y: number }} bed
 * @returns {{ plates: number, spots: { plate: number, x: number, y: number, turned: boolean }[] }}
 *   `x`, `y` are the part's centre measured from the plate's front-left corner.
 */
export function layoutPlates(sizes, bed, { gapMm = 5 } = {}) {
	const fits = (w, d) => w <= bed.x + 1e-6 && d <= bed.y + 1e-6;
	const items = sizes.map((s, index) => {
		const lieFlat = s.y > s.x;
		const flat = lieFlat ? { w: s.y, d: s.x, turned: true } : { w: s.x, d: s.y, turned: false };
		const other = { w: flat.d, d: flat.w, turned: !flat.turned };
		const pose = fits(flat.w, flat.d) ? flat : other;
		if (!fits(pose.w, pose.d)) {
			throw new BuildStepError('part_too_big', `A part of ${round(s.x)} x ${round(s.y)} mm does not fit the ${bed.x} x ${bed.y} mm plate.`);
		}
		return { index, ...pose };
	});
	items.sort((a, b) => b.d - a.d || b.w - a.w || a.index - b.index);

	const plates = [];
	const spots = new Array(sizes.length);
	const place = (item) => {
		for (let p = 0; p < plates.length; p += 1) {
			for (const shelf of plates[p].shelves) {
				if (item.d <= shelf.d + 1e-6 && shelf.x + item.w <= bed.x + 1e-6) return put(item, p, shelf);
			}
			if (plates[p].y + item.d <= bed.y + 1e-6) return put(item, p, openShelf(p, item.d));
		}
		plates.push({ y: 0, shelves: [] });
		return put(item, plates.length - 1, openShelf(plates.length - 1, item.d));
	};
	const openShelf = (p, d) => {
		const shelf = { x: 0, y: plates[p].y, d };
		plates[p].shelves.push(shelf);
		plates[p].y += d + gapMm;
		return shelf;
	};
	const put = (item, plate, shelf) => {
		spots[item.index] = { plate, x: shelf.x + item.w / 2, y: shelf.y + item.d / 2, turned: item.turned };
		shelf.x += item.w + gapMm;
	};
	items.forEach(place);

	// Slide each plate's contents to the middle, where a bed is flattest.
	plates.forEach((plate, p) => {
		const usedX = Math.max(...plate.shelves.map((s) => s.x)) - gapMm;
		const usedY = plate.y - gapMm;
		for (const s of spots) {
			if (s.plate !== p) continue;
			s.x += (bed.x - usedX) / 2;
			s.y += (bed.y - usedY) / 2;
		}
	});
	return { plates: plates.length, spots };
}
