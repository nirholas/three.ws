// What $THREE trading volume did after each post the account sent.
//
// Volume is what pays the company: the creator rewards on the $THREE pool are a
// share of every trade, whichever way the price goes. So the question this
// module answers is not "did the price go up" (price-impact.js) but "did more
// trading happen after this post than would have happened anyway".
//
// Pure functions over the 15-minute candle series price-impact.js loads
// ({ t, v }, `t` in epoch seconds at the bar open, `v` in USD), so the archive
// report (scripts/x-volume-impact.mjs), the tests and the changelog X lane agree
// on every number.
//
// How a post is measured, and why:
//   moment     posts within MOMENT_GAP_SECONDS of each other are one moment: a
//              burst of three posts is one event for the market, and counting it
//              three times would triple its weight.
//   after      volume in the bars that START at or after the moment, for each
//              horizon. The bar the post landed in is skipped, so no trading from
//              before the post is credited to it.
//   expected   the median of the same window at the same time of day on each of
//              the previous BASELINE_DAYS days. Volume has a strong daily rhythm
//              and drifts week to week; comparing against the hour before alone
//              would credit every post made at the start of the US session.
//   lift       log2((after + FLOOR_USD) / (expected + FLOOR_USD)). Logs, because
//              volume is heavy-tailed and one whale day would otherwise decide
//              every average. The floor keeps a quiet hour from turning $3 into
//              $30 into a "10x".
//   excess     after - expected, in USD: what a moment added in money terms.
//
// GeckoTerminal leaves out bars in which nothing traded, so a missing bar is
// zero volume, which is the truth for volume (unlike price, where a gap is unknown).

export const BAR_SECONDS = 900;
export const MOMENT_GAP_SECONDS = 3600;
export const BASELINE_DAYS = 7;
export const FLOOR_USD = 50;
export const VOLUME_HORIZONS = [
	{ key: 'h1', seconds: 3600 },
	{ key: 'h4', seconds: 4 * 3600 },
	{ key: 'h24', seconds: 24 * 3600 },
];
const DAY = 86_400;

const round = (value, places = 2) => (value === null || value === undefined ? null : Math.round(value * 10 ** places) / 10 ** places + 0);

/**
 * A dense per-bar volume array from the sparse candle list.
 * @param {{t: number, v?: number}[]} candles ascending by t
 */
export function volumeSeries(candles, barSeconds = BAR_SECONDS) {
	if (!candles.length) return { start: 0, end: 0, barSeconds, bars: new Float64Array(0) };
	const start = candles[0].t;
	const end = candles[candles.length - 1].t + barSeconds;
	const bars = new Float64Array(Math.round((end - start) / barSeconds));
	for (const c of candles) bars[Math.round((c.t - start) / barSeconds)] += Number(c.v) || 0;
	return { start, end, barSeconds, bars };
}

/** USD traded in bars opening in [fromSec, toSec), or null when the window leaves the series. */
export function windowSum(series, fromSec, toSec) {
	if (fromSec < series.start || toSec > series.end || toSec <= fromSec) return null;
	const a = Math.round((fromSec - series.start) / series.barSeconds);
	const b = Math.round((toSec - series.start) / series.barSeconds);
	let sum = 0;
	for (let i = a; i < b; i++) sum += series.bars[i];
	return sum;
}

