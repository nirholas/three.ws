import { describe, it, expect } from 'vitest';
import {
	BAR_SECONDS,
	FLOOR_USD,
	featureLifts,
	groupMoments,
	placeboMoments,
	quietMoments,
	suggestedWeight,
	summarizeLifts,
	unionExcess,
	volumeAt,
	volumeSeries,
	windowSum,
} from '../api/_lib/x-content/volume-impact.js';

const DAY = 86_400;
const T0 = 1_780_000_200 - (1_780_000_200 % BAR_SECONDS); // a bar boundary

// Fourteen days of bars at a flat $100 each, with `bumps` added on top.
function flatSeries(days = 14, perBar = 100, bumps = {}) {
	const candles = [];
	for (let t = T0; t < T0 + days * DAY; t += BAR_SECONDS) candles.push({ t, v: perBar + (bumps[t] || 0) });
	return volumeSeries(candles);
}

describe('volumeSeries / windowSum', () => {
	it('treats a bar GeckoTerminal left out as zero volume, and refuses a window off the series', () => {
		const s = volumeSeries([
			{ t: T0, v: 10 },
			{ t: T0 + 2 * BAR_SECONDS, v: 30 },
		]);
		expect(s.bars.length).toBe(3);
		expect(windowSum(s, T0, T0 + 3 * BAR_SECONDS)).toBe(40);
		expect(windowSum(s, T0 + BAR_SECONDS, T0 + 2 * BAR_SECONDS)).toBe(0);
		expect(windowSum(s, T0 - BAR_SECONDS, T0 + BAR_SECONDS)).toBeNull();
		expect(windowSum(s, T0, T0 + 4 * BAR_SECONDS)).toBeNull();
	});
});

describe('groupMoments', () => {
	it('folds posts within the gap into one moment, chaining across a burst', () => {
		const m = groupMoments([{ atSec: 0 }, { atSec: 3000 }, { atSec: 6000 }, { atSec: 20_000 }]);
		expect(m.map((x) => x.posts.length)).toEqual([3, 1]);
		expect(m[0].atSec).toBe(0);
	});
});

describe('volumeAt', () => {
	it('reads zero lift on an ordinary day and credits a post only with bars that start after it', () => {
		const s = flatSeries();
		const at = T0 + 8 * DAY + 10 * 60; // ten minutes into a bar
		const v = volumeAt(s, at);
		expect(v.h1).toEqual({ after: 400, expected: 400, excess: 0, lift: 0, pre: 0, net: 0 });
		// A spike in the bar the post landed in happened (at least partly) before it.
		const spikeInPostBar = volumeAt(flatSeries(14, 100, { [at - 600]: 10_000 }), at);
		expect(spikeInPostBar.h1.excess).toBe(0);
	});

	it('measures a spike after the post against the same hour on previous days', () => {
		const at = T0 + 8 * DAY;
		const s = flatSeries(14, 100, { [at]: 1500 });
		const v = volumeAt(s, at);
		expect(v.h1.after).toBe(1900);
		expect(v.h1.expected).toBe(400);
		expect(v.h1.excess).toBe(1500);
		expect(v.h1.lift).toBeCloseTo(Math.log2((1900 + FLOOR_USD) / (400 + FLOOR_USD)), 3);
	});

	it('takes the rally already under way out of `net`', () => {
		const at = T0 + 8 * DAY;
		const bumps = {};
		for (let t = at - 4 * BAR_SECONDS; t < at + 4 * BAR_SECONDS; t += BAR_SECONDS) bumps[t] = 300;
		const v = volumeAt(flatSeries(14, 100, bumps), at);
		expect(v.h1.lift).toBeGreaterThan(1);
		expect(v.h1.pre).toBeCloseTo(v.h1.lift, 3);
		expect(v.h1.net).toBeCloseTo(0, 3);
	});

	it('is null for a horizon whose window or week of history runs off the series', () => {
		const s = flatSeries();
		expect(volumeAt(s, T0 + 2 * DAY).h1).toBeNull(); // only two days of history
		expect(volumeAt(s, T0 + 13.5 * DAY).h24).toBeNull(); // the day after is not in yet
		expect(volumeAt(s, T0 + 13.5 * DAY).h1).not.toBeNull();
	});
});

