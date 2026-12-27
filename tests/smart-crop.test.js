// src/lib/smart-crop.js: the crop math (adapted from fal-ai-community/smart-crop,
// MIT), the no-network focal point, and the optional bring-your-own-key Moondream
// call with its fallback.

import { describe, expect, it } from 'vitest';
import { MOONDREAM_ENDPOINT, calculateCrop, findFocalPoint, localFocalPoint, moondreamFocalPoint, parseAspect } from '../src/lib/smart-crop.js';

/** An RGBA buffer filled with `bg`, with a `fg` rectangle painted on it. */
function image(width, height, { bg = [255, 255, 255, 255], fg = [20, 30, 200, 255], rect = null } = {}) {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let i = 0; i < width * height; i++) data.set(bg, i * 4);
	if (rect) {
		for (let y = rect.y; y < rect.y + rect.h; y++) for (let x = rect.x; x < rect.x + rect.w; x++) data.set(fg, (y * width + x) * 4);
	}
	return { data, width, height };
}

describe('parseAspect', () => {
	it('reads numbers and W:H strings', () => {
		expect(parseAspect(1)).toBe(1);
		expect(parseAspect('16:9')).toBeCloseTo(16 / 9);
		expect(parseAspect('4/5')).toBeCloseTo(0.8);
		expect(parseAspect(' 3x2 ')).toBeCloseTo(1.5);
	});

	it('rejects anything else', () => {
		for (const bad of [0, -1, Number.NaN, '16:0', 'wide', null, undefined]) expect(() => parseAspect(bad)).toThrow(/aspect/);
	});
});

describe('calculateCrop', () => {
	it('takes the full height of a landscape image for a square, centred on the focal point', () => {
		expect(calculateCrop(1920, 1080, 0.5, 0.5, '1:1')).toEqual({ x: 420, y: 0, width: 1080, height: 1080 });
		expect(calculateCrop(1920, 1080, 0.3, 0.5, 1)).toEqual({ x: 576 - 540, y: 0, width: 1080, height: 1080 });
	});

	it('clamps the crop inside the image when the focal point is near an edge', () => {
		expect(calculateCrop(1920, 1080, 0.02, 0.5, '1:1')).toEqual({ x: 0, y: 0, width: 1080, height: 1080 });
		expect(calculateCrop(1920, 1080, 0.99, 0.5, '1:1')).toEqual({ x: 840, y: 0, width: 1080, height: 1080 });
	});

	it('takes the full width of a portrait image for a wide crop', () => {
		const c = calculateCrop(1000, 2000, 0.5, 0.1, '16:9');
		expect(c.width).toBe(1000);
		expect(c.height).toBeCloseTo(562.5);
		expect(c.x).toBe(0);
		expect(c.y).toBe(0);
		const low = calculateCrop(1000, 2000, 0.5, 0.75, '16:9');
		expect(low.y).toBeCloseTo(1500 - 562.5 / 2);
	});

	it('returns the whole image when it already has the target aspect, and treats a bad focal point as the centre', () => {
		expect(calculateCrop(800, 600, 0.9, 0.9, '4:3')).toEqual({ x: 0, y: 0, width: 800, height: 600 });
		expect(calculateCrop(200, 100, Number.NaN, 7, 1)).toEqual({ x: 50, y: 0, width: 100, height: 100 });
	});
});

describe('localFocalPoint', () => {
	it('uses the alpha centroid when the image has a transparent background', () => {
		const img = image(100, 50, { bg: [0, 0, 0, 0], fg: [180, 120, 60, 255], rect: { x: 10, y: 10, w: 20, h: 30 } });
		const p = localFocalPoint(img);
		expect(p.source).toBe('alpha');
		expect(p.x).toBeCloseTo(0.2, 2);
		expect(p.y).toBeCloseTo(0.5, 2);
	});

	it('finds an object on an opaque background from edge energy and colour distance', () => {
		const img = image(120, 80, { rect: { x: 80, y: 40, w: 24, h: 24 } });
		const p = localFocalPoint(img);
		expect(p.source).toBe('saliency');
		expect(p.x).toBeGreaterThan(0.66);
		expect(p.x).toBeLessThan(0.88);
		expect(p.y).toBeGreaterThan(0.5);
		expect(p.y).toBeLessThan(0.82);
	});

	it('falls back to the centre for a flat image or an empty buffer', () => {
		expect(localFocalPoint(image(64, 64))).toEqual({ x: 0.5, y: 0.5, source: 'center' });
		expect(localFocalPoint({ data: new Uint8ClampedArray(0), width: 0, height: 0 })).toEqual({ x: 0.5, y: 0.5, source: 'center' });
	});

	it('puts a square crop of a wide frame around an off-centre subject', () => {
		const img = image(200, 100, { bg: [0, 0, 0, 0], rect: { x: 150, y: 20, w: 30, h: 60 } });
		const p = localFocalPoint(img);
		const crop = calculateCrop(200, 100, p.x, p.y, 1);
		expect(crop.x).toBe(100);
		expect(crop.x + crop.width).toBeGreaterThanOrEqual(180);
	});
});

describe('Moondream focal point (bring your own fal key)', () => {
	const okFetch = (body, calls = []) => async (url, init) => {
		calls.push({ url, init });
		return { ok: true, status: 200, json: async () => body };
	};

	it('sends the image and prompt to fal with the caller key and reads the first point', async () => {
		const calls = [];
		const p = await moondreamFocalPoint('https://example.com/a.jpg', { falKey: ' fal-test-key ', fetchImpl: okFetch({ points: [{ x: 0.31, y: 0.62 }] }, calls) });
		expect(p).toEqual({ x: 0.31, y: 0.62, source: 'moondream' });
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe(MOONDREAM_ENDPOINT);
		expect(calls[0].init.headers.authorization).toBe('Key fal-test-key');
		expect(JSON.parse(calls[0].init.body)).toEqual({ image_url: 'https://example.com/a.jpg', prompt: 'focal point' });
	});

	it('refuses to call without a key and rejects an unusable answer', async () => {
		await expect(moondreamFocalPoint('https://example.com/a.jpg', {})).rejects.toThrow(/fal key/);
		await expect(moondreamFocalPoint('https://example.com/a.jpg', { falKey: 'k', fetchImpl: okFetch({ points: [] }) })).rejects.toThrow(/no usable point/);
		await expect(moondreamFocalPoint('https://example.com/a.jpg', { falKey: 'k', fetchImpl: okFetch({ points: [{ x: 1.4, y: 0.2 }] }) })).rejects.toThrow(/no usable point/);
		const denied = async () => ({ ok: false, status: 401, json: async () => ({}) });
		await expect(moondreamFocalPoint('https://example.com/a.jpg', { falKey: 'k', fetchImpl: denied })).rejects.toThrow(/401/);
	});

	it('falls back to the local point, with the reason, when Moondream fails', async () => {
		const failing = async () => {
			throw new Error('network down');
		};
		const p = await findFocalPoint('https://example.com/a.jpg', { falKey: 'k', fetchImpl: failing });
		expect(p.source).toBe('center');
		expect(p.error).toMatch(/network down/);
	});

	it('never calls the network without a key', async () => {
		let called = false;
		const p = await findFocalPoint('https://example.com/a.jpg', {
			fetchImpl: async () => {
				called = true;
				return { ok: true, json: async () => ({}) };
			},
		});
		expect(called).toBe(false);
		expect(p.source).toBe('center');
	});
});
