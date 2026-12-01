// The editable floor plan model (src/floorplan/plan.js) and the Floor Plan to
// 3D API's pure helpers (api/floorplan.js): validation of untrusted plans,
// folding in the vision reading, room recomputation and naming, openings
// placed on walls, and the request guards.

import { describe, it, expect } from 'vitest';
import {
	validatePlan,
	PlanError,
	applySemantics,
	computeRooms,
	renameRoom,
	roomKind,
	openingOnWall,
	openingsOnWall,
	snapLabelsToRooms,
	nearestWall,
	planStats,
	effectiveScale,
} from '../src/floorplan/plan.js';
import handler, { normalizeAnalysis, readImageDataUrl } from '../api/floorplan.js';

// Two 3 m x 3 m rooms side by side at 100 px/m, joined by a 0.9 m door.
function twoRooms() {
	return {
		v: 1,
		name: 'Test flat',
		width: 800,
		height: 500,
		pxPerM: 100,
		scaleSource: 'calibrated',
		wallHeight: 2.7,
		walls: [
			{ id: 'w1', x1: 100, y1: 100, x2: 700, y2: 100, t: 20 },
			{ id: 'w2', x1: 700, y1: 100, x2: 700, y2: 400, t: 20 },
			{ id: 'w3', x1: 700, y1: 400, x2: 100, y2: 400, t: 20 },
			{ id: 'w4', x1: 100, y1: 400, x2: 100, y2: 100, t: 20 },
			{ id: 'w5', x1: 400, y1: 100, x2: 400, y2: 400, t: 20 },
		],
		openings: [{ id: 'o1', type: 'door', x1: 400, y1: 205, x2: 400, y2: 295 }],
		labels: [],
	};
}

describe('validatePlan', () => {
	it('keeps a good plan and rounds coordinates', () => {
		const p = twoRooms();
		p.walls[0].x1 = 100.123456;
		const v = validatePlan(p);
		expect(v.walls).toHaveLength(5);
		expect(v.walls[0].x1).toBe(100.12);
		expect(v.scaleSource).toBe('calibrated');
		expect(v.openings[0].type).toBe('door');
	});

	it('strips markup from names and drops empty labels', () => {
		const p = twoRooms();
		p.name = '<script>x</script>Flat';
		p.labels = [
			{ name: '<b>Kitchen</b>', x: 200, y: 200 },
			{ name: '   ', x: 500, y: 200 },
		];
		const v = validatePlan(p);
		expect(v.name).not.toMatch(/[<>]/);
		expect(v.labels).toEqual([{ name: 'bKitchen/b', x: 200, y: 200 }]);
	});

	it('rejects broken plans with an actionable PlanError', () => {
		expect(() => validatePlan(null)).toThrow(PlanError);
		expect(() => validatePlan({ ...twoRooms(), walls: [] })).toThrow(/no walls/);
		expect(() => validatePlan({ ...twoRooms(), width: 4 })).toThrow(/width and height/);
		expect(() => validatePlan({ ...twoRooms(), wallHeight: 40 })).toThrow(/Wall height/);
		const bad = twoRooms();
		bad.openings[0].type = 'arch';
		expect(() => validatePlan(bad)).toThrow(/door or a window/);
		const nan = twoRooms();
		nan.walls[2].y2 = 'x';
		expect(() => validatePlan(nan)).toThrow(/Wall 3 has an invalid y2/);
	});

	it('makes duplicate ids unique', () => {
		const p = twoRooms();
		p.walls[1].id = 'w1';
		const v = validatePlan(p);
		expect(new Set(v.walls.map((w) => w.id)).size).toBe(5);
	});
});

