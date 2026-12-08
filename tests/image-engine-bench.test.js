/**
 * The fixed inputs and arithmetic of the image-engine bench
 * (scripts/lib/image-engine-bench.mjs), which the eval doc's numbers come from.
 */
import { describe, it, expect } from 'vitest';
import {
	BENCH_PROMPTS,
	benchSeed,
	percentile,
	latencySummary,
	verdict,
	qualitySummary,
	renderResultsMarkdown,
} from '../scripts/lib/image-engine-bench.mjs';

describe('bench prompt set', () => {
	it('is thirty fixed prompts across the four Forge kinds', () => {
		expect(BENCH_PROMPTS).toHaveLength(30);
		const kinds = new Set(BENCH_PROMPTS.map((p) => p.category));
		expect([...kinds].sort()).toEqual(['character', 'creature', 'prop', 'vehicle']);
		for (const k of kinds) expect(BENCH_PROMPTS.filter((p) => p.category === k).length).toBeGreaterThanOrEqual(7);
		expect(new Set(BENCH_PROMPTS.map((p) => p.id)).size).toBe(30);
		expect(new Set(BENCH_PROMPTS.map((p) => p.prompt)).size).toBe(30);
	});

	it('gives every prompt a distinct uint32 seed that never changes', () => {
		const seeds = BENCH_PROMPTS.map((p) => p.seed);
		expect(new Set(seeds).size).toBe(30);
		for (const s of seeds) expect(Number.isInteger(s) && s >= 0 && s <= 4_294_967_295).toBe(true);
		// Pinned: a changed formula would silently change every future run.
		expect(seeds.slice(0, 3)).toEqual([1000003, 2655435764, 1014904229]);
		expect(benchSeed(0)).toBe(seeds[0]);
	});

	it('is frozen', () => {
		expect(Object.isFrozen(BENCH_PROMPTS)).toBe(true);
		expect(Object.isFrozen(BENCH_PROMPTS[0])).toBe(true);
	});
});

describe('latency arithmetic', () => {
	it('uses nearest-rank percentiles over finite values', () => {
		const xs = [5, 1, 4, 2, 3, null, NaN];
		expect(percentile(xs, 50)).toBe(3);
		expect(percentile(xs, 95)).toBe(5);
		expect(percentile([], 50)).toBeNull();
		expect(latencySummary([100, 200, 300, 400])).toEqual({ n: 4, p50: 200, p95: 400, max: 400, mean: 250 });
		expect(latencySummary([null])).toEqual({ n: 0, p50: null, p95: null, max: null, mean: null });
	});
});

describe('image verdicts', () => {
	it('never counts a judge that failed open as usable', () => {
		expect(verdict({ judge: { ok: true, skipped: 'unconfigured' } }).outcome).toBe('unjudged');
		expect(verdict({ judge: { ok: true, subject: 'red fox' } })).toEqual({ outcome: 'usable', subject: 'red fox' });
		expect(verdict({ judge: { ok: false, issue: 'multiple_subjects' } }).outcome).toBe('rejected');
		expect(verdict({ blank: true }).outcome).toBe('blank');
		expect(verdict({ error: 'engine 503: model is still loading' }).outcome).toBe('failed');
	});

	it('scores usable over judged images and keeps failures in success only', () => {
		const q = qualitySummary([
			{ outcome: 'usable' },
			{ outcome: 'usable' },
			{ outcome: 'usable' },
			{ outcome: 'rejected' },
			{ outcome: 'blank' },
			{ outcome: 'unjudged' },
			{ outcome: 'failed' },
			{ outcome: 'failed' },
		]);
		expect(q).toMatchObject({ total: 8, images: 6, usable: 3, rejected: 1, blank: 1, unjudged: 1, failed: 2, success_pct: 75, score_pct: 60 });
		expect(qualitySummary([]).score_pct).toBeNull();
	});
});

describe('results tables', () => {
	it('renders one row per candidate, the keyless side by side and every prompt', () => {
		const sample = (id, outcome, gen) => ({ id, gen_ms: gen, round_trip_ms: gen + 300, verdict: { outcome } });
		const run = {
			date: '2026-12-09',
			service: 'model-image',
			region: 'us-east4',
			prompts: 30,
			candidates: [
				{
					model: 'sana-sprint-1.6b',
					cold: { round_trip: { p50: 95000, max: 120000 }, load: { p50: 70000 } },
					warm: { gen: { p50: 650, p95: 900 }, round_trip: { p50: 1400, p95: 2000 }, vram_peak_mb: 11800 },
					quality: qualitySummary(BENCH_PROMPTS.map(() => ({ outcome: 'usable' }))),
					determinism: { checked: 3, identical: 3 },
					samples: BENCH_PROMPTS.map((p) => sample(p.id, 'usable', 650)),
				},
			],
			keyless: {
				model: 'pollinations/flux',
				round_trip: { p50: 9000, p95: 21000 },
				quality: qualitySummary(BENCH_PROMPTS.map((_, i) => ({ outcome: i < 3 ? 'failed' : 'usable' }))),
				samples: BENCH_PROMPTS.map((p) => ({ id: p.id, round_trip_ms: 9000, verdict: { outcome: 'usable' } })),
			},
		};
		const md = renderResultsMarkdown(run);
		expect(md).toContain('| `sana-sprint-1.6b` | 95.00 s / 120.00 s | 70.00 s | 0.65 s / 0.90 s | 1.40 s | 11800 MiB | 100% | 100% (30 / 30) | 3 of 3 |');
		expect(md).toContain('| keyless (`pollinations/flux`) | 9.00 s / 21.00 s | 90% | 100% (27 / 27) | 0 | 0 |');
		expect(md).toContain('| ie30 vehicle: a lunar rover with six mesh wheels | usable, 0.65 s | usable, 9.00 s |');
	});
});
