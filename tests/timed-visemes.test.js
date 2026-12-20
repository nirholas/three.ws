// Exact lip sync timeline from Grok text to speech timestamps
// (src/voice/timed-visemes.js). The "Hello world." timings are xAI's documented
// example (tests/fixtures/xai/tts-with-timestamps.json); the other inputs are
// hand-laid timings that isolate one rule each.

import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { VISEME_SHAPES, sampleVisemes } from '../src/voice/viseme-fallback.js';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/xai/tts-with-timestamps.json', import.meta.url), 'utf8'));
const { graph_chars: CHARS, graph_times: TIMES } = FIXTURE.response.audio_timestamps;

let mod;
beforeAll(async () => {
	globalThis.requestAnimationFrame ??= (fn) => setTimeout(() => fn(), 0);
	globalThis.cancelAnimationFrame ??= (id) => clearTimeout(id);
	mod = await import('../src/voice/timed-visemes.js');
});

// Lay one character per `step` seconds, back to back.
function evenTimes(text, step = 0.07, from = 0) {
	const chars = [...text];
	return { chars, times: chars.map((_, i) => [from + i * step, from + (i + 1) * step]) };
}

const shapeOf = (key) => ({ open: key.open, wide: key.wide, round: key.round });

describe('visemesFromTimestamps on the documented "Hello world."', () => {
	it('keys each mouth-shape change at the exact start xAI reported', () => {
		const tl = mod.visemesFromTimestamps(CHARS, TIMES);
		const byChar = (i) => tl.keys.find((k) => k.c === i);
		// H at 0.00, e at 0.06, the double l merges into one key at 0.12, o at 0.24.
		expect(byChar(0).t).toBe(0);
		expect(byChar(1).t).toBe(0.06);
		expect(byChar(2).t).toBe(0.12);
		expect(byChar(3)).toBeUndefined();
		expect(byChar(4).t).toBe(0.24);
		expect(shapeOf(byChar(4))).toEqual(VISEME_SHAPES.o);
		// The 60 ms word space is under the rest threshold, so no rest between words.
		expect(tl.keys.some((k) => k.t > 0.3 && k.t < 0.4 && k.open === 0 && k.round === 0 && k.wide === 0)).toBe(false);
		// w is a rounded lip shape at 0.40, o rounds at 0.48.
		expect(byChar(6).t).toBe(0.4);
		expect(byChar(6).round).toBeGreaterThan(0.5);
		expect(shapeOf(byChar(7))).toEqual(VISEME_SHAPES.o);
	});

	it('rests where the final period begins and ends at the clip duration', () => {
		const tl = mod.visemesFromTimestamps(CHARS, TIMES);
		const last = tl.keys.at(-1);
		expect(shapeOf(last)).toEqual(VISEME_SHAPES.rest);
		expect(last.t).toBe(0.78);
		expect(tl.duration).toBe(0.92);
	});

	it('keeps key times monotonic', () => {
		const tl = mod.visemesFromTimestamps(CHARS, TIMES);
		for (let i = 1; i < tl.keys.length; i++) expect(tl.keys[i].t).toBeGreaterThan(tl.keys[i - 1].t);
	});

	it('samples to known shapes at known instants', () => {
		const tl = mod.visemesFromTimestamps(CHARS, TIMES);
		// Inside the first 40% of the "o" key (0.24 to 0.40) the mouth holds o.
		expect(sampleVisemes(tl, 0.26)).toEqual(VISEME_SHAPES.o);
		// By the start of w the mouth has fully reached w's rounded shape.
		const w = tl.keys.find((k) => k.c === 6);
		expect(sampleVisemes(tl, 0.4)).toEqual(shapeOf(w));
		// After the last spoken character the mouth is closed.
		expect(sampleVisemes(tl, 0.85)).toEqual(VISEME_SHAPES.rest);
		expect(sampleVisemes(tl, 0)).toEqual(VISEME_SHAPES.rest);
	});
});

