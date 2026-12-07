// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import {
	keyboardInset,
	installKeyboardInset,
	prefersNativeShare,
	shareNatively,
	KB_INSET_VAR,
	applyViewerPoster,
} from '../src/forge-mobile.js';

// src/forge-mobile.js: the on-screen keyboard inset that keeps the sticky
// Generate button above the keys, and the platform share sheet on phones.
// The browser half (a real page at 360 wide) is tests/e2e/forge-mobile.spec.js.

function fakeViewport({ innerHeight = 740, height = 740, offsetTop = 0 } = {}) {
	const listeners = {};
	const vv = {
		height,
		offsetTop,
		addEventListener: (t, fn) => (listeners[t] ||= []).push(fn),
		removeEventListener: (t, fn) => (listeners[t] = (listeners[t] || []).filter((f) => f !== fn)),
		emit: (t) => (listeners[t] || []).forEach((fn) => fn()),
		listeners,
	};
	return { innerHeight, visualViewport: vv, document };
}

describe('keyboardInset', () => {
	it('is the part of the layout viewport under the keyboard', () => {
		expect(keyboardInset(fakeViewport({ height: 420 }))).toBe(320);
	});

	it('is 0 with the keyboard closed, under pinch zoom, or without visualViewport', () => {
		expect(keyboardInset(fakeViewport())).toBe(0);
		// Zoomed in 2x and panned to the middle: the visual viewport is half as
		// tall but its bottom is still above the layout viewport's bottom only by
		// the pan, which is not a keyboard; offsetTop + height == innerHeight here.
		expect(keyboardInset(fakeViewport({ height: 370, offsetTop: 370 }))).toBe(0);
		expect(keyboardInset({ innerHeight: 740 })).toBe(0);
	});

	it('ignores sub-pixel rounding from fractional device pixel ratios', () => {
		expect(keyboardInset(fakeViewport({ height: 737.5 }))).toBe(0);
	});
});

describe('installKeyboardInset', () => {
	it('publishes the inset on the root and follows the keyboard', () => {
		const win = fakeViewport();
		const stop = installKeyboardInset(win);
		const root = document.documentElement;
		expect(root.style.getPropertyValue(KB_INSET_VAR)).toBe('0px');
		win.visualViewport.height = 400;
		win.visualViewport.emit('resize');
		expect(root.style.getPropertyValue(KB_INSET_VAR)).toBe('340px');
		win.visualViewport.height = 740;
		win.visualViewport.emit('scroll');
		expect(root.style.getPropertyValue(KB_INSET_VAR)).toBe('0px');
		stop();
		expect(root.style.getPropertyValue(KB_INSET_VAR)).toBe('');
		expect(win.visualViewport.listeners.resize).toHaveLength(0);
	});
});

function shareWindow({ share, canShare, coarse = true } = {}) {
	return {
		navigator: { share, canShare },
		matchMedia: (q) => ({ matches: q === '(pointer: coarse)' && coarse }),
	};
}

describe('prefersNativeShare', () => {
	it('uses the share sheet on a touch phone that has one', () => {
		expect(prefersNativeShare(shareWindow({ share: () => {} }))).toBe(true);
	});

	it('keeps the panel on a desktop with navigator.share and on browsers without it', () => {
		expect(prefersNativeShare(shareWindow({ share: () => {}, coarse: false }))).toBe(false);
		expect(prefersNativeShare(shareWindow({}))).toBe(false);
	});
});

describe('shareNatively', () => {
	const data = { title: 'A brass lantern', url: 'https://three.ws/forge/share/abc' };

	it('passes the link to the sheet and reports a completed share', async () => {
		const share = vi.fn().mockResolvedValue(undefined);
		expect(await shareNatively(data, shareWindow({ share }))).toBe('shared');
		expect(share).toHaveBeenCalledWith(data);
	});

	it('treats a dismissed sheet as the user choosing not to share', async () => {
		const share = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'AbortError' }));
		expect(await shareNatively(data, shareWindow({ share }))).toBe('cancelled');
	});

	it('asks for the fallback when the sheet refuses or the data cannot be shared', async () => {
		const refused = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
		expect(await shareNatively(data, shareWindow({ share: refused }))).toBe('unavailable');
		const share = vi.fn();
		expect(await shareNatively(data, shareWindow({ share, canShare: () => false }))).toBe('unavailable');
		expect(share).not.toHaveBeenCalled();
		expect(await shareNatively(data, shareWindow({}))).toBe('unavailable');
	});
});

describe('applyViewerPoster', () => {
	it('puts the still in the viewer and marks the shell, then clears both for a model without one', () => {
		document.body.innerHTML = '<div class="viewer-shell"><model-viewer></model-viewer></div>';
		const shell = document.querySelector('.viewer-shell');
		const viewer = document.querySelector('model-viewer');
		applyViewerPoster(viewer, shell, 'https://three.ws/cdn/forge/a/b.jpg?w=960');
		expect(viewer.getAttribute('poster')).toBe('https://three.ws/cdn/forge/a/b.jpg?w=960');
		expect(shell.classList.contains('has-poster')).toBe(true);
		// The next model has no preview: the previous model's still must not linger.
		applyViewerPoster(viewer, shell, null);
		expect(viewer.hasAttribute('poster')).toBe(false);
		expect(shell.classList.contains('has-poster')).toBe(false);
	});

	it('works without a shell', () => {
		document.body.innerHTML = '<model-viewer></model-viewer>';
		const viewer = document.querySelector('model-viewer');
		applyViewerPoster(viewer, null, 'https://three.ws/p.jpg');
		expect(viewer.getAttribute('poster')).toBe('https://three.ws/p.jpg');
	});
});
