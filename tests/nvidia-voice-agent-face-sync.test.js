// Offset analysis for the three.ws face on NVIDIA's Nemotron Voice Agent
// blueprint (integrations/nvidia/nemotron-voice-agent/web/sync-analysis.js).
// The audio is real: replies synthesized by NVIDIA Magpie TTS Multilingual
// (voice Aria), the speech lane the blueprint's Generic Assistant uses.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
	bestLag,
	fpsStats,
	percentile,
	resample,
	rmsEnvelope,
	summarize,
	utteranceOffset,
} from '../integrations/nvidia/nemotron-voice-agent/web/sync-analysis.js';

const FIXTURES = new URL('../integrations/nvidia/nemotron-voice-agent/tests/fixtures/', import.meta.url);

function readWav(name) {
	const buf = readFileSync(fileURLToPath(new URL(name, FIXTURES)));
	expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
	let off = 12;
	let sampleRate = 0;
	let bits = 0;
	let channels = 0;
	while (off < buf.length) {
		const id = buf.toString('ascii', off, off + 4);
		const size = buf.readUInt32LE(off + 4);
		if (id === 'fmt ') {
			channels = buf.readUInt16LE(off + 10);
			sampleRate = buf.readUInt32LE(off + 12);
			bits = buf.readUInt16LE(off + 22);
		} else if (id === 'data') {
			expect(bits).toBe(16);
			expect(channels).toBe(1);
			const n = size / 2;
			const out = new Float32Array(n);
			for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(off + 8 + i * 2) / 32768;
			return { samples: out, sampleRate };
		}
		off += 8 + size + (size % 2);
	}
	throw new Error(`${name} has no data chunk`);
}

// Frame times like a browser's requestAnimationFrame at ~60 Hz, with the
// jitter a busy main thread adds. Deterministic so the test never flakes.
function frameTimes(durationMs, meanGapMs = 16.7) {
	const out = [];
	let t = 0;
	let seed = 7;
	while (t < durationMs) {
		out.push(t);
		seed = (seed * 1103515245 + 12345) % 2147483648;
		t += meanGapMs * (0.8 + 0.4 * (seed / 2147483648));
	}
	return out;
}

function envelopeAt(env, ms) {
	const i = ms / env.stepMs;
	const lo = Math.max(0, Math.min(env.values.length - 1, Math.floor(i)));
	const hi = Math.min(env.values.length - 1, lo + 1);
	return env.values[lo] + (env.values[hi] - env.values[lo]) * (i - lo);
}

// What the avatar's mouth does with that audio: read `delayMs` late, then an
// exponential smoother per frame, like src/lip-sync-analyser.js's EMA.
function mouthFollowing(env, times, delayMs, smoothing = 0.25) {
	let m = 0;
	return times.map((t) => {
		const target = t - delayMs < 0 ? 0 : envelopeAt(env, t - delayMs);
		m += (target - m) * smoothing;
		return m;
	});
}

describe('audio-to-mouth offset on real Magpie speech', () => {
	for (const name of ['magpie-aria-greeting.wav', 'magpie-aria-agree.wav', 'magpie-aria-farewell.wav']) {
		it(`recovers a known 80 ms delay from ${name}`, () => {
			const { samples, sampleRate } = readWav(name);
			const env = rmsEnvelope(samples, sampleRate, 20, 5);
			const durationMs = env.values.length * env.stepMs;
			expect(durationMs).toBeGreaterThan(1000);
			const t = frameTimes(durationMs);
			const level = t.map((ms) => envelopeAt(env, ms));
			// Smoothing 1 isolates the pure delay.
			const mouth = mouthFollowing(env, t, 80, 1);
			const res = utteranceOffset({ t, level, mouth });
			expect(res).not.toBeNull();
			expect(res.r).toBeGreaterThan(0.9);
			expect(Math.abs(res.offsetMs - 80)).toBeLessThan(6);
		});
	}

	it('counts the lip-sync smoother as part of the offset a viewer sees', () => {
		const { samples, sampleRate } = readWav('magpie-aria-greeting.wav');
		const env = rmsEnvelope(samples, sampleRate);
		const t = frameTimes(env.values.length * env.stepMs);
		const level = t.map((ms) => envelopeAt(env, ms));
		const sharp = utteranceOffset({ t, level, mouth: mouthFollowing(env, t, 40, 1) });
		const smoothed = utteranceOffset({ t, level, mouth: mouthFollowing(env, t, 40, 0.25) });
		expect(smoothed.offsetMs).toBeGreaterThan(sharp.offsetMs + 20);
	});

	it('subtracts the output latency the browser reports', () => {
		const { samples, sampleRate } = readWav('magpie-aria-agree.wav');
		const env = rmsEnvelope(samples, sampleRate);
		const t = frameTimes(env.values.length * env.stepMs);
		const level = t.map((ms) => envelopeAt(env, ms));
		const mouth = mouthFollowing(env, t, 60, 1);
		const res = utteranceOffset({ t, level, mouth }, { outputLatencyMs: 45 });
		expect(Math.abs(res.lagMs - 60)).toBeLessThan(6);
		expect(Math.abs(res.offsetMs - 15)).toBeLessThan(6);
	});

	it('refuses to score a mouth that does not follow the audio', () => {
		const a = readWav('magpie-aria-greeting.wav');
		const b = readWav('magpie-aria-farewell.wav');
		const envA = rmsEnvelope(a.samples, a.sampleRate);
		const envB = rmsEnvelope(b.samples, b.sampleRate);
		const t = frameTimes(Math.min(envA.values.length * envA.stepMs, envB.values.length * envB.stepMs));
		const level = t.map((ms) => envelopeAt(envA, ms));
		const flat = t.map(() => 0);
		expect(utteranceOffset({ t, level, mouth: flat })).toBeNull();
		expect(utteranceOffset({ t: t.slice(0, 10), level: level.slice(0, 10), mouth: level.slice(0, 10) })).toBeNull();
	});
});

describe('sync-analysis helpers', () => {
	it('resamples irregular samples onto a grid', () => {
		const r = resample([0, 10, 30], [0, 10, 30], 5);
		expect(Array.from(r.values)).toEqual([0, 5, 10, 15, 20, 25, 30]);
	});

	it('finds a lag between two grid series', () => {
		const ref = Array.from({ length: 400 }, (_, i) => Math.sin(i / 7) + Math.sin(i / 23));
		const sig = ref.map((_, i) => (i >= 12 ? ref[i - 12] : 0));
		const { lagMs } = bestLag(ref, sig, 2);
		expect(Math.abs(lagMs - 24)).toBeLessThan(1);
	});

	it('reports median and p95 the usual way', () => {
		const v = Array.from({ length: 101 }, (_, i) => i);
		expect(percentile(v, 50)).toBe(50);
		expect(percentile(v, 95)).toBe(95);
		const s = summarize([10, 20, 30, Number.NaN]);
		expect(s).toMatchObject({ n: 3, medianMs: 20, minMs: 10, maxMs: 30, meanMs: 20 });
	});

	it('turns frame stamps into a frame rate', () => {
		const stamps = Array.from({ length: 61 }, (_, i) => i * (1000 / 60));
		const s = fpsStats(stamps);
		expect(s.fps).toBeCloseTo(60, 5);
		expect(s.p5Fps).toBeCloseTo(60, 5);
	});
});
