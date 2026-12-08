// The Grok usage figures the co-marketing kit and the Grok for Startups posts
// quote must count callers, never our own connector probe: api/cron/mcp-probe.js
// calls search_docs on /api/mcp-grok every five minutes, anonymously, with the
// arguments in PREFERRED_CALLS, and each call lands in usage_events like any
// other tool call (3,489 of them between 2026-11-20 and 2026-12-04).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { grokEndpoint } from '../scripts/lib/grok-usage-numbers.mjs';
import { PREFERRED_CALLS } from '../api/_lib/mcp-probe.js';

const WINDOW = { from: '2026-11-01T00:00:00Z', toExclusive: '2026-11-04T00:00:00Z' };
const PROBE_ARGS = PREFERRED_CALLS['/api/mcp-grok'].arguments;
const USER = '00000000-0000-4000-8000-000000000001';

let pg;
const sql = { query: (text, params = []) => pg.query(text, params).then((r) => r.rows) };

async function insert(rows) {
	for (const r of rows) {
		await pg.query(
			`insert into usage_events (user_id, kind, tool, status, latency_ms, meta, created_at) values ($1, 'tool_call', $2, $3, $4, $5::jsonb, $6)`,
			[r.user ?? null, r.tool, r.status ?? 'ok', r.latency ?? 100, JSON.stringify({ server: r.server ?? 'mcp-grok', args_summary: r.args }), r.at],
		);
	}
}

beforeAll(async () => {
	pg = new PGlite();
	await pg.query(`create table usage_events (
		id bigserial primary key, user_id uuid, kind text not null, tool text, status text,
		latency_ms integer, meta jsonb, created_at timestamptz not null default now())`);
	await insert([
		// Callers.
		{ tool: 'search_docs', args: { query: 'how do I rig a model', limit: 3 }, at: '2026-11-01T10:00:00Z' },
		{ tool: 'forge_free', args: { prompt: 'a red bicycle' }, user: USER, at: '2026-11-01T11:00:00Z' },
		{ tool: 'search_catalog', args: { q: 'chair', limit: 5 }, at: '2026-11-02T09:00:00Z' },
		// A signed-in caller who happens to send the probe's exact words still counts.
		{ tool: 'search_docs', args: { ...PROBE_ARGS }, user: USER, at: '2026-11-02T12:00:00Z' },
		// The probe, every five minutes on 2026-11-03 for an hour, key order as the server stored it.
		...Array.from({ length: 12 }, (_, i) => ({
			tool: 'search_docs',
			args: { limit: PROBE_ARGS.limit, query: PROBE_ARGS.query },
			at: new Date(Date.parse('2026-11-03T00:00:00Z') + i * 300_000).toISOString(),
		})),
		// Outside the window, and on another server.
		{ tool: 'forge_free', args: { prompt: 'late' }, at: '2026-11-04T00:00:00Z' },
		{ tool: 'search_docs', args: { query: 'x', limit: 1 }, server: 'mcp-studio', at: '2026-11-02T00:00:00Z' },
	]);
});

afterAll(async () => {
	await pg?.close();
});

describe('grokEndpoint', () => {
	it('leaves the connector probe out of every count and says how many it left out', async () => {
		const g = await grokEndpoint(sql, WINDOW);
		expect(g.calls).toBe(4);
		expect(g.byTool.search_docs).toBe(2);
		expect(g.activeDays).toBe(2);
		expect(g.weekly).toEqual([{ week: '2026-10-26', calls: 2 }, { week: '2026-11-02', calls: 2 }]);
		expect(g.probeCallsExcluded).toBe(12);
	});

	it('still groups generation and catalog calls and measures catalog latency', async () => {
		const g = await grokEndpoint(sql, WINDOW);
		expect(g.generationCalls).toBe(1);
		expect(g.catalogCalls).toBe(1);
		expect(g.searchCatalogLatencyMs).toEqual({ p50: 100, p95: 100, n: 1 });
	});
});
