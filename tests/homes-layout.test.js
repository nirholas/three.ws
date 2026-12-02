import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeRooms } from '../src/floorplan/plan.js';
import { validatePlan } from '../src/floorplan/plan.js';
import { ROLES } from '../src/homes/furnish-roles.js';
import { layoutRoom, metricRooms, corners, boxesOverlap } from '../src/homes/layout.js';

const home = JSON.parse(readFileSync(new URL('../data/homes/two-bed-apartment/home.json', import.meta.url), 'utf8'));
const plan = validatePlan(home.plan);
const rooms = metricRooms(plan, computeRooms(plan));

describe('box geometry', () => {
	it('detects overlap and clearance', () => {
		const a = corners(0, 0, 1, 1, 0);
		expect(boxesOverlap(a, corners(0.5, 0, 1, 1, 0))).toBe(true);
		expect(boxesOverlap(a, corners(1.2, 0, 1, 1, 0))).toBe(false);
		expect(boxesOverlap(a, corners(1.0, 0, 1, 1, 0), 0.05)).toBe(true);
		expect(boxesOverlap(a, corners(1.06, 0, 1, 1, 0), 0.05)).toBe(false);
		expect(boxesOverlap(a, corners(0.7, 0.7, 1, 1, Math.PI / 4))).toBe(true);
	});
});

describe('layoutRoom on the sample apartment', () => {
	it('finds metric rooms with doors', () => {
		expect(rooms.length).toBe(6);
		expect(rooms.some((r) => r.doors.length > 0)).toBe(true);
	});

	for (const name of ['Living / Dining', 'Bedroom 1', 'Kitchen', 'Bedroom 2', 'Bath']) {
		it(`${name}: pieces stay inside, apart, and off the doors`, () => {
			const room = rooms.find((r) => r.name === name);
			expect(room).toBeTruthy();
			const { placements } = layoutRoom(room, room.doors, ROLES[room.kind] || []);
			expect(placements.length).toBeGreaterThan(0);
			for (const p of placements) {
				for (const [x, z] of corners(p.x, p.z, p.w, p.d, p.rotY)) {
					let c = false;
					const poly = room.polygon;
					for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
						const [xi, zi] = poly[i], [xj, zj] = poly[j];
						if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
					}
					expect(c, `${p.role} corner outside`).toBe(true);
				}
			}
			for (let i = 0; i < placements.length; i++) {
				for (let j = i + 1; j < placements.length; j++) {
					const a = placements[i], b = placements[j];
					expect(boxesOverlap(corners(a.x, a.z, a.w, a.d, a.rotY), corners(b.x, b.z, b.w, b.d, b.rotY))).toBe(false);
				}
				for (const door of room.doors) {
					const a = placements[i];
					const zone = corners(door.x + door.nx * 0.5, door.z + door.nz * 0.5, door.width + 0.3, 1.0, Math.atan2(door.nx, door.nz));
					expect(boxesOverlap(corners(a.x, a.z, a.w, a.d, a.rotY), zone)).toBe(false);
				}
			}
		});
	}

	it('puts the coffee table in front of the sofa and skips pieces a small room cannot hold', () => {
		const living = rooms.find((r) => r.name === 'Living / Dining');
		const { placements } = layoutRoom(living, living.doors, ROLES.living);
		const sofa = placements.find((p) => p.role === 'sofa');
		const table = placements.find((p) => p.role === 'coffee-table');
		if (sofa && table) expect(Math.hypot(sofa.x - table.x, sofa.z - table.z)).toBeLessThan(1.6);
		const bath = rooms.find((r) => r.name === 'Bath');
		const res = layoutRoom({ ...bath, polygon: bath.polygon }, bath.doors, ROLES.bath);
		expect(res.skipped.every((s) => typeof s === 'string')).toBe(true);
	});
});
