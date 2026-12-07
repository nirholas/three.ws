// Two-finger pinch on the workflow canvas (tablets and phones in canvas mode).
// The math is pure so it can be held to the one property that makes a pinch
// feel right: the spot between the fingers stays under the fingers.

import { describe, it, expect } from 'vitest';
import { pinchView, clampZoom, MIN_ZOOM, MAX_ZOOM } from '../src/forge-workflows/viewport.js';

const toWorld = (v, p) => ({ x: (p.x - v.x) / v.z, y: (p.y - v.y) / v.z });
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

describe('pinchView', () => {
	const start = { x: 40, y: 60, z: 1 };
	const a0 = { x: 200, y: 300 };
	const b0 = { x: 400, y: 300 };

	it('spreading the fingers zooms in by the distance ratio', () => {
		const v = pinchView(start, [a0, b0], [{ x: 100, y: 300 }, { x: 500, y: 300 }]);
		expect(v.z).toBeCloseTo(2);
	});

	it('keeps the world point under the fingers anchored while zooming and moving', () => {
		const a1 = { x: 150, y: 420 };
		const b1 = { x: 330, y: 380 };
		const before = toWorld(start, mid(a0, b0));
		const v = pinchView(start, [a0, b0], [a1, b1]);
		const after = toWorld(v, mid(a1, b1));
		expect(after.x).toBeCloseTo(before.x);
		expect(after.y).toBeCloseTo(before.y);
	});

	it('moving both fingers together pans without zooming', () => {
		const v = pinchView(start, [a0, b0], [{ x: 230, y: 250 }, { x: 430, y: 250 }]);
		expect(v.z).toBeCloseTo(1);
		expect(v.x).toBeCloseTo(70);
		expect(v.y).toBeCloseTo(10);
	});

	it('clamps to the editor zoom range and stays anchored at the limit', () => {
		const huge = pinchView(start, [a0, b0], [{ x: 0, y: 300 }, { x: 4000, y: 300 }]);
		expect(huge.z).toBe(MAX_ZOOM);
		const tiny = pinchView(start, [a0, b0], [{ x: 299, y: 300 }, { x: 301, y: 300 }]);
		expect(tiny.z).toBe(MIN_ZOOM);
		const m1 = mid({ x: 299, y: 300 }, { x: 301, y: 300 });
		expect(toWorld(tiny, m1).x).toBeCloseTo(toWorld(start, mid(a0, b0)).x);
	});

	it('two fingers on the same spot do not divide by zero', () => {
		const v = pinchView(start, [a0, a0], [a0, b0]);
		expect(Number.isFinite(v.z) && Number.isFinite(v.x) && Number.isFinite(v.y)).toBe(true);
		expect(v.z).toBe(start.z);
	});
});

describe('clampZoom', () => {
	it('holds the range and treats junk as the current floor', () => {
		expect(clampZoom(5)).toBe(MAX_ZOOM);
		expect(clampZoom(0.01)).toBe(MIN_ZOOM);
		expect(clampZoom(1.25)).toBe(1.25);
		expect(clampZoom(Number.NaN)).toBe(MIN_ZOOM);
	});
});
