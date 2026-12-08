// The /api/mcp-grok usage figures scripts/grok-comarketing-numbers.mjs reports,
// as functions over any `sql` handle with a `query(text, params)` method (the
// Neon client in the script, PGlite in tests/grok-comarketing-numbers.test.js).

import { PREFERRED_CALLS } from '../../api/_lib/mcp-probe.js';

// Tool groups as the kit reports them. A generation call returns a pending job
// that get_job / check_job poll, so these count requests, not finished models.
export const GENERATION_TOOLS = ['forge_free', 'mesh_forge', 'forge_avatar', 'text_to_avatar', 'rig_mesh', 'refine_model'];
export const CATALOG_TOOLS = ['search_catalog', 'get_catalog_item', 'get_item_source'];

// Our own connector probe (api/cron/mcp-probe.js) calls this tool on
// /api/mcp-grok every five minutes, signed out, with exactly these arguments,
// and each call is written to usage_events like a caller's. It is our traffic,
// so every figure below leaves it out; a signed-in caller who sends the same
// words is still counted.
const PROBE_CALL = PREFERRED_CALLS['/api/mcp-grok'];
const PROBE_ROW = `tool = $3 and user_id is null and meta->'args_summary' = $4::jsonb`;

const isoDay = (d) => d.toISOString().slice(0, 10);
const num = (v) => (v === null || v === undefined ? null : Number(v));

/**
 * Tool calls on the Grok endpoint inside [from, toExclusive).
 * @param {{ query: (text: string, params: unknown[]) => Promise<any[]> }} sql
 * @param {{ from: string, toExclusive: string }} window ISO timestamps
 */
export async function grokEndpoint(sql, { from, toExclusive }) {
	const window = `kind = 'tool_call' and meta->>'server' = 'mcp-grok' and created_at >= $1 and created_at < $2`;
	const where = `${window} and not (${PROBE_ROW})`;
	const params = [from, toExclusive, PROBE_CALL.name, JSON.stringify(PROBE_CALL.arguments)];
	const [totals] = await sql.query(
		`select count(*) calls,
		        count(*) filter (where status = 'error') errors,
		        count(distinct date_trunc('day', created_at)) active_days
		   from usage_events where ${where}`,
		params,
	);
	const [probe] = await sql.query(`select count(*) calls from usage_events where ${window} and ${PROBE_ROW}`, params);
	const tools = await sql.query(`select tool, count(*) calls from usage_events where ${where} group by tool order by calls desc`, params);
	const [latency] = await sql.query(
		`select percentile_cont(0.5) within group (order by latency_ms) p50,
		        percentile_cont(0.95) within group (order by latency_ms) p95,
		        count(*) n
		   from usage_events where ${where} and tool = 'search_catalog' and status = 'ok'`,
		params,
	);
	const weekly = await sql.query(
		`select date_trunc('week', created_at)::date week, count(*) calls from usage_events where ${where} group by 1 order by 1`,
		params,
	);
	const byTool = Object.fromEntries(tools.map((r) => [r.tool, Number(r.calls)]));
	const sum = (names) => names.reduce((n, name) => n + (byTool[name] || 0), 0);
	return {
		calls: num(totals.calls),
		errors: num(totals.errors),
		activeDays: num(totals.active_days),
		generationCalls: sum(GENERATION_TOOLS),
		catalogCalls: sum(CATALOG_TOOLS),
		byTool,
		searchCatalogLatencyMs: { p50: Math.round(num(latency.p50) || 0), p95: Math.round(num(latency.p95) || 0), n: num(latency.n) },
		weekly: weekly.map((r) => ({ week: isoDay(new Date(r.week)), calls: Number(r.calls) })),
		probeCallsExcluded: num(probe.calls),
	};
}
