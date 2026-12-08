// The ?bench hook's readback (src/viewer/bench-hook.js) must hand back top-down,
// tightly packed RGBA on both backends, whatever row layout the renderer returns.
// WebGPU copies a texture into a buffer with each row padded to 256 bytes; some
// three.js builds strip that padding before readRenderTargetPixelsAsync returns
// and some do not. At 480 px wide (1920-byte rows) treating an already tight
// buffer as padded sheared every WebGPU hair shot into diagonal streaks.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { exposeViewerBench } from '../src/viewer/bench-hook.js';

const W = 3;
const H = 2;
const PADDED = 256; // ceil(3 * 4 / 256) * 256

// Pixel (x, y) of the image, top row first: R = x, G = y, B = 7, A = 255.
const expected = () => {
	const out = [];
	for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out.push(x, y, 7, 255);
	return out;
};

function gpuRows(stride, { lastRowPadded = true } = {}) {
	const length = lastRowPadded ? stride * H : stride * (H - 1) + W * 4;
	const raw = new Uint8Array(length).fill(99); // padding bytes must never leak in
	for (let y = 0; y < H; y++) {
		for (let x = 0; x < W; x++) raw.set([x, y, 7, 255], y * stride + x * 4);
	}
	return raw;
}

function webgpuViewer(raw) {
	return {
		backend: 'webgpu',
		activeCamera: new PerspectiveCamera(),
		scene: new Scene(),
		renderer: {
			getRenderTarget: () => null,
			setRenderTarget: () => {},
			render: () => {},
			readRenderTargetPixelsAsync: async () => raw,
		},
	};
}

describe('bench hook readback', () => {
	beforeAll(() => {
		globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
	});
	afterEach(() => {
		delete globalThis.window;
	});

	const capture = async (viewer) => {
		globalThis.window = {};
		exposeViewerBench(viewer);
		return globalThis.window.__viewerBench.capture(W, H);
	};

	it('keeps a tightly packed WebGPU readback as it is', async () => {
		expect(await capture(webgpuViewer(gpuRows(W * 4)))).toEqual(expected());
	});

	it('strips 256-byte row padding from a padded WebGPU readback', async () => {
		expect(await capture(webgpuViewer(gpuRows(PADDED)))).toEqual(expected());
	});

	it('strips row padding when the last row is not padded', async () => {
		expect(await capture(webgpuViewer(gpuRows(PADDED, { lastRowPadded: false })))).toEqual(
			expected(),
		);
	});

	it('flips a WebGL readback to top-down', async () => {
		const viewer = webgpuViewer(null);
		viewer.backend = 'webgl';
		viewer.renderer.readRenderTargetPixels = vi.fn((rt, x, y, w, h, out) => {
			// WebGL reads bottom row first.
			for (let row = 0; row < h; row++) {
				for (let col = 0; col < w; col++)
					out.set([col, h - 1 - row, 7, 255], (row * w + col) * 4);
			}
		});
		expect(await capture(viewer)).toEqual(expected());
	});
});
