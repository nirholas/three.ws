// @vitest-environment jsdom
// Every finished Forge model gets a poster: the frame standing in the result
// viewer, scaled to at most 640 px on a studio backdrop and posted to
// /api/forge-poster. It used to be built with the viewer's synchronous
// toDataURL (a full-size PNG encode of the WebGL canvas) and then a second
// synchronous WebP encode, both on the main thread right after the result
// appears, when the visitor is starting to orbit the model. In a five
// generation session on /forge (2026-12-08, desktop, software GL) that was
// 279 ms plus 57 ms of blocked main thread per model. The capture must use the
// asynchronous blob paths (model-viewer toBlob, createImageBitmap, canvas
// toBlob) and never the synchronous encoders.

import { describe, expect, it, vi } from 'vitest';
import { capturePosterFrame, POSTER_MAX_DIM } from '../src/forge-poster-frame.js';

function fakeCanvasDoc({ encodeType = 'image/webp' } = {}) {
	const made = [];
	const doc = {
		createElement(tag) {
			if (tag !== 'canvas') throw new Error('unexpected element ' + tag);
			const draws = [];
			const ctx = {
				createRadialGradient: () => ({ addColorStop() {} }),
				fillRect() {},
				drawImage: (...args) => draws.push(args),
				fillStyle: null,
			};
			const canvas = {
				width: 0,
				height: 0,
				draws,
				getContext: (kind) => (kind === '2d' ? ctx : null),
				toDataURL: vi.fn(() => 'data:image/png;base64,AAAA'),
				toBlob: vi.fn((cb, type) => cb(new Blob(['poster'], { type: type === 'image/webp' ? encodeType : type }))),
			};
			made.push(canvas);
			return canvas;
		},
	};
	return { doc, made };
}

function fakeViewer() {
	return {
		toBlob: vi.fn(async () => new Blob(['png-bytes'], { type: 'image/png' })),
		toDataURL: vi.fn(() => 'data:image/png;base64,AAAA'),
	};
}

describe('capturePosterFrame', () => {
	it('builds the poster from the asynchronous blob paths, never a synchronous encode', async () => {
		const viewer = fakeViewer();
		const { doc, made } = fakeCanvasDoc();
		const bitmap = { width: 1280, height: 960, close: vi.fn() };
		const createBitmap = vi.fn(async () => bitmap);
		const frame = await capturePosterFrame(viewer, { doc, createBitmap });
		expect(viewer.toDataURL).not.toHaveBeenCalled();
		expect(viewer.toBlob).toHaveBeenCalledTimes(1);
		expect(made).toHaveLength(1);
		expect(made[0].toDataURL).not.toHaveBeenCalled();
		expect(made[0].toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.85);
		expect(frame).toMatch(/^data:image\/webp;base64,/);
		expect(bitmap.close).toHaveBeenCalled();
	});

	it('scales the longest side to the poster size and keeps the aspect', async () => {
		const { doc, made } = fakeCanvasDoc();
		const bitmap = { width: 1280, height: 960, close() {} };
		await capturePosterFrame(fakeViewer(), { doc, createBitmap: async () => bitmap });
		expect([made[0].width, made[0].height]).toEqual([POSTER_MAX_DIM, 480]);
		expect(made[0].draws.at(-1)).toEqual([bitmap, 0, 0, POSTER_MAX_DIM, 480]);
	});

	it('never scales a small frame up', async () => {
		const { doc, made } = fakeCanvasDoc();
		await capturePosterFrame(fakeViewer(), { doc, createBitmap: async () => ({ width: 300, height: 200, close() {} }) });
		expect([made[0].width, made[0].height]).toEqual([300, 200]);
	});

	it('sends a PNG when the browser cannot encode WebP', async () => {
		const { doc } = fakeCanvasDoc({ encodeType: 'image/png' });
		const frame = await capturePosterFrame(fakeViewer(), { doc, createBitmap: async () => ({ width: 800, height: 800, close() {} }) });
		expect(frame).toMatch(/^data:image\/png;base64,/);
	});

	it('gives up quietly when the frame cannot be read', async () => {
		const viewer = fakeViewer();
		viewer.toBlob.mockRejectedValueOnce(new Error('context lost'));
		const { doc } = fakeCanvasDoc();
		await expect(capturePosterFrame(viewer, { doc, createBitmap: async () => ({ width: 1, height: 1, close() {} }) })).resolves.toBeNull();
	});
});
