// Framing math for the Forge viewer (src/forge-viewer/framing.js), pinned for
// boxes of extreme proportions and scale. model-viewer frames by bounding
// sphere, so nothing ever clips; what used to go wrong was shape: a flat model
// opened as an edge-on sliver and a long model along Z opened pointing at the
// camera. Every case here must open centred, unclipped and filling a sensible
// share of a square, a desktop and a phone-portrait viewport.

import { describe, it, expect } from 'vitest';
import { framingOrbitFor, projectFraming, DEFAULT_PHI_DEG, DEFAULT_THETA_DEG } from '../src/forge-viewer/framing.js';

const VIEWPORTS = { square: 1, desktop: 16 / 9, phone: 9 / 16 };

// [name, x, y, z] in metres. glTF is Y-up and Forge models face +Z.
const BOXES = [
	['cube', 1, 1, 1],
	['needle along X', 100, 1, 1],
	['needle along Y (tower)', 1, 100, 1],
	['needle along Z (sword)', 1, 1, 100],
	['flat sheet (rug)', 100, 1, 100],
	['coin', 1, 0.01, 1],
	['plate, wide in X', 1, 0.05, 0.4],
	['wall facing the camera', 100, 100, 1],
	['flat and deep (blade lying down)', 0.05, 0.02, 1],
	['2 mm part', 0.002, 0.001, 0.002],
	['400 m building', 400, 200, 400],
	['humanoid T-pose', 1.8, 1.8, 0.3],
	['car', 1.85, 1.3, 4.3],
];

const size = (x, y, z) => ({ x, y, z });

describe('framingOrbitFor + projectFraming: extreme proportions', () => {
	for (const [name, x, y, z] of BOXES) {
		for (const [vp, aspect] of Object.entries(VIEWPORTS)) {
			it(`${name} on a ${vp} viewport opens centred, unclipped and readable`, () => {
				const { thetaDeg, phiDeg } = framingOrbitFor(size(x, y, z));
				const f = projectFraming({ size: size(x, y, z), thetaDeg, phiDeg, aspect });
				expect(f.clipped, 'a corner leaves the frame').toBe(false);
				expect(Math.abs(f.midX), 'off centre horizontally').toBeLessThan(0.15);
				expect(Math.abs(f.midY), 'off centre vertically').toBeLessThan(0.15);
				// The model's dominant screen axis must span a real share of the frame
				// (not a speck).
				expect(Math.max(f.fillX, f.fillY), 'model is a speck').toBeGreaterThan(0.45);
				// And it must not read thinner on screen than its broadest face really
				// is: a needle is allowed to be a line, a coin is not. Screen extents
				// are compared in the same unit (fillX is a share of the width).
				const sw = f.fillX * aspect;
				const sh = f.fillY;
				const screenRatio = Math.min(sw, sh) / Math.max(sw, sh);
				const [, mid, big] = [x, y, z].sort((a, b) => a - b);
				expect(screenRatio, 'model reads as a sliver').toBeGreaterThan(0.45 * (mid / big));
			});
		}
	}
});

describe('framingOrbitFor: ordinary models keep the model-viewer default', () => {
	for (const [name, x, y, z] of [
		['cube', 1, 1, 1],
		['tower', 1, 100, 1],
		['humanoid T-pose', 1.8, 1.8, 0.3],
		['car', 1.85, 1.3, 4.3],
		['wall', 100, 100, 1],
	]) {
		it(`${name} opens at 0deg 75deg`, () => {
			const o = framingOrbitFor(size(x, y, z));
			expect(o.thetaDeg).toBe(DEFAULT_THETA_DEG);
			expect(o.phiDeg).toBe(DEFAULT_PHI_DEG);
			expect(o.orbit).toBe('0deg 75deg 105%');
		});
	}

	it('falls back to the default for a missing or degenerate size', () => {
		for (const bad of [null, undefined, {}, size(0, 0, 0), size(NaN, 1, 1), size(Infinity, 1, 1)]) {
			expect(framingOrbitFor(bad).orbit).toBe('0deg 75deg 105%');
		}
	});
});

describe('framingOrbitFor: shape rules', () => {
	it('looks down on flat models and more steeply the flatter they are', () => {
		const coin = framingOrbitFor(size(1, 0.01, 1)).phiDeg;
		const plate = framingOrbitFor(size(1, 0.2, 1)).phiDeg;
		const box = framingOrbitFor(size(1, 0.5, 1)).phiDeg;
		expect(coin).toBeLessThan(plate);
		expect(plate).toBeLessThan(box);
		expect(box).toBe(DEFAULT_PHI_DEG);
		// Never so steep that a flat model loses its sense of depth.
		expect(coin).toBeGreaterThanOrEqual(45);
	});

	it('turns a long model along Z side-on so it spans the frame', () => {
		expect(framingOrbitFor(size(1, 1, 100)).thetaDeg).toBe(90);
		expect(framingOrbitFor(size(0.05, 0.02, 1)).thetaDeg).toBe(90);
		// A car is long too, but its front view is the conventional one.
		expect(framingOrbitFor(size(1.85, 1.3, 4.3)).thetaDeg).toBe(0);
	});

	it('is scale invariant: the same shape frames the same at any size', () => {
		const a = framingOrbitFor(size(0.002, 0.0002, 0.002));
		const b = framingOrbitFor(size(2000, 200, 2000));
		expect(a).toEqual(b);
	});
});

describe('projectFraming mirrors model-viewer for the default orbit', () => {
	it('a unit cube at 0deg 75deg 105% sits where model-viewer puts it', () => {
		const f = projectFraming({ size: size(1, 1, 1), thetaDeg: 0, phiDeg: 75, aspect: 1 });
		// Radius = 1.05 * halfDiagonal / sin(15deg), as measured live on /forge for
		// the cube-like 03-nvidia-feed-high-tri model (radius 2.512 for 0.997 x 0.494 x 0.995).
		expect(f.radius).toBeCloseTo((1.05 * Math.sqrt(3)) / 2 / Math.sin(Math.PI / 12), 6);
		expect(f.fovDeg).toBeCloseTo(30, 6);
	});

	it('matches the live radius model-viewer chose for a measured Forge model', () => {
		// 03-nvidia-feed-high-tri on /forge, 2026-12-07: dims 0.997 x 0.494 x 0.9947,
		// model-viewer orbit radius 2.512 (its sphere is computed from real
		// vertices, so the box half-diagonal is an upper bound).
		const f = projectFraming({ size: size(0.997, 0.494, 0.9947), thetaDeg: 0, phiDeg: 75, aspect: 1 });
		// A box around real vertices is never smaller than their sphere, and for a
		// rounded generated model it is not wildly larger either.
		expect(f.radius).toBeGreaterThanOrEqual(2.512);
		expect(f.radius).toBeLessThan(2.512 / 0.75);
	});

	it('widens the field of view on a narrow viewport instead of clipping', () => {
		const wide = projectFraming({ size: size(100, 1, 1), thetaDeg: 0, phiDeg: 75, aspect: 16 / 9 });
		const phone = projectFraming({ size: size(100, 1, 1), thetaDeg: 0, phiDeg: 75, aspect: 9 / 16 });
		expect(phone.fovDeg).toBeGreaterThan(wide.fovDeg);
		expect(phone.clipped).toBe(false);
	});
});
