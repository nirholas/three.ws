import { describe, expect, it } from 'vitest';

import { compareDiversity, formatComparison, SMALL_SAMPLE } from '../src/synthetic/diversity.js';

const stats = (over = {}) => ({
	instances: 40,
	hue_spread_deg: 4,
	mean_saturation: 0.16,
	saturation_sd: 0.06,
	brightness_sd: 0.06,
	occluded_share: 0.1,
	mean_occlusion: 0.04,
	...over,
});

describe('compareDiversity', () => {
	it('lines up each class and reports the change', () => {
		const out = compareDiversity({ diversity: { box: stats() } }, { diversity: { box: stats({ hue_spread_deg: 61.5, occluded_share: 0.35 }) } });
		expect(out.ok).toBe(true);
		const [box] = out.classes;
		expect(box.instances).toEqual([40, 40]);
		expect(box.small_sample).toBe(false);
		const byKey = Object.fromEntries(box.metrics.map((m) => [m.key, m]));
		expect(byKey.hue_spread_deg).toMatchObject({ a: 4, b: 61.5, delta: 57.5 });
		expect(byKey.occluded_share.delta).toBe(0.25);
	});

	it('marks small samples and classes missing from one side', () => {
		const out = compareDiversity({ diversity: { box: stats({ instances: SMALL_SAMPLE - 1 }) } }, { diversity: { can: stats() } });
		const [box, can] = out.classes;
		expect(box.small_sample).toBe(true);
		expect(box.instances).toEqual([SMALL_SAMPLE - 1, null]);
		expect(can.metrics[0]).toMatchObject({ a: null, b: 4, delta: null });
		expect(formatComparison(out).join('\n')).toContain('treat differences as noise');
	});

	it('explains a report rendered before the worker measured diversity', () => {
		const out = compareDiversity({ worker: 'three.ws-synthetic-data/2' }, { diversity: {} });
		expect(out.ok).toBe(false);
		expect(out.errors[0]).toContain('three.ws-synthetic-data/2');
		expect(formatComparison(out)).toEqual(out.errors);
	});

	it('formats deltas with a sign', () => {
		const lines = formatComparison(compareDiversity({ diversity: { box: stats() } }, { diversity: { box: stats({ brightness_sd: 0.05 }) } }));
		expect(lines).toContain('  brightness spread: 0.060 -> 0.050 (-0.010)');
		expect(lines).toContain('  hue spread (deg): 4.0 -> 4.0 (0.0)');
	});
});