describe('rooms', () => {
	it('finds both rooms with real areas and numbers the unnamed ones', () => {
		const rooms = computeRooms(twoRooms());
		expect(rooms).toHaveLength(2);
		for (const r of rooms) {
			// 3 m x 3 m centreline square minus half a 0.2 m wall on each side.
			expect(r.areaM2).toBeGreaterThan(7.2);
			expect(r.areaM2).toBeLessThan(9.2);
		}
		expect(rooms.map((r) => r.name).sort()).toEqual(['Room 1', 'Room 2']);
	});

	it('returns rooms largest first and numbers unnamed ones in that order', () => {
		// The page lists rooms by size, so "Room 1" must be the biggest, not
		// whichever room the flood fill happened to reach first (the small left one).
		const p = twoRooms();
		p.walls[4] = { id: 'w5', x1: 250, y1: 100, x2: 250, y2: 400, t: 20 };
		p.openings = [{ id: 'o1', type: 'door', x1: 250, y1: 205, x2: 250, y2: 295 }];
		const rooms = computeRooms(p);
		expect(rooms).toHaveLength(2);
		expect(rooms[0].areaM2).toBeGreaterThan(rooms[1].areaM2);
		expect(rooms.map((r) => r.name)).toEqual(['Room 1', 'Room 2']);
		expect(rooms[0].cx).toBeGreaterThan(250);
	});

	it('names a room from a label inside it and keeps the name through renames', () => {
		const p = twoRooms();
		p.labels.push({ name: 'Kitchen', x: 250, y: 250 });
		let rooms = computeRooms(p);
		const kitchen = rooms.find((r) => r.name === 'Kitchen');
		expect(kitchen.kind).toBe('kitchen');
		expect(kitchen.cx).toBeLessThan(400);
		renameRoom(p, kitchen, 'Bedroom 2');
		rooms = computeRooms(p);
		expect(rooms.find((r) => r.name === 'Bedroom 2').kind).toBe('bedroom');
		expect(rooms.find((r) => r.name === 'Kitchen')).toBeUndefined();
		expect(p.labels).toHaveLength(1);
	});

	it('snaps a slightly-off label into the nearest free room', () => {
		const p = twoRooms();
		p.labels.push({ name: 'Bath', x: 560, y: 90 });
		snapLabelsToRooms(p, computeRooms(p));
		const rooms = computeRooms(p);
		expect(rooms.find((r) => r.name === 'Bath').cx).toBeGreaterThan(400);
	});

	it('reports headline stats in metres', () => {
		const p = twoRooms();
		const s = planStats(p, computeRooms(p));
		expect(s.doors).toBe(1);
		expect(s.rooms).toBe(2);
		expect(s.widthM).toBeCloseTo(6.2, 1);
		expect(s.depthM).toBeCloseTo(3.2, 1);
	});
});

describe('roomKind', () => {
	it('classifies common names and abbreviations', () => {
		expect(roomKind('Master Bedroom')).toBe('bedroom');
		expect(roomKind('BR 2')).toBe('bedroom');
		expect(roomKind('En-suite')).toBe('bath');
		expect(roomKind('WC')).toBe('bath');
		expect(roomKind('Open Kitchen')).toBe('kitchen');
		expect(roomKind('Living Room')).toBe('living');
		expect(roomKind('Balcony')).toBe('outdoor');
		expect(roomKind('Laundry')).toBe('utility');
		expect(roomKind('Entry Hall')).toBe('circulation');
		expect(roomKind('Room 4')).toBe('other');
		expect(roomKind('')).toBe('other');
	});
});

describe('applySemantics', () => {
	it('places names from the 0-1000 [y, x] grid and adopts agreeing dimensions', () => {
		const p = twoRooms();
		p.pxPerM = null;
		const out = applySemantics(p, {
			rooms: [
				{ name: 'Living Room', point: [500, 312] },
				{ name: 'Bad', point: [1200, 5] },
			],
			footprint: { width_m: 6.2, depth_m: 3.2 },
		});
		expect(out.names).toBe(1);
		expect(p.labels[0]).toEqual({ name: 'Living Room', x: 249.6, y: 250 });
		expect(out.scaleFromDimensions).toBe(true);
		expect(p.scaleSource).toBe('dimensions');
		expect(p.pxPerM).toBeCloseTo(100, 0);
	});

	it('ignores dimensions whose axes disagree', () => {
		const p = twoRooms();
		const out = applySemantics(p, { rooms: [], footprint: { width_m: 6.2, depth_m: 9 } });
		expect(out.scaleFromDimensions).toBe(false);
		expect(p.pxPerM).toBe(100);
	});

	it('falls back to a nominal scale when nothing is known', () => {
		expect(effectiveScale({ ...twoRooms(), pxPerM: null })).toBeCloseTo(800 / 12);
	});
});

