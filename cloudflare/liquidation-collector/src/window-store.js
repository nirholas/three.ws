// Durable persistence for the rolling 4-hour liquidation window.
//
// The Node service kept the window in memory only, which was fine on a
// Cloud Run instance that lived for weeks. A Durable Object is reset on every
// deploy of this Worker and on Cloudflare's routine runtime updates (there are
// no shutdown hooks), so an in-memory-only window would blank the
// "liquidations pulse" strip for up to 4 hours after each reset.
//
// Cost-conscious layout: entries are buffered in memory and written as ONE
// row per flush (the DO alarm flushes every ~30s), not one row per
// liquidation. Each row records the newest entry time it holds so a whole row
// is pruned once everything in it has aged out of the window. Rows written per
// day stay in the low thousands regardless of market volatility.
//
// `sql` is `ctx.storage.sql` (SQLite-backed Durable Object storage). Tests pass
// an adapter over node:sqlite with the same `exec(query, ...bindings)` shape.

/** Entries per row. Keeps each row far below the 2 MB SQLite row limit even in a liquidation cascade. */
export const FLUSH_CHUNK = 2_000;

/**
 * @param {{ exec: (query: string, ...bindings: unknown[]) => { toArray: () => Array<Record<string, unknown>> } }} sql
 * @param {{ maxAgeMs: number, chunk?: number }} opts
 */
export function createWindowStore(sql, { maxAgeMs, chunk = FLUSH_CHUNK }) {
	sql.exec(
		`CREATE TABLE IF NOT EXISTS liquidation_batches (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			max_time INTEGER NOT NULL,
			data TEXT NOT NULL
		)`,
	);

	function prune(now) {
		sql.exec('DELETE FROM liquidation_batches WHERE max_time <= ?', now - maxAgeMs);
	}

	return {
		/**
		 * Persist entries (in arrival order). Returns the number of rows written.
		 * @param {Array<{ time: number }>} entries
		 */
		append(entries) {
			let rows = 0;
			for (let i = 0; i < entries.length; i += chunk) {
				const slice = entries.slice(i, i + chunk);
				const maxTime = slice.reduce((m, e) => (e.time > m ? e.time : m), 0);
				sql.exec(
					'INSERT INTO liquidation_batches (max_time, data) VALUES (?, ?)',
					maxTime,
					JSON.stringify(slice),
				);
				rows++;
			}
			return rows;
		},

		prune,

		/**
		 * Entries still inside the window, in original arrival order.
		 * @param {number} now
		 */
		load(now) {
			prune(now);
			const cutoff = now - maxAgeMs;
			const out = [];
			for (const row of sql.exec('SELECT data FROM liquidation_batches ORDER BY id').toArray()) {
				for (const entry of JSON.parse(String(row.data))) {
					if (entry.time > cutoff) out.push(entry);
				}
			}
			return out;
		},
	};
}
