// The creator's scan preview draws while something changes and then stops, so
// a still preview of a 70k-splat scan does not redraw sixty times a second
// while the person reads the controls. A few trailing draws after it settles
// let Spark's background sort (started by the last camera move) reach the
// screen before drawing stops.
// Regression (2026-12-05): with a time window alone, software GL drew one or
// two multi-second frames after the scan loaded and stopped, and the preview
// showed the crop box with no person in it until the first drag.
import { describe, expect, it } from 'vitest';
import { createDrawScheduler } from '../src/splat-avatar/draw-scheduler.js';

const run = (s, from, to, step = 16) => {
	const drawn = [];
	for (let t = from; t <= to; t += step) if (s.shouldDraw(t)) drawn.push(t);
	return drawn;
};

describe('createDrawScheduler', () => {
	it('draws every frame while changes keep arriving', () => {
		const s = createDrawScheduler({ activeMs: 1000, minFrames: 0, trailingMs: [500] });
		s.invalidate(0);
		const frames = run(s, 0, 992);
		expect(frames).toHaveLength(63);
	});

	it('draws the trailing frames once each after the active window, then stops', () => {
		const s = createDrawScheduler({ activeMs: 1000, minFrames: 0, trailingMs: [400, 1000] });
		s.invalidate(0);
		run(s, 0, 999, 1);
		const later = run(s, 1000, 10_000, 1);
		expect(later).toEqual([1400, 2000]);
	});

	it('restarts the active window on a new change, trailing draws included', () => {
		const s = createDrawScheduler({ activeMs: 1000, minFrames: 0, trailingMs: [400] });
		s.invalidate(0);
		run(s, 0, 5000, 1);
		expect(s.shouldDraw(6000)).toBe(false);
		s.invalidate(6000);
		expect(s.shouldDraw(6001)).toBe(true);
		expect(run(s, 7000, 9000, 1)).toEqual([7400]);
	});

	it('collapses trailing draws that fall due in one late frame into a single draw', () => {
		const s = createDrawScheduler({ activeMs: 1000, minFrames: 0, trailingMs: [100, 200, 300] });
		s.invalidate(0);
		expect(s.shouldDraw(5000)).toBe(true);
		expect(s.shouldDraw(5016)).toBe(false);
	});

	it('keeps drawing for the frame floor when every frame is slower than the time window', () => {
		const s = createDrawScheduler({ activeMs: 1500, minFrames: 5, trailingMs: [] });
		s.invalidate(0);
		const frames = run(s, 0, 60_000, 3000);
		expect(frames).toEqual([0, 3000, 6000, 9000, 12000]);
	});

	it('counts the frame floor from the latest change', () => {
		const s = createDrawScheduler({ activeMs: 0, minFrames: 3, trailingMs: [] });
		s.invalidate(0);
		expect([s.shouldDraw(1), s.shouldDraw(2)]).toEqual([true, true]);
		s.invalidate(3);
		expect(run(s, 4, 20, 1)).toEqual([4, 5, 6]);
	});

	it('is idle until the first change', () => {
		const s = createDrawScheduler();
		expect(s.shouldDraw(0)).toBe(false);
		expect(s.shouldDraw(10_000)).toBe(false);
	});
});
