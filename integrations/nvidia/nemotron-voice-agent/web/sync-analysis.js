// SPDX-FileCopyrightText: Copyright (c) 2026 three.ws
// SPDX-License-Identifier: Apache-2.0

/**
 * Audio-to-mouth offset analysis for the three.ws face on the Nemotron Voice
 * Agent blueprint.
 *
 * The measurement harness (scripts/measure-sync.mjs) samples two series on
 * every animation frame while the bot speaks: the loudness of the bot's audio
 * at the point it enters the speakers' graph, and how open the avatar's mouth
 * is. The offset of one utterance is the lag that best lines the mouth series
 * up with the loudness series (normalised cross-correlation), minus nothing
 * else: the harness subtracts the browser's reported output latency itself,
 * because that part of the delay happens after the graph and is heard, not
 * seen. Positive lag means the mouth moves after the sound.
 *
 * Pure functions, no DOM: the same module runs in the page, in Node and in the
 * vitest suite (tests/nvidia-voice-agent-face-sync.test.js).
 */

/**
 * Linearly resample irregular samples onto a fixed grid.
 * @param {number[]} times  Sample times in ms, ascending.
 * @param {number[]} values Values at those times.
 * @param {number} stepMs   Grid spacing.
 * @returns {{t0: number, stepMs: number, values: Float64Array}}
 */
export function resample(times, values, stepMs) {
	if (times.length !== values.length) throw new RangeError('times and values differ in length');
	if (times.length < 2) return { t0: times[0] ?? 0, stepMs, values: new Float64Array(times.length ? [values[0]] : []) };
	const t0 = times[0];
	const n = Math.floor((times[times.length - 1] - t0) / stepMs) + 1;
	const out = new Float64Array(n);
	let j = 0;
	for (let i = 0; i < n; i++) {
		const t = t0 + i * stepMs;
		while (j < times.length - 2 && times[j + 1] < t) j++;
		const ta = times[j];
		const tb = times[j + 1];
		const f = tb === ta ? 0 : Math.min(1, Math.max(0, (t - ta) / (tb - ta)));
		out[i] = values[j] + (values[j + 1] - values[j]) * f;
	}
	return { t0, stepMs, values: out };
}

function pearsonAt(ref, sig, shift) {
	// Correlate ref[i] with sig[i + shift] over the overlap.
	const start = Math.max(0, -shift);
	const end = Math.min(ref.length, sig.length - shift);
	const n = end - start;
	if (n < 8) return Number.NaN;
	let sa = 0;
	let sb = 0;
	for (let i = start; i < end; i++) {
		sa += ref[i];
		sb += sig[i + shift];
	}
	const ma = sa / n;
	const mb = sb / n;
	let cov = 0;
	let va = 0;
	let vb = 0;
	for (let i = start; i < end; i++) {
		const a = ref[i] - ma;
		const b = sig[i + shift] - mb;
		cov += a * b;
		va += a * a;
		vb += b * b;
	}
	if (va === 0 || vb === 0) return Number.NaN;
	return cov / Math.sqrt(va * vb);
}

/**
 * Find the lag of `sig` behind `ref` (both on the same grid) that maximises
 * their Pearson correlation, refined to sub-step precision with a parabola
 * through the peak and its neighbours.
 *
 * @param {ArrayLike<number>} ref
 * @param {ArrayLike<number>} sig
 * @param {number} stepMs
 * @param {{minLagMs?: number, maxLagMs?: number}} [opts]
 * @returns {{lagMs: number, r: number}} lagMs is NaN when nothing correlates.
 */
export function bestLag(ref, sig, stepMs, { minLagMs = -300, maxLagMs = 600 } = {}) {
	const lo = Math.ceil(minLagMs / stepMs);
	const hi = Math.floor(maxLagMs / stepMs);
	let best = -1;
	let bestR = -Infinity;
	const rs = new Map();
	for (let s = lo; s <= hi; s++) {
		const r = pearsonAt(ref, sig, s);
		rs.set(s, r);
		if (r > bestR) {
			bestR = r;
			best = s;
		}
	}
	if (!Number.isFinite(bestR)) return { lagMs: Number.NaN, r: Number.NaN };
	let shift = best;
	const left = rs.get(best - 1);
	const right = rs.get(best + 1);
	if (Number.isFinite(left) && Number.isFinite(right)) {
		const denom = left - 2 * bestR + right;
		if (denom < 0) shift = best + (0.5 * (left - right)) / denom;
	}
	return { lagMs: shift * stepMs, r: bestR };
}

