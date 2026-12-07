// The measured texture wait (api/_lib/texture-timing.js): what a user is told a
// texture job will take before they start, read from how long verified jobs on
// this deployment really took. Redis is the only boundary and is replaced by an
// in-memory list store with Upstash's return shapes.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fakeRedisLists } from './helpers/fake-redis-lists.js';

let redis = null;
vi.mock('../api/_lib/redis.js', () => ({ getRedis: () => redis }));

const {
	summarizeDurations,
	recordTextureDuration,
	textureTimeEstimate,
	describeTextureWait,
	formatSeconds,
	TIMING_SAMPLES,
} = await import('../api/_lib/texture-timing.js');

beforeEach(() => {
	redis = fakeRedisLists();
});

describe('summarizeDurations', () => {
	it('gives no number from fewer than three samples', () => {
		expect(summarizeDurations([])).toBeNull();
		expect(summarizeDurations([40, 50])).toBeNull();
		expect(summarizeDurations(null)).toBeNull();
	});

	it('takes the median and the 90th percentile of what was recorded', () => {
		expect(summarizeDurations([30, 10, 20])).toEqual({ samples: 3, median_s: 20, p90_s: 28 });
		const ten = [100, 10, 20, 30, 40, 50, 60, 70, 80, 90];
		expect(summarizeDurations(ten)).toEqual({ samples: 10, median_s: 55, p90_s: 91 });
	});

	it('drops values that cannot be a real job (clock skew, garbage)', () => {
		expect(summarizeDurations([0, -5, 'x', 99999, 40, 50, 60])).toEqual({ samples: 3, median_s: 50, p90_s: 58 });
	});
});

describe('recordTextureDuration', () => {
	const t0 = 1_700_000_000_000;

	it('records the seconds from submit to verified result once per job, however often it is polled', async () => {
		expect(await recordTextureDuration({ mode: 'retex_region', t0, handle: 'job-a', now: t0 + 74_400 })).toBe(true);
		expect(await recordTextureDuration({ mode: 'retex_region', t0, handle: 'job-a', now: t0 + 90_000 })).toBe(false);
		expect(redis.lists.get('texture:durations:retex_region')).toEqual([74]);
	});

	it('keeps each mode separate and only the newest samples', async () => {
		for (let i = 0; i < TIMING_SAMPLES + 5; i++) {
			await recordTextureDuration({ mode: 'retex', t0, handle: `job-${i}`, now: t0 + (10 + i) * 1000 });
		}
		const list = redis.lists.get('texture:durations:retex');
		expect(list).toHaveLength(TIMING_SAMPLES);
		expect(list[0]).toBe(10 + TIMING_SAMPLES + 4);
		expect(redis.lists.has('texture:durations:retex_region')).toBe(false);
	});

	it('records nothing for a handle without a submit time, or an impossible duration', async () => {
		expect(await recordTextureDuration({ mode: 'retex', t0: null, handle: 'h', now: t0 })).toBe(false);
		expect(await recordTextureDuration({ mode: 'retex', t0, handle: 'h', now: t0 - 5000 })).toBe(false);
		expect(await recordTextureDuration({ mode: 'retex', t0, handle: 'h', now: t0 + 2 * 3600_000 })).toBe(false);
		expect(redis.lists.size).toBe(0);
	});

	it('is skipped, not thrown, when Redis is absent or failing', async () => {
		redis = null;
		expect(await recordTextureDuration({ mode: 'retex', t0, handle: 'h', now: t0 + 60_000 })).toBe(false);
		redis = { set: async () => { throw new Error('quota exceeded'); } };
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(await recordTextureDuration({ mode: 'retex', t0, handle: 'h', now: t0 + 60_000 })).toBe(false);
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe('textureTimeEstimate', () => {
	it('reads the recorded samples back as a median and p90', async () => {
		const t0 = 1_700_000_000_000;
		for (const [i, s] of [62, 48, 55, 140].entries()) {
			await recordTextureDuration({ mode: 'retex_region', t0, handle: `j${i}`, now: t0 + s * 1000 });
		}
		expect(await textureTimeEstimate('retex_region')).toEqual({ samples: 4, median_s: 59, p90_s: 117 });
		expect(await textureTimeEstimate('retex')).toBeNull();
	});

	it('is null when Redis is absent or failing', async () => {
		redis = null;
		expect(await textureTimeEstimate('retex')).toBeNull();
		redis = { lrange: async () => { throw new Error('timeout'); } };
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(await textureTimeEstimate('retex')).toBeNull();
		warn.mockRestore();
	});
});

describe('describeTextureWait', () => {
	it('says plainly that nothing has been timed instead of inventing a number', () => {
		const text = describeTextureWait(null, 'edit');
		expect(text).toMatch(/No edit has been timed on this server yet/);
		expect(text).not.toMatch(/\d/);
	});

	it('states the usual wait and the slow end from the samples', () => {
		expect(describeTextureWait({ samples: 12, median_s: 59, p90_s: 210 }, 'edit')).toBe(
			'Usually about 59 seconds, up to about 4 minutes (the last 12 on this server, GPU start-ups included).',
		);
		expect(describeTextureWait({ samples: 3, median_s: 40, p90_s: 40 })).toBe(
			'Usually about 40 seconds (the last 3 on this server, GPU start-ups included).',
		);
	});

	it('formats seconds and minutes', () => {
		expect(formatSeconds(89)).toBe('89 seconds');
		expect(formatSeconds(90)).toBe('2 minutes');
		expect(formatSeconds(150)).toBe('3 minutes');
		expect(formatSeconds(60 * 60)).toBe('60 minutes');
	});
});
