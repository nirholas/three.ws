// The cold-table archive in api/cron/db-retention.js walked ARCHIVED_TABLES in
// a fixed order and skipped every table left when its time budget ran out.
// Production showed the same five tables (x402_self_facilitator_log,
// firewall_decisions, usage_events, sniper_llm_verdicts, ops_alerts) skipped on
// `time_budget` while the first three ate every 15-minute tick, so the DB sat at
// 89% of its mark with about 3 GB in tables that were never pruned. Each tick
// must resume at the first table the previous tick skipped.
import { describe, it, expect } from 'vitest';
import { archiveOrder, nextArchiveStart } from '../api/cron/db-retention.js';
import { ARCHIVED_TABLES } from '../api/_lib/db-archive-tables.js';

const names = (specs) => specs.map((s) => s.table);

describe('archiveOrder', () => {
	it('keeps the declared order with no cursor', () => {
		expect(names(archiveOrder(ARCHIVED_TABLES, null))).toEqual(names(ARCHIVED_TABLES));
	});

	it('starts at the cursor table and wraps around, visiting every table once', () => {
		const order = names(archiveOrder(ARCHIVED_TABLES, 'usage_events'));
		expect(order[0]).toBe('usage_events');
		expect(order).toHaveLength(ARCHIVED_TABLES.length);
		expect(new Set(order)).toEqual(new Set(names(ARCHIVED_TABLES)));
	});

	it('ignores a cursor naming a table that is no longer archived', () => {
		expect(names(archiveOrder(ARCHIVED_TABLES, 'dropped_table'))).toEqual(names(ARCHIVED_TABLES));
	});
});

describe('nextArchiveStart', () => {
	it('is the first table skipped on the time budget', () => {
		expect(
			nextArchiveStart([
				{ table: 'a', archived: 50000 },
				{ table: 'b', skipped: 'gcs upload 403' },
				{ table: 'c', skipped: 'time_budget' },
				{ table: 'd', skipped: 'time_budget' },
			]),
		).toBe('c');
	});

	it('is null when every table got its turn', () => {
		expect(nextArchiveStart([{ table: 'a', archived: 0 }, { table: 'b', archived: 10 }])).toBeNull();
	});
});

describe('no table starves across ticks', () => {
	it('reaches every archived table within a few ticks when each tick only fits three', () => {
		const visited = new Set();
		let cursor = null;
		for (let tick = 0; tick < 3; tick++) {
			const results = archiveOrder(ARCHIVED_TABLES, cursor).map((spec, i) =>
				i < 3 ? { table: spec.table, archived: 50000 } : { table: spec.table, skipped: 'time_budget' },
			);
			for (const r of results) if (!r.skipped) visited.add(r.table);
			cursor = nextArchiveStart(results);
		}
		expect(visited).toEqual(new Set(names(ARCHIVED_TABLES)));
	});
});