describe('unionExcess', () => {
	it('counts the volume of overlapping windows once, against the usual for the merged span', () => {
		const a = T0 + 8 * DAY;
		const b = a + 2 * 3600; // two hours later: the 4-hour windows overlap by two hours
		const spike = {};
		for (let t = a; t < a + 6 * 3600; t += BAR_SECONDS) spike[t] = 1000;
		const s = flatSeries(14, 100, spike);
		const u = unionExcess(s, [b, a]);
		expect(u.spans).toBe(1);
		expect(u.spansMeasured).toBe(1);
		// One 6-hour span: 24 bars, each $1,000 above the usual $100.
		expect(u.expected).toBe(2400);
		expect(u.excess).toBe(24_000);
		// Summing each post's own window would credit the shared two hours twice.
		const perPost = volumeAt(s, a).h4.excess + volumeAt(s, b).h4.excess;
		expect(perPost).toBe(32_000);
	});

	it('keeps separate spans apart and skips a span without enough history', () => {
		const s = flatSeries();
		const u = unionExcess(s, [T0 + 8 * DAY, T0 + 9 * DAY, T0 + 3600]);
		expect(u.spans).toBe(3);
		expect(u.spansMeasured).toBe(2);
		expect(u.excess).toBe(0);
	});
});

describe('controls', () => {
	it('keeps quiet and placebo instants away from every post', () => {
		const s = flatSeries(30);
		const post = T0 + 15 * DAY;
		const quiet = quietMoments(s, [post]);
		expect(quiet.length).toBeGreaterThan(0);
		expect(quiet.every((q) => Math.abs(q.atSec - post) > 6 * 3600)).toBe(true);
		const placebo = placeboMoments(s, [post], [post, post + 2 * DAY]);
		// +2 days is blocked by the other post; -3, -2 and +3 remain at the same hour.
		expect(placebo.map((p) => (p.atSec - post) / DAY)).toEqual([-3, -2, 3]);
	});
});

describe('summaries', () => {
	const row = (lift, excess, extra = {}) => ({ volume: { h4: { lift, excess, pre: 0, net: lift } }, ...extra });

	it('summarizes median lift and the share of moments that doubled volume', () => {
		const sum = summarizeLifts([row(0, 0), row(1, 100), row(2, 300), { volume: { h4: null } }]);
		expect(sum).toMatchObject({ measured: 3, medianLift: 1, medianMultiple: 2, medianExcessUsd: 100, doubledShare: 0.667 });
	});

	it('flags a feature as clear only when its interval leaves zero, and is deterministic', () => {
		const rows = [
			...Array.from({ length: 20 }, (_, i) => row(1 + (i % 3) * 0.1, 1000, { hot: true })),
			...Array.from({ length: 20 }, (_, i) => row((i % 3) * 0.1, 0, { hot: false })),
		];
		const features = [
			{ key: 'hot', label: 'hot', test: (r) => r.hot },
			{ key: 'never', label: 'never true', test: () => false },
		];
		const out = featureLifts(rows, features);
		const hot = out.find((f) => f.key === 'hot');
		expect(hot.liftDiff).toBe(1);
		expect(hot.clear).toBe(true);
		expect(out.find((f) => f.key === 'never').ci95).toBeNull();
		expect(featureLifts(rows, features)).toEqual(out);
		expect(featureLifts(rows, features, { metric: 'net' })[0].metric).toBe('net');
	});
});

describe('suggestedWeight', () => {
	const f = (liftDiff, clear, n = 15) => ({ with: n, liftDiff, clear });

	it('pays 100 x the smaller effect when both are positive and one is clear of zero', () => {
		expect(suggestedWeight(f(1.279, true), f(1.453, false))).toBe(128);
		expect(suggestedWeight(f(0.334, false), f(1.31, true))).toBe(33);
	});

	it('pays nothing for too few moments, an effect that flips sign net, or no clear interval', () => {
		expect(suggestedWeight(f(1, true, 9), f(1, true, 9))).toBe(0);
		expect(suggestedWeight(f(0.748, false), f(-0.135, false))).toBe(0);
		expect(suggestedWeight(f(0.435, false), f(0.318, false))).toBe(0);
		expect(suggestedWeight(null, f(1, true))).toBe(0);
	});
});
