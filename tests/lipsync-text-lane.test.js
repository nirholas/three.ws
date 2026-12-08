// startLipsync is the browser-TTS lipsync lane: text -> timed viseme sequence ->
// per-frame lerp on the avatar's viseme_* morphs. Its clock was hardwired to
// performance.now, so a caller that steps frames on its own clock (a headless
// proof on a starved software renderer, an offline render) could not drive it:
// at one frame every few seconds the lane jumped past whole words. The clock is
// now an optional argument; the default stays performance.now.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { startLipsync } from '../src/runtime/lipsync.js';

const VISEMES = ['viseme_sil', 'viseme_PP', 'viseme_FF', 'viseme_TH', 'viseme_DD', 'viseme_kk', 'viseme_CH', 'viseme_SS', 'viseme_nn', 'viseme_RR', 'viseme_aa', 'viseme_E', 'viseme_I', 'viseme_O', 'viseme_U'];

function avatar() {
	const head = {
		isMesh: true,
		morphTargetDictionary: Object.fromEntries(VISEMES.map((n, i) => [n, i])),
		morphTargetInfluences: VISEMES.map(() => 0),
	};
	const weight = (n) => head.morphTargetInfluences[head.morphTargetDictionary[n]];
	return { root: { traverse: (fn) => fn(head) }, weight };
}

let frames;
beforeEach(() => {
	frames = [];
	vi.stubGlobal('requestAnimationFrame', (fn) => frames.push(fn));
	vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => vi.unstubAllGlobals());

const tick = () => frames.splice(0).forEach((fn) => fn());

describe('startLipsync text lane', () => {
	it('follows a caller-supplied clock instead of wall time', () => {
		const { root, weight } = avatar();
		let ms = 0;
		// "ma": m -> viseme_PP over 0-80 ms, a -> viseme_aa over 80-160 ms.
		const run = startLipsync('ma', root, () => ms);
		for (let f = 0; f < 4; f++) { ms = 20 + f; tick(); }
		expect(weight('viseme_PP')).toBeGreaterThan(0.8);
		expect(weight('viseme_aa')).toBe(0);
		for (let f = 0; f < 4; f++) { ms = 100 + f; tick(); }
		expect(weight('viseme_aa')).toBeGreaterThan(0.8);
		expect(weight('viseme_PP')).toBeLessThan(0.2);
		run.stop();
		expect(VISEMES.every((n) => weight(n) === 0)).toBe(true);
	});

	it('holds the pose while the supplied clock is frozen', () => {
		const { root, weight } = avatar();
		const run = startLipsync('o', root, () => 40);
		for (let f = 0; f < 12; f++) tick();
		expect(weight('viseme_O')).toBeGreaterThan(0.99);
		run.stop();
	});

	it('defaults to performance.now when no clock is given', () => {
		const { root, weight } = avatar();
		const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
		const run = startLipsync('o', root);
		now.mockReturnValue(1040);
		for (let f = 0; f < 6; f++) tick();
		expect(weight('viseme_O')).toBeGreaterThan(0.9);
		run.stop();
		now.mockRestore();
	});
});