describe('openings on walls', () => {
	it('places a clamped opening where the wall was clicked', () => {
		const w = { x1: 0, y1: 0, x2: 300, y2: 0, t: 20 };
		const o = openingOnWall(w, 0.01, 'window', 100);
		expect(o.type).toBe('window');
		// Clamped so the opening starts half a wall thickness in from the end.
		expect(o.x1).toBeCloseTo(10);
		expect(o.x2).toBeCloseTo(110);
		expect(openingOnWall({ ...w, x2: 80 }, 0.5, 'door', 90)).toBeNull();
	});

	it('finds the openings on a wall as sorted spans, ignoring other walls', () => {
		const p = twoRooms();
		p.openings.push({ id: 'o2', type: 'window', x1: 450, y1: 400, x2: 600, y2: 400 });
		const mid = openingsOnWall(p, p.walls[4]);
		expect(mid).toHaveLength(1);
		expect(mid[0].s).toBeCloseTo(105);
		expect(mid[0].e).toBeCloseTo(195);
		const bottom = openingsOnWall(p, p.walls[2]);
		expect(bottom).toHaveLength(1);
		expect(bottom[0].opening.type).toBe('window');
		expect(openingsOnWall(p, p.walls[0])).toHaveLength(0);
	});

	it('picks the nearest wall within reach only', () => {
		const p = twoRooms();
		expect(nearestWall(p, 405, 300, 15).wall.id).toBe('w5');
		expect(nearestWall(p, 250, 250, 15)).toBeNull();
	});
});

describe('api/floorplan helpers', () => {
	it('normalizes the vision reply and drops bad rooms', () => {
		const n = normalizeAnalysis({
			rooms: [
				{ name: ' Kitchen ', point: [250.4, 300] },
				{ name: '', point: [1, 1] },
				{ name: 'Far', point: [2000, 1] },
				{ name: 'NoPoint' },
			],
			footprint: { width_m: '12.5', depth_m: 9 },
			units: 'metric',
		});
		expect(n).toEqual({
			is_floor_plan: true,
			rooms: [{ name: 'Kitchen', point: [250, 300] }],
			footprint: { width_m: 12.5, depth_m: 9 },
			units: 'metric',
		});
		expect(normalizeAnalysis({ is_floor_plan: false, rooms: [{ name: 'X', point: [1, 1] }] }).is_floor_plan).toBe(false);
		expect(normalizeAnalysis('nonsense')).toEqual({ is_floor_plan: false, rooms: [], footprint: null, units: 'none' });
	});

	it('accepts a real image data URL and rejects everything else', () => {
		const png = `data:image/png;base64,${Buffer.alloc(200, 7).toString('base64')}`;
		expect(readImageDataUrl(png).mimeType).toBe('image/png');
		expect(() => readImageDataUrl('data:image/gif;base64,AAAA')).toThrow(/JPEG, PNG or WebP/);
		expect(() => readImageDataUrl(42)).toThrow();
		expect(() => readImageDataUrl('data:image/png;base64,AAAA')).toThrow(/empty/);
		const big = `data:image/jpeg;base64,${'A'.repeat(6 * 1024 * 1024)}`;
		expect(() => readImageDataUrl(big)).toThrow(/over 4 MB/);
	});
});

function mockRes() {
	return {
		statusCode: 200,
		_headers: {},
		_body: '',
		setHeader(k, v) {
			this._headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this._headers[k.toLowerCase()];
		},
		end(b) {
			this._body = b || '';
		},
		get headersSent() {
			return false;
		},
		get writableEnded() {
			return false;
		},
		get json() {
			return JSON.parse(this._body);
		},
	};
}

const req = (method, url) => ({
	method,
	url,
	headers: { accept: 'application/json', origin: 'http://localhost:3000' },
	socket: { remoteAddress: '127.0.0.1' },
});

describe('api/floorplan handler', () => {
	it('serves the discovery doc', async () => {
		const res = mockRes();
		await handler(req('GET', '/api/floorplan'), res);
		expect(res.statusCode).toBe(200);
		expect(res.json.actions.analyze.method).toBe('POST');
	});

	it('rejects an id that is not a uuid', async () => {
		const res = mockRes();
		await handler(req('GET', '/api/floorplan?id=../../etc'), res);
		expect(res.statusCode).toBe(400);
		expect(res.json.error).toBe('invalid_id');
	});

	it('rejects an unknown action', async () => {
		const res = mockRes();
		await handler(req('POST', '/api/floorplan?action=nope'), res);
		expect(res.statusCode).toBe(400);
		expect(res.json.error).toBe('unknown_action');
	});
});
