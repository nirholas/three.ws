// The PGlite production-schema database loads every extension the schema creates
// that PGlite ships, so queries that call extension functions run the same way
// they do in production. Regression (2026-12-06): pg_trgm was not loaded, so
// GET /api/marketplace/agents/:id/similar (similarity() over agent names) failed
// with "function similarity(text, unknown) does not exist" on the agent page of
// scripts/splat-avatar-e2e.mjs, while production, where migration
// 2026-04-29-agent-marketplace.sql creates pg_trgm, answered normally.
import { describe, expect, it } from 'vitest';
import { createFullSchemaDb } from './_helpers/pglite-full-schema.js';

describe('createFullSchemaDb extensions', () => {
	it('answers pg_trgm similarity() and keeps the marketplace trigram indexes', async () => {
		const { pg, skipped } = await createFullSchemaDb();
		try {
			const { rows } = await pg.query(`select similarity('Splat agent', 'Splat agents') as s`);
			expect(rows[0].s).toBeGreaterThan(0.5);
			expect(skipped.filter((s) => /pg_trgm|gin_trgm_ops/.test(s.error))).toEqual([]);
		} finally {
			await pg.close();
		}
	}, 300_000);
});
