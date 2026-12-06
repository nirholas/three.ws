// The creator's scan preview tells the person when the browser takes its
// WebGL context away, and releases that context itself when rigging finishes.
// Regression (2026-12-06): the release went through three.js forceContextLoss
// with the loss listener still attached, so every successful rig ended on
// "The browser reclaimed the preview's graphics context" covering the rigged
// avatar, and the wave clip could not be seen (scripts/splat-avatar-e2e.mjs).
import { describe, expect, it } from 'vitest';
import { watchContextLoss } from '../src/splat-avatar/context-loss.js';

const lose = (target) => {
	const e = new Event('webglcontextlost', { cancelable: true });
	target.dispatchEvent(e);
	return e;
};

describe('watchContextLoss', () => {
	it('reports a loss the browser causes and keeps the context restorable', () => {
		const canvas = new EventTarget();
		const seen = [];
		watchContextLoss(canvas, () => seen.push('lost'));
		const e = lose(canvas);
		expect(seen).toEqual(['lost']);
		expect(e.defaultPrevented).toBe(true);
	});

	it('reports a loss once even if the browser fires twice', () => {
		const canvas = new EventTarget();
		let count = 0;
		watchContextLoss(canvas, () => { count += 1; });
		lose(canvas);
		lose(canvas);
		expect(count).toBe(1);
	});

	it('stays silent when the page releases the context itself', () => {
		const canvas = new EventTarget();
		let count = 0;
		const watch = watchContextLoss(canvas, () => { count += 1; });
		// disposePreview: release first, then forceContextLoss fires the event.
		watch.release();
		lose(canvas);
		expect(count).toBe(0);
	});
});
