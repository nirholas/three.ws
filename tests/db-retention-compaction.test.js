// pickCompactionTargets, the pure selection bounds behind db-retention's
// section D (VACUUM FULL under storage pressure). The floors and ordering are
// what keep the rewrite step safe: never touch mostly-live tables, never
// rewrite more than the per-tick cap, and always free the small files first so
// each rewrite has headroom near a hard cap.
import { describe, it, expect } from 'vitest';
import { pickCompactionTargets, shouldCompact } from '../api/cron/db-retention.js';

const pick = (candidates, over = {}) =>
	pickCompactionTargets({
		candidates,
		minFreeMb: 25,
		minFreeRatio: 0.3,
		maxTables: 3,
		...over,
	});

describe('pickCompactionTargets', () => {
	it('keeps only tables clearing both the absolute and ratio floors', () => {
		const targets = pick([
			{ table: 'bloated', tableMb: 100, freeMb: 60 }, // 60% free, in
			{ table: 'small_free', tableMb: 40, freeMb: 20 }, // 50% free but < 25 MB, out
			{ table: 'big_live', tableMb: 500, freeMb: 60 }, // 60 MB free but only 12%, out
			{ table: 'healthy', tableMb: 80, freeMb: 2 }, // out on both
		]);
		expect(targets.map((t) => t.table)).toEqual(['bloated']);
	});

	it('orders smallest file first so rewrites free headroom progressively', () => {
		const targets = pick([
			{ table: 'huge', tableMb: 500, freeMb: 300 },
			{ table: 'mid', tableMb: 120, freeMb: 70 },
			{ table: 'tiny', tableMb: 60, freeMb: 30 },
		]);
		expect(targets.map((t) => t.table)).toEqual(['tiny', 'mid', 'huge']);
	});

	it('caps the number of rewrites per tick', () => {
		const candidates = Array.from({ length: 6 }, (_, i) => ({
			table: `t${i}`,
			tableMb: 100 + i,
			freeMb: 50,
		}));
		expect(pick(candidates)).toHaveLength(3);
		expect(pick(candidates, { maxTables: 0 })).toHaveLength(0);
	});

	it('ignores zero-size tables instead of dividing by zero', () => {
		expect(pick([{ table: 'empty', tableMb: 0, freeMb: 0 }])).toEqual([]);
	});
});

// Compaction used to engage only over the high-water mark, i.e. after the
// write-heavy crons were already skipping. On 2026-12-09 the branch sat at 89%
// of the mark with ~6 GB of dead file space in managed tables and nothing
// returned it. It now engages from the same ratio healthz calls degraded.
describe('shouldCompact', () => {
	it('engages from the degraded ratio, before the mark is crossed', () => {
		expect(shouldCompact({ sizeMb: 18735, highWaterMb: 20992 })).toBe(true);
		expect(shouldCompact({ sizeMb: 15744, highWaterMb: 20992 })).toBe(true);
	});

	it('stays idle well under the mark', () => {
		expect(shouldCompact({ sizeMb: 10000, highWaterMb: 20992 })).toBe(false);
	});

	it('honors the off-switch and an explicit start ratio', () => {
		expect(shouldCompact({ sizeMb: 20000, highWaterMb: 20992, env: { DB_COMPACT_ENABLED: '0' } })).toBe(false);
		expect(shouldCompact({ sizeMb: 18735, highWaterMb: 20992, env: { DB_COMPACT_AT_RATIO: '0.95' } })).toBe(false);
		expect(shouldCompact({ sizeMb: 21000, highWaterMb: 20992, env: { DB_COMPACT_AT_RATIO: '0.95' } })).toBe(true);
	});
});
