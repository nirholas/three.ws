// scripts/hero-clip-e2e.mjs spends on a Grok video before it stores the clip.
// On 2026-12-19 a keyed run with no storage configured paid for a 6 s clip,
// then failed at the upload and dropped it. The plan is decided before any
// spend: upload when storage is configured, save to --out when it is not, and
// refuse before creating a job when there is neither.
import { describe, it, expect } from 'vitest';
import { clipSavePlan } from '../scripts/lib/hero-clip-save.mjs';

describe('clipSavePlan', () => {
	it('uploads when every storage variable is set', () => {
		expect(clipSavePlan({ missing: [], outDir: null })).toEqual({ action: 'store' });
		expect(clipSavePlan({ missing: [], outDir: '/tmp/x' })).toEqual({ action: 'store' });
	});

	it('saves the clip to --out when storage is missing', () => {
		expect(clipSavePlan({ missing: ['S3_SECRET_ACCESS_KEY'], outDir: '/tmp/clips' })).toEqual({ action: 'local', file: '/tmp/clips/clip.mp4' });
	});

	it('refuses before any spend when storage is missing and there is no --out', () => {
		const plan = clipSavePlan({ missing: ['S3_SECRET_ACCESS_KEY', 'APP_ORIGIN'], outDir: null });
		expect(plan.action).toBe('refuse');
		expect(plan.message).toMatch(/missing S3_SECRET_ACCESS_KEY, APP_ORIGIN/);
		expect(plan.message).toMatch(/--out/);
	});
});
