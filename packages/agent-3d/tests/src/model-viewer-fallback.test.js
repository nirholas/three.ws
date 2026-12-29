// @vitest-environment jsdom
//
// Tests the shared <model-viewer> error fallback.
import { describe, it, expect, vi } from 'vitest';
import { wireModelViewerFallback, DEFAULT_AVATAR_GLB } from '../../src/shared/model-viewer-fallback.js';

function makeViewer(src) {
	const mv = document.createElement('model-viewer');
	mv.setAttribute('src', src);
	document.body.appendChild(mv);
	return mv;
}

describe('wireModelViewerFallback', () => {
	it('swaps src to the default avatar and calls onFallback on the first error', () => {
		const mv = makeViewer('https://three.ws/api/avatars/abc/glb');
		const onFallback = vi.fn();
		const onFinalError = vi.fn();
		wireModelViewerFallback(mv, { onFallback, onFinalError });

		mv.dispatchEvent(new Event('error'));

		expect(mv.getAttribute('src')).toBe(DEFAULT_AVATAR_GLB);
		expect(onFallback).toHaveBeenCalledTimes(1);
		expect(onFinalError).not.toHaveBeenCalled();
	});

	it('calls onFinalError and stops swapping src when the fallback also errors', () => {
		const mv = makeViewer('https://three.ws/api/avatars/abc/glb');
		const onFallback = vi.fn();
		const onFinalError = vi.fn();
		wireModelViewerFallback(mv, { onFallback, onFinalError });

		mv.dispatchEvent(new Event('error'));
		mv.dispatchEvent(new Event('error'));

		expect(mv.getAttribute('src')).toBe(DEFAULT_AVATAR_GLB);
		expect(onFallback).toHaveBeenCalledTimes(1);
		expect(onFinalError).toHaveBeenCalledTimes(1);
	});

	it('goes straight to onFinalError when the src is already the default avatar', () => {
		const mv = makeViewer(DEFAULT_AVATAR_GLB);
		const onFallback = vi.fn();
		const onFinalError = vi.fn();
		wireModelViewerFallback(mv, { onFallback, onFinalError });

		mv.dispatchEvent(new Event('error'));

		expect(onFallback).not.toHaveBeenCalled();
		expect(onFinalError).toHaveBeenCalledTimes(1);
	});

	it('does nothing when no viewer is passed', () => {
		expect(() => wireModelViewerFallback(null, {})).not.toThrow();
	});
});