const median = (nums) => {
	if (!nums.length) return null;
	const s = [...nums].sort((x, y) => x - y);
	const mid = s.length >> 1;
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const mean = (nums) => (nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null);

/** Posts grouped into moments: a new moment starts after a quiet MOMENT_GAP_SECONDS. */
export function groupMoments(posts, gapSeconds = MOMENT_GAP_SECONDS) {
	const sorted = [...posts].sort((a, b) => a.atSec - b.atSec);
	const moments = [];
	for (const post of sorted) {
		const last = moments[moments.length - 1];
		if (last && post.atSec - last.lastSec <= gapSeconds) {
			last.posts.push(post);
			last.lastSec = post.atSec;
		} else moments.push({ atSec: post.atSec, lastSec: post.atSec, posts: [post] });
	}
	return moments;
}

/**
 * Volume after an instant against what the same window usually carries.
 * Null for a horizon whose window or baseline runs off the series.
 */
export function volumeAt(series, atSec, { baselineDays = BASELINE_DAYS, floor = FLOOR_USD } = {}) {
	const bs = series.barSeconds;
	const first = Math.ceil(atSec / bs) * bs;
	const out = {};
	for (const { key, seconds } of VOLUME_HORIZONS) {
		const after = windowSum(series, first, first + seconds);
		const past = [];
		for (let d = 1; d <= baselineDays; d++) {
			const v = windowSum(series, first - d * DAY, first - d * DAY + seconds);
			if (v !== null) past.push(v);
		}
		const expected = past.length >= Math.ceil(baselineDays / 2) ? median(past) : null;
		if (after === null || expected === null) {
			out[key] = null;
			continue;
		}
		out[key] = {
			after: round(after),
			expected: round(expected),
			excess: round(after - expected),
			lift: round(Math.log2((after + floor) / (expected + floor)), 3),
		};
	}
	return out;
}

/**
 * Instants with no post nearby, every `stepSeconds`: what an ordinary moment
 * looks like, so a post's lift can be told apart from the coin's own swings.
 */
export function quietMoments(series, postSecs, { stepSeconds = 2 * 3600, clearSeconds = 6 * 3600, ...opts } = {}) {
	const sorted = [...postSecs].sort((a, b) => a - b);
	const near = (t) => {
		let lo = 0;
		let hi = sorted.length - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			if (Math.abs(sorted[mid] - t) <= clearSeconds) return true;
			if (sorted[mid] < t) lo = mid + 1;
			else hi = mid - 1;
		}
		return false;
	};
	const rows = [];
	for (let t = series.start + BASELINE_DAYS * DAY; t + DAY <= series.end; t += stepSeconds) {
		if (near(t)) continue;
		rows.push({ atSec: t, volume: volumeAt(series, t, opts) });
	}
	return rows;
}

// Seeded so a rerun of the report draws the same resamples and prints the same intervals.
export function seededRandom(seed = 1) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function bootstrapDiff(a, b, stat, { resamples = 2000, random = seededRandom(7) } = {}) {
	if (a.length < 2 || b.length < 2) return null;
	const draw = (arr) => {
		const out = new Array(arr.length);
		for (let i = 0; i < arr.length; i++) out[i] = arr[Math.floor(random() * arr.length)];
		return out;
	};
	const diffs = [];
	for (let r = 0; r < resamples; r++) diffs.push(stat(draw(a)) - stat(draw(b)));
	diffs.sort((x, y) => x - y);
	return [diffs[Math.floor(resamples * 0.025)], diffs[Math.floor(resamples * 0.975)]];
}

/**
 * Summary of a set of measured rows at one horizon.
 * @param {{volume: Record<string, {lift:number, excess:number}|null>}[]} rows
 */
export function summarizeLifts(rows, key = 'h4') {
	const measured = rows.map((r) => r.volume?.[key]).filter(Boolean);
	const lifts = measured.map((m) => m.lift);
	return {
		measured: measured.length,
		medianLift: round(median(lifts), 3),
		medianMultiple: lifts.length ? round(2 ** median(lifts), 2) : null,
		meanExcessUsd: round(mean(measured.map((m) => m.excess)), 0),
		medianExcessUsd: round(median(measured.map((m) => m.excess)), 0),
		doubledShare: measured.length ? round(lifts.filter((l) => l >= 1).length / measured.length, 3) : null,
	};
}

/**
 * For each feature, the moments that have it against the moments that do not:
 * median lift and a bootstrap 95% interval on the difference, plus excess USD.
 * @param {{volume: object}[]} rows moments with `volume` from volumeAt
 * @param {{key: string, label: string, test: (row: any) => boolean}[]} features
 */
export function featureLifts(rows, features, { key = 'h4', resamples = 2000, seed = 7 } = {}) {
	const measured = rows.filter((r) => r.volume?.[key]);
	const out = [];
	for (const f of features) {
		const withIt = measured.filter((r) => f.test(r));
		const without = measured.filter((r) => !f.test(r));
		const a = withIt.map((r) => r.volume[key].lift);
		const b = without.map((r) => r.volume[key].lift);
		const ci = bootstrapDiff(a, b, median, { resamples, random: seededRandom(seed) });
		const diff = a.length && b.length ? median(a) - median(b) : null;
		out.push({
			key: f.key,
			label: f.label,
			with: withIt.length,
			without: without.length,
			medianLiftWith: round(median(a), 3),
			medianLiftWithout: round(median(b), 3),
			liftDiff: round(diff, 3),
			ci95: ci ? [round(ci[0], 3), round(ci[1], 3)] : null,
			clear: Boolean(ci && (ci[0] > 0 || ci[1] < 0)),
			meanExcessWith: round(mean(withIt.map((r) => r.volume[key].excess)), 0),
			meanExcessWithout: round(mean(without.map((r) => r.volume[key].excess)), 0),
		});
	}
	return out.sort((x, y) => (y.liftDiff ?? -Infinity) - (x.liftDiff ?? -Infinity));
}