describe('the rules, one input each', () => {
	it('closes the mouth on m, b and p', () => {
		const { chars, times } = evenTimes('ma bo pi');
		const tl = mod.visemesFromTimestamps(chars, times);
		for (const i of [0, 3, 6]) {
			const key = tl.keys.find((k) => k.c === i);
			expect(shapeOf(key)).toEqual(VISEME_SHAPES.closed);
			expect(key.open).toBe(0);
		}
	});

	it('rounds the lips on o and u', () => {
		const { chars, times } = evenTimes('so du');
		const tl = mod.visemesFromTimestamps(chars, times);
		expect(shapeOf(tl.keys.find((k) => k.c === 1))).toEqual(VISEME_SHAPES.o);
		expect(shapeOf(tl.keys.find((k) => k.c === 4))).toEqual(VISEME_SHAPES.u);
	});

	it('inserts a rest in a gap over 80 ms and not in one under it', () => {
		const chars = ['a', 'a', 'e', 'o'];
		const times = [[0, 0.1], [0.1, 0.2], [0.25, 0.3], [0.5, 0.6]];
		const tl = mod.visemesFromTimestamps(chars, times);
		const rests = tl.keys.filter((k) => k.open === 0 && k.wide === 0 && k.round === 0).map((k) => k.t);
		// 50 ms between a and e: no rest. 200 ms between e and o: rest at e's end.
		expect(rests).toEqual([0.3, 0.6]);
	});

	it('opens with a rest when speech starts after zero, so nothing moves early', () => {
		const { chars, times } = evenTimes('hi', 0.1, 0.25);
		const tl = mod.visemesFromTimestamps(chars, times);
		expect(tl.keys[0]).toMatchObject({ t: 0, ...VISEME_SHAPES.rest });
		expect(sampleVisemes(tl, 0.1)).toEqual(VISEME_SHAPES.rest);
	});

	it('treats speech tags as silence, not as letters to mouth', () => {
		const { chars, times } = evenTimes('ok [pause] no', 0.05);
		const tl = mod.visemesFromTimestamps(chars, times);
		const tagIdx = new Set([3, 4, 5, 6, 7, 8, 9]);
		expect(tl.keys.some((k) => tagIdx.has(k.c) && k.open > 0)).toBe(false);
		// The tag spans 7 x 50 ms plus two spaces: long enough to rest where "ok" ends.
		expect(tl.keys.some((k) => Math.abs(k.t - 0.1) < 1e-9 && k.open === 0 && k.round === 0)).toBe(true);
	});

	it('handles accented, non-Latin and multi-code-unit characters', () => {
		expect(mod.classOfGraph('É')).toBe('e');
		expect(mod.classOfGraph('ö')).toBe('o');
		expect(mod.classOfGraph('你')).toBe('e');
		expect(mod.classOfGraph('😀')).toBeNull();
		expect(mod.classOfGraph(' ')).toBeNull();
		expect(mod.classOfGraph('\u00a0')).toBeNull();
		const { chars, times } = evenTimes('café 😀 ok');
		const tl = mod.visemesFromTimestamps(chars, times);
		expect(shapeOf(tl.keys.find((k) => k.c === 3))).toEqual(VISEME_SHAPES.e);
		for (let i = 1; i < tl.keys.length; i++) expect(tl.keys[i].t).toBeGreaterThan(tl.keys[i - 1].t);
	});

	it('returns a single rest for empty or silent input', () => {
		expect(mod.visemesFromTimestamps([], []).keys).toEqual([{ t: 0, c: 0, ...VISEME_SHAPES.rest }]);
		expect(mod.visemesFromTimestamps(['.', ' '], [[0, 0.1], [0.1, 0.2]]).keys).toHaveLength(1);
	});
});

