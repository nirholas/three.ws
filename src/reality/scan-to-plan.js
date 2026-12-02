// Scan to plan: turn the worker's wall-occupancy raster into an editable floor
// plan with measured positions.
//
// The worker (workers/pointcloud-ingest/structure.py) returns a raster whose
// every pixel is `pixel_m` metres, plus the survey coordinates of its corner.
// The existing floor plan vectorizer traces it, and the plan's scale is set from
// the raster instead of guessed from door widths, so a wall's pixel position
// maps back to the scan's own coordinates through `toWorld`.

import { vectorizePlan } from '../floorplan/vectorize.js';
import { createPlan, computeRooms, DEFAULT_WALL_HEIGHT_M } from '../floorplan/plan.js';

/** Decode the raster's base64 gray bytes into RGBA for the vectorizer. */
export function rasterToRgba(raster) {
	const bin = atob(raster.gray_b64);
	const n = raster.width * raster.height;
	if (bin.length !== n) throw new Error(`The wall raster is ${bin.length} bytes, expected ${n}.`);
	const rgba = new Uint8ClampedArray(n * 4);
	for (let i = 0; i < n; i++) {
		const v = bin.charCodeAt(i);
		rgba[i * 4] = v;
		rgba[i * 4 + 1] = v;
		rgba[i * 4 + 2] = v;
		rgba[i * 4 + 3] = 255;
	}
	return rgba;
}

/** Pixel position on the plan to scan coordinates (metres), as { [h1_axis], [h2_axis] }. */
export function makeToWorld(raster) {
	return (px, py) => ({
		[raster.h1_axis]: raster.origin_h1 + px * raster.pixel_m,
		[raster.h2_axis]: raster.origin_h2 + raster.row_sign * py * raster.pixel_m,
	});
}

/**
 * The floor's scanned extent as a room polygon in plan pixels. Used only when the
 * traced walls enclose no room, which is common because a scan seldom sees every
 * wall; the outline is then the measured floor rather than nothing.
 */
export function footprintRoom(extract, name = 'Scanned floor') {
	const f = extract.floor_footprint;
	const r = extract.raster;
	if (!f || f.h1_axis !== r.h1_axis || f.h2_axis !== r.h2_axis) return null;
	const px = (h1) => (h1 - r.origin_h1) / r.pixel_m;
	const py = (h2) => (h2 - r.origin_h2) / (r.row_sign * r.pixel_m);
	const polygon = [
		[px(f.min_h1), py(f.min_h2)],
		[px(f.max_h1), py(f.min_h2)],
		[px(f.max_h1), py(f.max_h2)],
		[px(f.min_h1), py(f.max_h2)],
	];
	const areaM2 = (f.max_h1 - f.min_h1) * (f.max_h2 - f.min_h2);
	return { id: 'r1', name, named: false, kind: 'room', polygon, cx: (polygon[0][0] + polygon[2][0]) / 2, cy: (polygon[0][1] + polygon[2][1]) / 2, areaM2, footprint: true };
}

/**
 * @param {object} extract  The worker's /extract response.
 * @returns {{ plan: object, rooms: object[], toWorld: (px:number, py:number) => object, ceilingHeight: number, floorHeight: number, upAxis: string }}
 */
export function scanToPlan(extract, { name = 'Scanned floor plan' } = {}) {
	const r = extract.raster;
	const vec = vectorizePlan(rasterToRgba(r), r.width, r.height);
	vec.scale = { pxPerM: 1 / r.pixel_m, source: 'scan' };
	const plan = createPlan(vec, { name });
	plan.wallHeight = Math.min(Math.max(extract.ceiling_height_m || DEFAULT_WALL_HEIGHT_M, 2), 6);
	let rooms = computeRooms(plan);
	if (!rooms.length) {
		const fp = footprintRoom(extract);
		if (fp) rooms = [fp];
	}
	return {
		plan,
		rooms,
		toWorld: makeToWorld(r),
		ceilingHeight: extract.ceiling_height_m,
		floorHeight: extract.floor.height,
		upAxis: extract.up_axis,
	};
}

/**
 * Distance between the outermost long walls on each horizontal axis, in metres.
 * A scan only sees the inner face of a wall, so a traced wall sits on that face
 * and this is the number a tape measure between two opposite wall faces reads.
 * Walls shorter than `minLengthM` (door returns, furniture) are ignored.
 */
export function faceSpans(plan, raster, { minLengthM = 0.8 } = {}) {
	const m = raster.pixel_m;
	const long = plan.walls.filter((w) => Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * m >= minLengthM);
	const horiz = long.filter((w) => Math.abs(w.y1 - w.y2) <= Math.abs(w.x1 - w.x2) * 0.05); // run along image x
	const vert = long.filter((w) => Math.abs(w.x1 - w.x2) <= Math.abs(w.y1 - w.y2) * 0.05);
	const span = (walls, pos) => {
		if (walls.length < 2) return null;
		const ps = walls.map(pos);
		return (Math.max(...ps) - Math.min(...ps)) * m;
	};
	return {
		[raster.h2_axis]: span(horiz, (w) => (w.y1 + w.y2) / 2),
		[raster.h1_axis]: span(vert, (w) => (w.x1 + w.x2) / 2),
	};
}
