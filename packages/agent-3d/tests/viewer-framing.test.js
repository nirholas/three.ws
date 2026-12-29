/**
 * Viewer framing geometry — unit tests for computeFramingExtent.
 *
 * The pure helper decides the visible vertical extent + look-at height the
 * camera frames. `full` must stay byte-for-byte identical to the legacy inline
 * math (so every existing embed is unchanged); `portrait` crops to
 * head-to-mid-thigh so an avatar fills a wide/short card.
 */

import { describe, it, expect } from 'vitest';
import { computeFitDistance, computeFramingExtent, computeFramingWidth } from '../src/viewer/framing.js';

describe('computeFramingExtent — full (default)', () => {
	it('is the legacy full-body framing: baseY at the vertical centre, full height', () => {
		// setContent works in recentered coords: crown at +H/2, so baseY must be 0.
		const H = 1.8;
		const { visH, baseY } = computeFramingExtent(H, H / 2, 'full');
		expect(visH).toBe(H);
		expect(baseY).toBeCloseTo(0, 12);
	});

	it('reduces to bbCenter.y when topY is the box max (frameContent coords)', () => {
		// frameContent passes topY = box.max.y; baseY must equal the box centre.
		const H = 2;
		const boxMaxY = 1.4; // centre = boxMaxY - H/2 = 0.4
		const { visH, baseY } = computeFramingExtent(H, boxMaxY, 'full');
		expect(visH).toBe(H);
		expect(baseY).toBeCloseTo(0.4, 12);
	});

	it('defaults to full when no mode is given', () => {
		const H = 1.7;
		expect(computeFramingExtent(H, H / 2)).toEqual(computeFramingExtent(H, H / 2, 'full'));
	});
});

describe('computeFramingExtent — portrait', () => {
	const H = 1.8;
	const top = H / 2; // recentered crown
	const { visH, baseY } = computeFramingExtent(H, top, 'portrait');

	it('shows a cropped slice of the body, not the whole height', () => {
		expect(visH).toBeLessThan(H);
		expect(visH).toBeGreaterThan(H * 0.4); // head-to-mid-thigh, not a tight headshot
		expect(visH).toBeCloseTo(H * 0.62, 6);
	});

	it('raises the look-at above the body centre so the head sits high in frame', () => {
		expect(baseY).toBeGreaterThan(0); // above centre (which is 0 for full)
	});

	it('keeps the crown inside the framed window (with a little headroom)', () => {
		// Visible window spans [baseY - visH/2, baseY + visH/2]; its top must sit
		// at or just above the crown so the head is never clipped.
		const windowTop = baseY + visH / 2;
		expect(windowTop).toBeGreaterThanOrEqual(top);
		expect(windowTop).toBeCloseTo(top + H * 0.04, 6); // exactly the headroom
	});

	it('scales linearly with body height', () => {
		const a = computeFramingExtent(2, 1, 'portrait');
		const b = computeFramingExtent(4, 2, 'portrait');
		expect(b.visH).toBeCloseTo(a.visH * 2, 9);
		expect(b.baseY).toBeCloseTo(a.baseY * 2, 9);
	});
});

describe('computeFramingWidth', () => {
	const H = 1.8;

	it('full mode returns the raw width unchanged (whole-body framing is untouched)', () => {
		expect(computeFramingWidth(0.5, H, 'full')).toBe(0.5);
		expect(computeFramingWidth(1.6, H, 'full')).toBe(1.6); // even a T-pose width
		expect(computeFramingWidth(0.5, H)).toBe(0.5); // defaults to full
	});

	it('portrait mode leaves a natural arms-down width unchanged', () => {
		// Real arms-down humanoids are ~0.25–0.35× height — well under the cap.
		const naturalWidth = H * 0.3;
		expect(computeFramingWidth(naturalWidth, H, 'portrait')).toBe(naturalWidth);
	});

	it('portrait mode caps an arms-out T-pose width so it cannot blow out the frame', () => {
		// A Mixamo T-pose measures ~0.85–1.0× height; it must be clamped.
		const tPoseWidth = H * 0.9;
		const capped = computeFramingWidth(tPoseWidth, H, 'portrait');
		expect(capped).toBeLessThan(tPoseWidth);
		expect(capped).toBeCloseTo(H * 0.55, 9);
	});

	it('the cap sits above any natural standing width but below a T-pose', () => {
		// Boundary intent: 0.35 (broad shoulders) passes through; 0.85 (arms out)
		// is clamped. The 0.55 threshold separates them.
		expect(computeFramingWidth(H * 0.35, H, 'portrait')).toBeCloseTo(H * 0.35, 9);
		expect(computeFramingWidth(H * 0.85, H, 'portrait')).toBeCloseTo(H * 0.55, 9);
	});

	it('scales the cap linearly with body height', () => {
		expect(computeFramingWidth(10, 2, 'portrait')).toBeCloseTo(2 * 0.55, 9);
		expect(computeFramingWidth(10, 4, 'portrait')).toBeCloseTo(4 * 0.55, 9);
	});
});

describe('computeFitDistance', () => {
	const vFovRad = (45 * Math.PI) / 180;
	const aspect = 1000 / 420; // a wide viewer card
	const tanV = Math.tan(vFovRad / 2);
	const tanH = tanV * aspect;

	// Project a point (camera on +Z at `dist`, looking at the origin) to NDC.
	const ndc = (x, y, z, dist) => ({ x: x / (dist - z) / tanH, y: y / (dist - z) / tanV });

	it('keeps the near face of a deep, unrigged prop inside the frame', () => {
		// A Forge object such as a desk telephone: about as deep as it is tall.
		const w = 1, h = 0.8, d = 0.7;
		const { dist } = computeFitDistance({ visH: h, width: w, depth: d, vFovRad, aspect, rigged: false });
		for (const sx of [-1, 1]) {
			for (const sy of [-1, 1]) {
				const p = ndc((sx * w) / 2, (sy * h) / 2, d / 2, dist);
				expect(Math.abs(p.x)).toBeLessThanOrEqual(1);
				expect(Math.abs(p.y)).toBeLessThanOrEqual(1);
			}
		}
	});

	it('leaves a rigged avatar at exactly the distance it always had', () => {
		const h = 1.8, w = 0.5, d = 0.3, usableFrac = 0.8;
		const legacy = Math.max((((h / 2) * 1.25) / usableFrac) / tanV, ((w / 2) * 1.15) / tanH);
		const { dist, extentV } = computeFitDistance({ visH: h, width: w, depth: d, vFovRad, aspect, usableFrac, rigged: true });
		expect(dist).toBeCloseTo(legacy, 12);
		expect(extentV).toBeCloseTo(((h / 2) * 1.25) / usableFrac, 12);
	});

	it('treats a model as rigged when the caller does not say', () => {
		const args = { visH: 1, width: 1, depth: 1, vFovRad, aspect };
		expect(computeFitDistance(args)).toEqual(computeFitDistance({ ...args, rigged: true }));
	});
});
