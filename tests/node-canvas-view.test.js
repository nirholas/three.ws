// Shared node-canvas view math (src/shared/node-canvas/view.js), used by the
// Forge Workflows canvas and the Scene Studio material canvas. Pure, so it is
// held to the properties that make zoom feel right: the spot under the cursor
// (or between the fingers) stays put, and a fit never overshoots the canvas.

import { describe, it, expect } from 'vitest';
import { pinchView, clampZoom, zoomAround, fitView, wirePath, toWorldPoint, MIN_ZOOM, MAX_ZOOM } from '../src/shared/node-canvas/view.js';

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

describe('zoomAround', () => {
	it('keeps the world point under the cursor fixed', () => {
		const view = { x: 30, y: -20, z: 0.8 };
		const at = { x: 250, y: 140 };
		const before = toWorldPoint(view, at);
		const next = zoomAround(view, 1.5, at);
		expect(next.z).toBeCloseTo(1.2);
		const after = toWorldPoint(next, at);
		expect(after.x).toBeCloseTo(before.x);
		expect(after.y).toBeCloseTo(before.y);
	});

	it('clamps to the zoom range', () => {
		expect(zoomAround({ x: 0, y: 0, z: 1 }, 100, { x: 0, y: 0 }).z).toBe(MAX_ZOOM);
		expect(zoomAround({ x: 0, y: 0, z: 1 }, 0.001, { x: 0, y: 0 }).z).toBe(MIN_ZOOM);
	});
});

describe('fitView', () => {
	it('centres the box and fits it inside the padded canvas', () => {
		const box = { minX: 100, minY: 50, maxX: 900, maxY: 450 };
		const size = { width: 500, height: 400 };
		const v = fitView(box, size, { pad: 50 });
		const tl = { x: box.minX * v.z + v.x, y: box.minY * v.z + v.y };
		const br = { x: box.maxX * v.z + v.x, y: box.maxY * v.z + v.y };
		expect(tl.x).toBeGreaterThanOrEqual(49.9);
		expect(br.x).toBeLessThanOrEqual(450.1);
		expect((tl.x + br.x) / 2).toBeCloseTo(250);
		expect((tl.y + br.y) / 2).toBeCloseTo(200);
	});

	it('never zooms a small graph past maxZoom', () => {
		expect(fitView({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, { width: 800, height: 600 }).z).toBe(1.1);
	});
});

describe('wirePath', () => {
	it('leaves the output and enters the input horizontally', () => {
		expect(wirePath({ x: 0, y: 0 }, { x: 200, y: 100 })).toBe('M0,0 C100,0 100,100 200,100');
	});

	it('keeps a minimum bend for ports that are stacked vertically', () => {
		expect(wirePath({ x: 10, y: 0 }, { x: 10, y: 80 })).toBe('M10,0 C50,0 -30,80 10,80');
	});
});