describe('non-Latin scripts move the mouth per syllable (real xAI takes)', () => {
	const NON_LATIN = JSON.parse(readFileSync(new URL('./fixtures/xai/tts-timestamps-non-latin.json', import.meta.url), 'utf8')).takes;
	const timelineOf = (id) => mod.visemesFromTimestamps(NON_LATIN[id].graph_chars, NON_LATIN[id].graph_times);
	// Shape changes while the line is being spoken, rests excluded.
	const movesWhileSpeaking = (tl) => tl.keys.filter((k) => k.open + k.wide + k.round > 0).length;

	it('does not freeze the mouth open through a Japanese line', () => {
		// 日本語も話せます。 is eight syllables over 1.25 s. One open key held for
		// the whole line is the bug: every character used to share one shape.
		const tl = timelineOf('ja');
		expect(movesWhileSpeaking(tl)).toBeGreaterThanOrEqual(10);
		const shapes = new Set(tl.keys.map((k) => `${k.open}/${k.wide}/${k.round}`));
		expect(shapes.size).toBeGreaterThanOrEqual(4);
	});

	it('closes the lips on the m of も and ま, at the time xAI gave', () => {
		const tl = timelineOf('ja');
		for (const i of [3, 6]) {
			const onset = tl.keys.find((k) => k.c === i);
			expect(onset.t).toBe(NON_LATIN.ja.graph_times[i][0]);
			expect(shapeOf(onset)).toEqual(VISEME_SHAPES.closed);
		}
		// も ends on o, ま on a.
		expect(shapeOf(tl.keys.filter((k) => k.c === 3).at(-1))).toEqual(VISEME_SHAPES.o);
		expect(shapeOf(tl.keys.filter((k) => k.c === 6).at(-1))).toEqual(VISEME_SHAPES.a);
	});

	it('reads the vowel of each Hangul syllable', () => {
		expect(mod.syllableOf('한')).toEqual({ onset: null, vowel: 'a', coda: null });
		expect(mod.syllableOf('국').vowel).toBe('u');
		expect(mod.syllableOf('도').vowel).toBe('o');
		expect(mod.syllableOf('있').vowel).toBe('i');
		expect(mod.syllableOf('요').vowel).toBe('o');
		expect(mod.syllableOf('네').vowel).toBe('e');
		// ㅁ ㅂ ㅍ close the lips at the start (onset) or the end (coda).
		expect(mod.syllableOf('마').onset).toBe('closed');
		expect(mod.syllableOf('밥')).toEqual({ onset: 'closed', vowel: 'a', coda: 'closed' });
		const tl = timelineOf('ko');
		expect(movesWhileSpeaking(tl)).toBeGreaterThanOrEqual(8);
	});

	it('maps Cyrillic letters like their Latin sounds', () => {
		expect(mod.classOfGraph('м')).toBe('closed');
		expect(mod.classOfGraph('П')).toBe('closed');
		expect(mod.classOfGraph('о')).toBe('o');
		expect(mod.classOfGraph('у')).toBe('u');
		expect(mod.classOfGraph('ю')).toBe('u');
		expect(mod.classOfGraph('и')).toBe('i');
		expect(mod.classOfGraph('в')).toBe('teeth');
		expect(mod.classOfGraph('к')).toBe('consonant');
		expect(mod.classOfGraph('ь')).toBeNull();
		const tl = timelineOf('ru');
		expect(movesWhileSpeaking(tl)).toBeGreaterThanOrEqual(8);
	});

	it('gives every kanji its own beat even without a reading', () => {
		const { chars, times } = evenTimes('日本語', 0.12);
		const tl = mod.visemesFromTimestamps(chars, times);
		for (let i = 0; i < 3; i++) expect(tl.keys.filter((k) => k.c === i).length).toBe(2);
	});

	it('reads Devanagari matras and the inherent a', () => {
		expect(mod.syllableOf('म')).toEqual({ onset: 'closed', vowel: 'a', coda: null });
		expect(mod.syllableOf('ि')).toEqual({ onset: null, vowel: 'i', coda: null });
		expect(mod.syllableOf('ो').vowel).toBe('o');
		expect(mod.syllableOf('कु')).toEqual({ onset: 'consonant', vowel: 'u', coda: null });
		expect(mod.syllableOf('्')).toBeNull();
	});

	it('leaves Latin text exactly as before', () => {
		expect(mod.syllableOf('a')).toBeNull();
		expect(mod.syllableOf('m')).toBeNull();
	});
});

