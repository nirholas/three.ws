// Tests for the floor plan vectorizer (src/floorplan/vectorize.js): the pure
// raster -> walls/openings/rooms pass behind /floor-plan-to-3d. Plans are drawn
// programmatically into RGBA buffers so every expectation is exact.

import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import {
	simplify,
	simplifyClosed,
	detectRooms,
	vectorizePlan,
	estimateScale,
	mergeCollinear,
	polygonArea,
	pointInPolygon,
	DOOR_WIDTH_M,
} from '../src/floorplan/vectorize.js';

/** A white RGBA canvas with helpers to paint black axis-aligned rectangles. */
function canvas(width, height) {
	const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
	const fill = (x0, y0, x1, y1, v = 0) => {
		for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
			for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) {
				const i = (y * width + x) * 4;
				rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
			}
		}
	};
	return { rgba, width, height, fill };
}

/**
 * Two rooms side by side, 12 px walls, one 60 px door in the shared wall and
 * one 60 px window (a thin line across the gap) in the left exterior wall.
 */
function twoRoomPlan() {
	const c = canvas(600, 400);
	const T = 12;
	c.fill(50, 50, 550, 50 + T); // top
	c.fill(50, 350 - T, 550, 350); // bottom
	c.fill(50, 50, 50 + T, 170); // left, above window
	c.fill(50, 230, 50 + T, 350); // left, below window
	c.fill(55, 170, 57, 230); // window glazing line
	c.fill(550 - T, 50, 550, 350); // right
	c.fill(300 - T / 2, 50, 300 + T / 2, 170); // middle, above door
	c.fill(300 - T / 2, 230, 300 + T / 2, 350); // middle, below door
	return c;
}

describe('simplify', () => {
	it('keeps the corners of an open polyline', () => {
		const pts = [[0, 0], [5, 0.2], [10, 0], [10, 5], [10, 10]];
		expect(simplify(pts, 1)).toEqual([[0, 0], [10, 0], [10, 10]]);
	});

	it('keeps the corners of a closed loop instead of collapsing it to one point', () => {
		const loop = [];
		for (let x = 0; x < 10; x++) loop.push([x, 0]);
		for (let y = 0; y < 10; y++) loop.push([10, y]);
		for (let x = 10; x > 0; x--) loop.push([x, 10]);
		for (let y = 10; y > 0; y--) loop.push([0, y]);
		const poly = simplifyClosed(loop, 1.01);
		expect(poly).toHaveLength(4);
		expect(polygonArea(poly)).toBe(100);
	});
});

describe('detectRooms', () => {
	it('finds the room enclosed by four walls', () => {
		const walls = [
			{ x1: 10, y1: 10, x2: 110, y2: 10, t: 4 },
			{ x1: 110, y1: 10, x2: 110, y2: 110, t: 4 },
			{ x1: 110, y1: 110, x2: 10, y2: 110, t: 4 },
			{ x1: 10, y1: 110, x2: 10, y2: 10, t: 4 },
		];
		const rooms = detectRooms(walls, [], 120, 120, { cell: 2, minArea: 10, defaultThickness: 4 });
		expect(rooms).toHaveLength(1);
		expect(rooms[0].polygon).toHaveLength(4);
		// Interior is 100 - 4 (two half-thicknesses) on each side, within one cell.
		expect(rooms[0].area).toBeGreaterThan(92 * 92);
		expect(rooms[0].area).toBeLessThan(100 * 100);
		expect(pointInPolygon(rooms[0].cx, rooms[0].cy, rooms[0].polygon)).toBe(true);
	});

	it('treats a door as a closure so two rooms joined by a door stay two rooms', () => {
		const walls = [
			{ x1: 0, y1: 0, x2: 200, y2: 0, t: 4 },
			{ x1: 200, y1: 0, x2: 200, y2: 100, t: 4 },
			{ x1: 200, y1: 100, x2: 0, y2: 100, t: 4 },
			{ x1: 0, y1: 100, x2: 0, y2: 0, t: 4 },
			{ x1: 100, y1: 0, x2: 100, y2: 40, t: 4 },
			{ x1: 100, y1: 60, x2: 100, y2: 100, t: 4 },
		];
		const openings = [{ type: 'door', x1: 100, y1: 40, x2: 100, y2: 60 }];
		const rooms = detectRooms(walls, openings, 210, 110, { cell: 2, minArea: 10, defaultThickness: 4 });
		expect(rooms).toHaveLength(2);
	});
});

describe('mergeCollinear', () => {
	it('joins touching collinear pieces into one wall', () => {
		const out = mergeCollinear(
			[
				{ x1: 0, y1: 0, x2: 50, y2: 0, t: 4 },
				{ x1: 51, y1: 0.5, x2: 100, y2: 0.5, t: 4 },
				{ x1: 0, y1: 50, x2: 100, y2: 50, t: 4 },
			],
			{ gap: 3 },
		);
		expect(out).toHaveLength(2);
	});
});

