/**
 * Walk geometry for /voice/grok/world (src/world/walk-nav.js): the avatar is a
 * circle, every floor prop an axis-aligned footprint box, the stage a disc
 * around where the avatar started. Units here are a 1.75 m person's metres.
 */
import { describe, it, expect } from 'vitest';
import { WALK_DEFAULTS, angleDelta, boxDistance, isFree, lineClear, planPath, resolvePosition, stageRadius, yawTo } from '../src/world/walk-nav.js';

const H = 1.75;
const R = WALK_DEFAULTS.radius * H;
const home = { x: 0, z: 0 };
const box = (cx, cz, w, d, id = 'b') => ({ id, minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2 });
const world = (boxes, stageR = 5) => ({ boxes, radius: R, home, stageR, cell: WALK_DEFAULTS.cell * H });

// Every leg of a route keeps the avatar's circle clear of every box.
function routeIsClear(from, path, w) {
	let a = from;
	for (const b of path) {
		if (!lineClear(a, b, w)) return false;
		a = b;
	}
	return true;
}

describe('boxDistance and stageRadius', () => {
	it('measures to the nearest edge, zero inside', () => {
		const b = box(0, 0, 2, 1);
		expect(boxDistance({ x: 0, z: 0 }, b)).toBe(0);
		expect(boxDistance({ x: 2, z: 0 }, b)).toBeCloseTo(1, 9);
		expect(boxDistance({ x: 4, z: 4.5 }, b)).toBeCloseTo(5, 9);
	});

	it('grows the stage to hold the farthest prop with room to walk past it, within bounds', () => {
		const opts = { min: 3 * H, margin: 1.1 * H, max: 8 * H };
		expect(stageRadius(home, [], opts)).toBeCloseTo(3 * H, 9);
		const far = box(4, 0, 1, 1);
		expect(stageRadius(home, [far], opts)).toBeCloseTo(Math.hypot(4.5, 0.5) + 1.1 * H, 9);
		expect(stageRadius(home, [box(40, 0, 1, 1)], opts)).toBeCloseTo(8 * H, 9);
	});
});

describe('resolvePosition', () => {
	const table = box(1, 0, 1.2, 0.7);

	it('pushes the avatar out of a box to touch its edge, never inside', () => {
		const out = resolvePosition({ x: 0.35, z: 0 }, world([table]));
		expect(out.hit).toBe(true);
		expect(boxDistance(out, table)).toBeCloseTo(R, 6);
		expect(out.z).toBeCloseTo(0, 9);
	});

	it('leaves by the nearest side when the centre ends up inside a box', () => {
		const out = resolvePosition({ x: 1.55, z: 0.1 }, world([table]));
		expect(boxDistance(out, table)).toBeCloseTo(R, 6);
		expect(out.x).toBeGreaterThan(table.maxX);
	});

	it('slides along an edge instead of sticking to it', () => {
		// Walking diagonally into the table's left face keeps the sideways part.
		let p = { x: 0.1, z: -0.3 };
		const w = world([table]);
		for (let i = 0; i < 20; i++) p = resolvePosition({ x: p.x + 0.03, z: p.z + 0.03 }, w);
		expect(p.z).toBeGreaterThan(0.25);
		expect(boxDistance(p, table)).toBeGreaterThanOrEqual(R - 1e-6);
	});

	it('keeps the whole circle inside the stage disc', () => {
		const out = resolvePosition({ x: 9, z: 0 }, world([], 5));
		expect(out.edge).toBe(true);
		expect(Math.hypot(out.x, out.z)).toBeCloseTo(5 - R, 9);
		expect(resolvePosition({ x: 1, z: 1 }, world([], 5)).edge).toBe(false);
	});
});

describe('planPath', () => {
	it('goes straight when nothing is in the way, and ends standing at the box', () => {
		const lamp = box(2, 0, 0.5, 0.5);
		const w = world([lamp]);
		const path = planPath({ x: -1, z: 0 }, { box: lamp, standoff: 0.2 }, w);
		expect(path.length).toBe(1);
		const end = path.at(-1);
		expect(boxDistance(end, lamp)).toBeGreaterThanOrEqual(R - 1e-6);
		expect(boxDistance(end, lamp)).toBeLessThanOrEqual(R + 0.2 + w.cell);
		// It stops on the near side, facing the lamp from where it came.
		expect(end.x).toBeLessThan(lamp.minX);
	});

	it('walks around a wall to reach what is behind it', () => {
		const wall = box(0, 1.5, 3, 0.3, 'wall');
		const chair = box(0, 3, 0.6, 0.6, 'chair');
		const w = world([wall, chair]);
		const from = { x: 0, z: 0 };
		const path = planPath(from, { box: chair, standoff: 0.2 }, w);
		expect(path).not.toBeNull();
		expect(path.length).toBeGreaterThan(1);
		expect(routeIsClear(from, path, w)).toBe(true);
		const end = path.at(-1);
		expect(boxDistance(end, chair)).toBeLessThanOrEqual(R + 0.2 + w.cell);
		// Some leg passes beside the wall, not through it.
		expect(path.some((p) => Math.abs(p.x) > 1.5)).toBe(true);
	});

	it('returns to a point, and says there is no way when the goal is walled in', () => {
		const w = world([box(0, 2, 1, 0.3)]);
		const back = planPath({ x: 0, z: 3 }, { point: { x: 0, z: 0 } }, w);
		expect(back.at(-1)).toEqual({ x: 0, z: 0 });
		expect(routeIsClear({ x: 0, z: 3 }, back, w)).toBe(true);
		const pen = [box(3, 2, 2, 0.2), box(3, 4, 2, 0.2), box(2, 3, 0.2, 2), box(4, 3, 0.2, 2)];
		const inside = box(3, 3, 0.3, 0.3, 'gem');
		expect(planPath({ x: 0, z: 0 }, { box: inside, standoff: 0.1 }, world([...pen, inside], 7))).toBeNull();
	});

	it('answers an empty route when the avatar already stands there', () => {
		const lamp = box(0.6, 0, 0.4, 0.4);
		expect(planPath({ x: 0.2, z: 0 }, { box: lamp, standoff: 0.2 }, world([lamp]))).toEqual([]);
	});

	it('starts from a free spot when the avatar is pressed against a box', () => {
		const sofa = box(0, 0.6, 2, 0.8);
		const w = world([sofa]);
		const from = resolvePosition({ x: 0, z: 0.25 }, w);
		const path = planPath(from, { point: { x: 0, z: -2 } }, w);
		expect(path).not.toBeNull();
		expect(path.at(-1)).toEqual({ x: 0, z: -2 });
	});
});

describe('angles', () => {
	it('turns the short way and measures yaw from +Z', () => {
		expect(angleDelta(3, -3)).toBeCloseTo(2 * Math.PI - 6, 9);
		expect(yawTo({ x: 0, z: 0 }, { x: 1, z: 0 })).toBeCloseTo(Math.PI / 2, 9);
		expect(yawTo({ x: 0, z: 0 }, { x: 0, z: 1 })).toBeCloseTo(0, 9);
		expect(isFree({ x: 0, z: 0 }, world([]))).toBe(true);
	});
});