/**
 * Value at percentile `p` (0..100) with linear interpolation between ranks.
 * @param {number[]} values
 * @param {number} p
 */
export function percentile(values, p) {
	const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
	if (!sorted.length) return Number.NaN;
	const rank = (p / 100) * (sorted.length - 1);
	const lo = Math.floor(rank);
	const hi = Math.ceil(rank);
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}

/**
 * Summary of a set of per-utterance offsets.
 * @param {number[]} offsetsMs
 */
export function summarize(offsetsMs) {
	const v = offsetsMs.filter(Number.isFinite);
	const mean = v.length ? v.reduce((a, b) => a + b, 0) / v.length : Number.NaN;
	return {
		n: v.length,
		medianMs: percentile(v, 50),
		p95Ms: percentile(v, 95),
		minMs: v.length ? Math.min(...v) : Number.NaN,
		maxMs: v.length ? Math.max(...v) : Number.NaN,
		meanMs: mean,
	};
}

/**
 * Root-mean-square loudness envelope of PCM samples.
 * @param {ArrayLike<number>} samples  Mono samples in -1..1.
 * @param {number} sampleRate
 * @param {number} [windowMs=20]
 * @param {number} [hopMs=5]
 * @returns {{stepMs: number, values: Float64Array}}
 */
export function rmsEnvelope(samples, sampleRate, windowMs = 20, hopMs = 5) {
	const win = Math.max(1, Math.round((windowMs / 1000) * sampleRate));
	const hop = Math.max(1, Math.round((hopMs / 1000) * sampleRate));
	const n = Math.max(0, Math.floor((samples.length - win) / hop) + 1);
	const out = new Float64Array(n);
	for (let i = 0; i < n; i++) {
		let acc = 0;
		const base = i * hop;
		for (let k = 0; k < win; k++) {
			const x = samples[base + k];
			acc += x * x;
		}
		out[i] = Math.sqrt(acc / win);
	}
	return { stepMs: (hop / sampleRate) * 1000, values: out };
}

/**
 * Offset of one utterance from frame samples recorded by the harness.
 *
 * @param {{t: number[], level: number[], mouth: number[]}} frames
 *   t: frame time in ms; level: audio loudness entering the output graph;
 *   mouth: summed mouth-open morph weight applied to the avatar that frame.
 * @param {{stepMs?: number, outputLatencyMs?: number, minR?: number}} [opts]
 * @returns {{offsetMs: number, lagMs: number, r: number, frames: number}|null}
 *   null when the utterance is too short or the mouth never followed the audio
 *   (r below minR), so it cannot be measured honestly.
 */
export function utteranceOffset(frames, { stepMs = 2, outputLatencyMs = 0, minR = 0.3 } = {}) {
	const { t, level, mouth } = frames;
	if (t.length < 20) return null;
	const a = resample(t, level, stepMs);
	const b = resample(t, mouth, stepMs);
	const { lagMs, r } = bestLag(a.values, b.values, stepMs);
	if (!Number.isFinite(lagMs) || r < minR) return null;
	return { offsetMs: lagMs - outputLatencyMs, lagMs, r, frames: t.length };
}

/**
 * Frame-rate statistics from requestAnimationFrame timestamps.
 * @param {number[]} stamps ms, ascending.
 */
export function fpsStats(stamps) {
	if (stamps.length < 2) return { fps: Number.NaN, p5Fps: Number.NaN, frames: stamps.length };
	const gaps = [];
	for (let i = 1; i < stamps.length; i++) gaps.push(stamps[i] - stamps[i - 1]);
	const span = stamps[stamps.length - 1] - stamps[0];
	return {
		fps: ((stamps.length - 1) * 1000) / span,
		// The 95th percentile frame time, as a rate: what the slow frames look like.
		p5Fps: 1000 / percentile(gaps, 95),
		frames: stamps.length,
	};
}
