// Persistence of the rolling window, exercised against real SQLite
// (node:sqlite) through an adapter with the same exec(query, ...bindings)
// shape as a Durable Object's ctx.storage.sql.

import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

import { createWindowStore, FLUSH_CHUNK } from '../src/window-store.js';
import {
	MAX_AGE_MS,
	buildSnapshot,
	createStore,
} from '../../../services/liquidation-collector/src/collector.js';

function sqlAdapter() {
	const db = new DatabaseSync(':memory:');
	return {
		db,
		exec(query, ...bindings) {
			const stmt = db.prepare(query);
			if (/^\s*select/i.test(query)) {
				const rows = stmt.all(...bindings);
				return { toArray: () => rows };
			}
			stmt.run(...bindings);
			return { toArray: () => [] };
		},
	};
}

const now = Date.UTC(2026, 10, 25, 12);

function entry(i, time, overrides = {}) {
	return {
		exchange: ['Binance', 'Bybit', 'OKX'][i % 3],
		price: 100 + i,
		qty: 1 + (i % 7),
		side: i % 2 ? 'LONG' : 'SHORT',
		symbol: ['BTC', 'ETH', 'SOL'][i % 3],
		time,
		value: (100 + i) * (1 + (i % 7)) * 1000,
		...overrides,
	};
}

describe('createWindowStore', () => {
	it('round-trips entries in arrival order', () => {
		const sql = sqlAdapter();
		const ws = createWindowStore(sql, { maxAgeMs: MAX_AGE_MS });
		const first = [entry(1, now - 5000), entry(2, now - 4000)];
		const second = [entry(3, now - 3000)];
		ws.append(first);
		ws.append(second);
		expect(ws.load(now)).toEqual([...first, ...second]);
	});

	it('writes one row per flush, chunked for very large bursts', () => {
		const sql = sqlAdapter();
		const ws = createWindowStore(sql, { maxAgeMs: MAX_AGE_MS });
		const burst = Array.from({ length: FLUSH_CHUNK * 2 + 5 }, (_, i) => entry(i, now - 1000));
		expect(ws.append(burst)).toBe(3);
		expect(ws.append([])).toBe(0);
		expect(sql.db.prepare('SELECT COUNT(*) AS n FROM liquidation_batches').get().n).toBe(3);
		expect(ws.load(now)).toHaveLength(burst.length);
	});

	it('prunes rows once every entry in them is older than the window', () => {
		const sql = sqlAdapter();
		const ws = createWindowStore(sql, { maxAgeMs: MAX_AGE_MS });
		ws.append([entry(1, now - MAX_AGE_MS - 10)]);
		ws.append([entry(2, now - MAX_AGE_MS - 10), entry(3, now - 60_000)]);
		ws.prune(now);
		expect(sql.db.prepare('SELECT COUNT(*) AS n FROM liquidation_batches').get().n).toBe(1);
		// The surviving row still carries one aged-out entry; load() drops it.
		expect(ws.load(now).map((e) => e.price)).toEqual([103]);
	});

	it('survives a reset: a reloaded store yields the identical snapshot', () => {
		const sql = sqlAdapter();
		const before = createWindowStore(sql, { maxAgeMs: MAX_AGE_MS });
		const live = createStore();
		const entries = Array.from({ length: 300 }, (_, i) => entry(i, now - (i * 37_000)));
		for (const e of entries) live.push(e);
		before.append(entries.slice(0, 120));
		before.append(entries.slice(120));

		// "Reset": a fresh object over the same storage, as after a deploy.
		const after = createWindowStore(sql, { maxAgeMs: MAX_AGE_MS });
		const reloaded = createStore();
		for (const e of after.load(now)) reloaded.push(e);

		expect(buildSnapshot(reloaded.entries, now)).toEqual(buildSnapshot(live.entries, now));
	});
});
