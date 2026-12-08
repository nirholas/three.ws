/**
 * The arithmetic behind the self-hosted Audio2Face-3D parity table
 * (scripts/lib/a2f-parity.mjs, used by scripts/nvidia-a2f-selfhost-eval.mjs).
 */
import { describe, it, expect } from 'vitest';
import {
	isMouthChannel,
	pairFrames,
	pearson,
	meanAbsDiff,
	clipParity,
	summarizeParity,
	percentile,
	latencySummary,
	costPerRequest,
} from '../scripts/lib/a2f-parity.mjs';

const track = (rows, t0 = 0) => rows.map((w, i) => ({ t: t0 + i / 30, w }));

describe('a2f parity', () => {
	it('treats Jaw* and Mouth* as the lip-sync channels', () => {
		expect(isMouthChannel('JawOpen')).toBe(true);
		expect(isMouthChannel('MouthSmileLeft')).toBe(true);
		expect(isMouthChannel('BrowInnerUp')).toBe(false);
		expect(isMouthChannel('HeadYaw')).toBe(false);
	});

	it('pairs frames by time, so an offset start still lines up', () => {
		const a = track([[0], [1], [2], [3]]);
		const b = track([[1], [2], [3], [4]], 1 / 30);
		const { left, right } = pairFrames(a, b);
		expect(left.map((w) => w[0])).toEqual([1, 2, 3]);
		expect(right.map((w) => w[0])).toEqual([1, 2, 3]);
	});

	it('does not pair frames further apart than half a frame', () => {
		const a = track([[0], [1]]);
		const b = track([[9], [9]], 0.5);
		expect(pairFrames(a, b).left).toHaveLength(0);
	});

	it('computes Pearson correlation and refuses a flat channel', () => {
		expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 10);
		expect(pearson([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1, 10);
		expect(pearson([0, 0, 0], [1, 2, 3])).toBeNull();
		expect(meanAbsDiff([0, 0.5], [0.1, 0.3])).toBeCloseTo(0.15, 10);
	});

	it('reports per channel per clip, then folds mouth and other channels apart', () => {
		const names = ['JawOpen', 'BrowInnerUp'];
		const hosted = track([
			[0.1, 0.2],
			[0.5, 0.2],
			[0.9, 0.2],
		]);
		const self = track([
			[0.2, 0.3],
			[0.5, 0.3],
			[0.8, 0.3],
		]);
		const clip = clipParity(names, hosted, self);
		expect(clip.pairedFrames).toBe(3);
		expect(clip.channels[0]).toMatchObject({ name: 'JawOpen', mouth: true });
		expect(clip.channels[0].corr).toBeGreaterThan(0.99);
		expect(clip.channels[0].mad).toBeCloseTo(0.0667, 3);
		// Brow is flat on both sides: no correlation, but a measured offset.
		expect(clip.channels[1].corr).toBeNull();
		expect(clip.channels[1].mad).toBeCloseTo(0.1, 10);

		const sum = summarizeParity(names, [clip, clip]);
		expect(sum.clips).toBe(2);
		expect(sum.pairedFrames).toBe(6);
		expect(sum.perChannel[0].corrClips).toBe(2);
		expect(sum.perChannel[1].corrClips).toBe(0);
		expect(sum.mouth.channels).toBe(1);
		expect(sum.mouth.meanCorr).toBeGreaterThan(0.99);
		expect(sum.other.meanCorr).toBeNull();
		expect(sum.other.meanMad).toBeCloseTo(0.1, 10);
	});

	it('summarises latency with nearest-rank percentiles', () => {
		const v = Array.from({ length: 20 }, (_, i) => i + 1);
		expect(percentile(v, 50)).toBe(10);
		expect(percentile(v, 95)).toBe(19);
		expect(latencySummary(v)).toMatchObject({ n: 20, p50: 10, p95: 19, max: 20, mean: 10.5 });
		expect(latencySummary([])).toMatchObject({ n: 0, p50: null });
	});

	it('prices busy seconds on an instance-billed GPU', () => {
		const r = costPerRequest(2, { gpuPerSec: 0.0002, cpuPerVcpuSec: 0.00001, memPerGibSec: 0.000001, vcpu: 8, memGib: 32 });
		expect(r.perSec).toBeCloseTo(0.000312, 10);
		expect(r.usd).toBeCloseTo(0.000624, 10);
	});
});