describe('estimated fallback and clip timelines', () => {
	it('stretches the letter estimate to the measured duration and says it is an estimate', () => {
		const { timeline, exact } = mod.timelineForClip({ text: 'Hello world.', timing: 'estimated', duration: 2 });
		expect(exact).toBe(false);
		expect(timeline.duration).toBe(2);
		expect(timeline.keys.at(-1).t).toBeCloseTo(2, 9);
	});

	it('uses the exact timings when the clip carries them', () => {
		const { timeline, exact } = mod.timelineForClip({ text: 'Hello world.', timing: { chars: CHARS, times: TIMES }, duration: 0.92 });
		expect(exact).toBe(true);
		expect(timeline).toEqual(mod.visemesFromTimestamps(CHARS, TIMES));
	});
});

describe('the heard clock', () => {
	it('subtracts outputLatency + baseLatency from the audio clock', () => {
		const ctx = { currentTime: 10.5, outputLatency: 0.12, baseLatency: 0.01 };
		expect(mod.heardTimelineTime(ctx, 10)).toBeCloseTo(0.37, 9);
	});

	it('caps a pathological latency at one second, the same cap as StreamSpeechPlayer', () => {
		const ctx = { currentTime: 12, outputLatency: 5, baseLatency: 0 };
		expect(mod.heardTimelineTime(ctx, 10)).toBeCloseTo(1, 9);
	});
});

describe('performance', () => {
	it('builds and samples a 60 s clip inside one 16 ms frame budget per frame', () => {
		const sentence = 'The quick brown fox jumps over the lazy dog, then naps by the warm stove. ';
		const text = sentence.repeat(Math.ceil(900 / sentence.length)).slice(0, 900);
		const { chars, times } = evenTimes(text, 60 / 900);
		// Best of five builds: the cost of the code, not of a JIT warm-up or a GC
		// pause that happened to land inside one run.
		let tl;
		let buildMs = Infinity;
		for (let run = 0; run < 5; run++) {
			const t0 = performance.now();
			tl = mod.visemesFromTimestamps(chars, times);
			buildMs = Math.min(buildMs, performance.now() - t0);
		}
		expect(tl.duration).toBeCloseTo(60, 6);
		expect(buildMs).toBeLessThan(16);
		// One sample per 60 fps frame across the whole clip. The mean per frame is
		// the budget that matters (a single GC pause is not the sampler's cost).
		const frames = 60 * 60;
		const s0 = performance.now();
		for (let f = 0; f < frames; f++) sampleVisemes(tl, f / 60);
		const perFrameMs = (performance.now() - s0) / frames;
		expect(perFrameMs).toBeLessThan(0.5);
	});
});

describe('playTimedSpeech', () => {
	it('schedules the clip on the context clock and rests the mouth when it has been heard', async () => {
		const shapes = [];
		let started = null;
		const ctx = {
			currentTime: 0,
			outputLatency: 0.02,
			baseLatency: 0.01,
			state: 'running',
			destination: {},
			decodeAudioData: async () => ({ duration: 0.92 }),
			createBufferSource: () => ({
				connect() {},
				start(at) {
					started = at;
				},
				stop() {},
			}),
		};
		const tl = mod.visemesFromTimestamps(CHARS, TIMES);
		const done = mod.playTimedSpeech({
			ctx,
			audioBytes: new Uint8Array([0xff, 0xfb]),
			timeline: tl,
			mouth: { setMouthShape: (s) => shapes.push(s) },
		});
		// Advance the audio clock frame by frame until the clip is heard out.
		const tick = setInterval(() => {
			ctx.currentTime += 1 / 30;
		}, 1);
		const out = await done;
		clearInterval(tick);
		expect(started).toBeCloseTo(0.05, 9);
		expect(out.duration).toBe(0.92);
		expect(shapes.some((s) => s.round > 0.5)).toBe(true);
		expect(shapes.at(-1)).toEqual(VISEME_SHAPES.rest);
	});
});