describe('estimateScale', () => {
	it('reads scale from the median door width', () => {
		const door = (len) => ({ type: 'door', x1: 0, y1: 0, x2: len, y2: 0 });
		const s = estimateScale({ openings: [door(80), door(85), door(90)], wallT: 10, mode: 'thick' });
		expect(s.source).toBe('doors');
		expect(s.pxPerM).toBeCloseTo(85 / DOOR_WIDTH_M);
	});

	it('falls back to wall thickness, and to null for a sketch with no doors', () => {
		expect(estimateScale({ openings: [], wallT: 10, mode: 'thick' }).source).toBe('walls');
		expect(estimateScale({ openings: [], wallT: 2, mode: 'line' })).toBeNull();
	});
});

describe('vectorizePlan', () => {
	const c = twoRoomPlan();
	const plan = vectorizePlan(c.rgba, c.width, c.height);

	it('detects a thick-wall drawing and its wall thickness', () => {
		expect(plan.mode).toBe('thick');
		expect(plan.wallT).toBeGreaterThanOrEqual(10);
		expect(plan.wallT).toBeLessThanOrEqual(13);
	});

	it('finds axis-aligned walls along the drawn centrelines', () => {
		for (const w of plan.walls) expect(w.x1 === w.x2 || w.y1 === w.y2).toBe(true);
		const top = plan.walls.find((w) => w.y1 === w.y2 && Math.abs(w.y1 - 56) <= 2);
		expect(top).toBeTruthy();
		expect(Math.abs(top.x2 - top.x1)).toBeGreaterThan(470);
	});

	it('finds the door in the middle wall and the window in the left wall', () => {
		const door = plan.openings.find((o) => o.type === 'door');
		const win = plan.openings.find((o) => o.type === 'window');
		expect(door).toBeTruthy();
		expect(Math.abs((door.x1 + door.x2) / 2 - 300)).toBeLessThanOrEqual(3);
		expect(Math.abs(Math.hypot(door.x2 - door.x1, door.y2 - door.y1) - 60)).toBeLessThanOrEqual(8);
		expect(win).toBeTruthy();
		expect(Math.abs((win.x1 + win.x2) / 2 - 56)).toBeLessThanOrEqual(3);
	});

	it('closes the plan into exactly two rooms of about equal area', () => {
		expect(plan.rooms).toHaveLength(2);
		const [a, b] = plan.rooms.map((r) => r.area).sort((p, q) => p - q);
		expect(a / b).toBeGreaterThan(0.9);
		// Each room's clear interior is about 232 x 276 px.
		expect(a).toBeGreaterThan(232 * 276 * 0.9);
		expect(b).toBeLessThan(232 * 276 * 1.1);
	});

	it('derives a scale from the wall thickness when there is only one door', () => {
		expect(plan.scale.source).toBe('walls');
		expect(plan.scale.pxPerM).toBeCloseTo(plan.wallT / 0.2);
	});
});

// The original sample plan shipped with /floor-plan-to-3d: doors sit right
// beside T-junctions, where the skeleton leaves 1 px fragments whose stroke
// thickness reads along the wall run (tens of px) instead of across it.
describe('vectorizePlan on the shipped sample plan', async () => {
	const { default: sharp } = await import('sharp');
	const file = new URL('../public/floorplan/sample-apartment.svg', import.meta.url);
	const { data, info } = await sharp(fileURLToPath(file)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const plan = vectorizePlan(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height);

	it('keeps parallel walls 90 px apart as separate walls', () => {
		const bedroomWall = plan.walls.find((w) => w.y1 === w.y2 && Math.abs(w.y1 - 420) <= 2);
		expect(bedroomWall).toBeTruthy();
		expect(Math.max(bedroomWall.x1, bedroomWall.x2)).toBeLessThan(450);
		expect(plan.walls.find((w) => w.y1 === w.y2 && Math.abs(w.y1 - 405) <= 4)).toBeUndefined();
	});

	it('measures the door beside a junction at its drawn width', () => {
		const bath = plan.openings.find((o) => o.type === 'door' && Math.abs(o.y1 - 330) <= 2 && Math.abs(o.y2 - 330) <= 2 && Math.min(o.x1, o.x2) < 600);
		expect(bath).toBeTruthy();
		expect(Math.abs(Math.hypot(bath.x2 - bath.x1, bath.y2 - bath.y1) - 60)).toBeLessThanOrEqual(6);
		expect(Math.abs((bath.x1 + bath.x2) / 2 - 540)).toBeLessThanOrEqual(4);
	});

	it('finds a door whose both jambs are T-junctions', () => {
		const bed1 = plan.openings.find((o) => o.type === 'door' && Math.abs(o.x1 - 440) <= 2 && Math.abs(o.x2 - 440) <= 2 && Math.min(o.y1, o.y2) < 400);
		expect(bed1).toBeTruthy();
		expect(Math.abs(Math.hypot(bed1.x2 - bed1.x1, bed1.y2 - bed1.y1) - 60)).toBeLessThanOrEqual(6);
		expect(Math.abs((bed1.y1 + bed1.y2) / 2 - 375)).toBeLessThanOrEqual(4);
	});

	it('finds all six rooms, six doors and six windows', () => {
		expect(plan.rooms).toHaveLength(6);
		expect(plan.openings.filter((o) => o.type === 'door')).toHaveLength(6);
		expect(plan.openings.filter((o) => o.type === 'window')).toHaveLength(6);
		expect(plan.scale.source).toBe('doors');
	});
});
