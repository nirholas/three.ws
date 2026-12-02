#!/usr/bin/env node
// What people actually use on three.ws, ranked, with the lists that say what
// to improve next. Local operator CLI: no admin endpoint, read-only.
//
//   npm run usage:report -- --prod-env               last 30 days vs the 30 before
//   npm run usage:report -- --prod-env --days 7      a shorter window
//   npm run usage:report -- --prod-env --json        machine-readable
//   npm run usage:report -- --skip-db                request logs only
//
// Two sources, both real:
// 1. Every request Cloud Run served, from the Cloud Logging Log Analytics
//    linked dataset in BigQuery (three_ws_request_logs). HTML is served
//    `private, no-cache`, so the CDN never answers a page view itself and the
//    request log holds every one. Bots, link unfurlers, monitors and our own
//    scheduler are separated by user agent.
// 2. Product events in Postgres: usage_events by kind and tool (MCP tools,
//    API products, LLM and vision lanes), Forge generations, sign-ups, agents.
//
// Flags:
//   --days N        window length (default 30, max 45: the bucket keeps 90)
//   --prod-env      read DATABASE_URL from the three-ws-api Cloud Run service
//   --skip-db       request logs only
//   --project ID    GCP project holding the log bucket (default aerial-vehicle-466722-p5)
//   --dataset NAME  linked dataset (default three_ws_request_logs)
//   --account EMAIL gcloud account (else GCP_ACCOUNT or CLOUDSDK_CORE_ACCOUNT)
//   --max-gb N      refuse any query that would bill more than N GB (default 200)
//   --top N         rows per ranked list (default 25)
//   --json          print the whole report as JSON
//
// Privacy: visitor counts are computed inside BigQuery as approximate distinct
// counts; no IP, user agent or visitor key ever reaches this process.
//
// Exit codes: 0 report printed, 1 bad arguments, 2 BigQuery unreachable.

import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ensureGcloudOnPath } from './lib/gcloud-path.mjs';
import { loadRepoEnv, flagValue } from './lib/forge-report-cli.mjs';
import {
	buildSurfaceIndex, buildPathMap, rankUsage, coverageSql, pagePathsSql, surfaceStatsSql, totalsSql, apiStatsSql, trend,
} from './lib/usage-report-core.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const VALUE_FLAGS = ['--days', '--project', '--dataset', '--account', '--max-gb', '--top', '--service'];
const BOOL_FLAGS = ['--prod-env', '--skip-db', '--json', '--help'];
for (let i = 0; i < args.length; i++) {
	if (VALUE_FLAGS.includes(args[i])) { i++; continue; }
	if (!BOOL_FLAGS.includes(args[i])) {
		console.error(`usage-report: unknown argument ${args[i]}\nUsage: npm run usage:report -- [--prod-env] [--days 30] [--json] [--skip-db] [--top 25]`);
		process.exit(1);
	}
}
if (args.includes('--help')) {
	console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 33).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
	process.exit(0);
}

const days = Number(flagValue(args, 'days', '30'));
if (!Number.isFinite(days) || days < 1 || days > 45) {
	console.error('usage-report: --days must be between 1 and 45 (the comparison window doubles it, and the bucket keeps 90 days).');
	process.exit(1);
}
const top = Math.max(5, Number(flagValue(args, 'top', '25')) || 25);
const project = flagValue(args, 'project', process.env.GCP_PROJECT || 'aerial-vehicle-466722-p5');
const dataset = flagValue(args, 'dataset', 'three_ws_request_logs');
const service = flagValue(args, 'service', 'three-ws-api');
const account = flagValue(args, 'account', process.env.GCP_ACCOUNT || process.env.CLOUDSDK_CORE_ACCOUNT || '');
const maxBytes = String(Math.round(Number(flagValue(args, 'max-gb', '200')) * 1e9));
const asJson = args.includes('--json');
if (account) process.env.CLOUDSDK_CORE_ACCOUNT = account;

const log = (...m) => { if (!asJson) console.error(...m); };

function accessToken() {
	if (!ensureGcloudOnPath()) throw new Error('gcloud is not installed on this machine');
	const r = spawnSync('gcloud', ['auth', 'print-access-token', ...(account ? [`--account=${account}`] : [])], { encoding: 'utf8' });
	if (r.status !== 0) throw new Error(`gcloud auth print-access-token failed: ${(r.stderr || '').trim().split('\n').pop()} (run gcloud auth login, or pass --account)`);
	return r.stdout.trim();
}

let token;
let bytesBilled = 0;

function rowsFrom(res) {
	const fields = res.schema?.fields || [];
	return (res.rows || []).map((row) => Object.fromEntries(fields.map((f, i) => [f.name, row.f[i]?.v ?? null])));
}

async function bq(query, params) {
	const base = `https://bigquery.googleapis.com/bigquery/v2/projects/${project}`;
	const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
	const body = { query, useLegacySql: false, maximumBytesBilled: maxBytes, timeoutMs: 60_000, maxResults: 50_000 };
	if (params) Object.assign(body, { parameterMode: 'NAMED', queryParameters: params });
	let res = await fetch(`${base}/queries`, { method: 'POST', headers, body: JSON.stringify(body) }).then((r) => r.json());
	if (res.error) throw new Error(res.error.message);
	const jobId = res.jobReference?.jobId;
	const location = res.jobReference?.location;
	while (!res.jobComplete) {
		res = await fetch(`${base}/queries/${jobId}?location=${location}&timeoutMs=60000&maxResults=50000`, { headers }).then((r) => r.json());
		if (res.error) throw new Error(res.error.message);
	}
	bytesBilled += Number(res.totalBytesBilled || 0);
	const rows = rowsFrom(res);
	let pageToken = res.pageToken;
	while (pageToken) {
		const page = await fetch(`${base}/queries/${jobId}?location=${location}&maxResults=50000&pageToken=${encodeURIComponent(pageToken)}`, { headers }).then((r) => r.json());
		if (page.error) throw new Error(page.error.message);
		rows.push(...rowsFrom({ schema: res.schema, rows: page.rows }));
		pageToken = page.pageToken;
	}
	return rows;
}

function mapParam(map) {
	return [{
		name: 'map',
		parameterType: { type: 'ARRAY', arrayType: { type: 'STRUCT', structTypes: [{ name: 'p', type: { type: 'STRING' } }, { name: 's', type: { type: 'STRING' } }] } },
		parameterValue: { arrayValues: map.map(({ p, s }) => ({ structValues: { p: { value: p }, s: { value: s } } })) },
	}];
}

async function requestLogSection() {
	const opts = { table: `${project}.${dataset}._AllLogs`, service, days };
	const routes = JSON.parse(readFileSync(path.join(REPO_ROOT, 'vercel.json'), 'utf8')).routes;
	const pages = JSON.parse(readFileSync(path.join(REPO_ROOT, 'data/pages.json'), 'utf8'));
	const index = buildSurfaceIndex(routes, pages);

	log(`usage-report: reading ${days * 2} days of request logs from ${project}.${dataset}...`);
	const [coverage, totals, pathRows, apiRows] = await Promise.all([
		bq(coverageSql(opts)), bq(totalsSql(opts)), bq(pagePathsSql(opts)), bq(apiStatsSql(opts)),
	]);
	const { map, samples } = buildPathMap(pathRows, index);
	const surfaceRows = map.length ? await bq(surfaceStatsSql(opts), mapParam(map)) : [];

	const cov = Object.fromEntries(coverage.map((c) => [c.win, c]));
	const cur = cov.cur || {};
	const firstTs = Number(cov.prev?.first_ts || cur.first_ts || 0) * 1000;
	const spanDays = firstTs ? (Date.now() - firstTs) / 86_400_000 : 0;
	const hasPriorWindow = Number(cov.prev?.human_views || 0) > 0 && spanDays >= days * 1.9;
	const fullCoverage = spanDays >= days * 0.95;
	const tot = Object.fromEntries(totals.map((t) => [t.win, t]));
	const humanViews = Number(cur.human_views || 0);
	const botViews = Number(cur.bot_views || 0);
	const scraperViews = Number(cur.scraper_views || 0);
	const fleetViews = Number(cur.fleet_views || 0);
	const hours = Math.max(1, Math.round(spanDays * 24));
	const historyText = spanDays >= 2 ? `${Math.round(spanDays * 10) / 10} days` : `${hours} hour${hours === 1 ? '' : 's'}`;

	const ranked = rankUsage({ surfaceRows, apiRows, index, samples, hasPriorWindow, fullCoverage });
	return {
		coverage: {
			requestedDays: days,
			historyDays: Math.round(spanDays * 10) / 10,
			fullCoverage,
			hasPriorWindow,
			note: fullCoverage ? null : `the request-log dataset holds ${historyText} so far (Log Analytics backfills older logs over several days), so request counts cover that span only; trends need ${days * 2} days.`,
		},
		totals: {
			pageViews: humanViews,
			visitors: Number(tot.cur?.visitors || 0),
			apiClients: Number(tot.cur?.api_clients || 0),
			botViews,
			scraperViews,
			fleetViews,
			botSharePct: humanViews + botViews + scraperViews + fleetViews ? Math.round(((botViews + scraperViews + fleetViews) / (humanViews + botViews + scraperViews + fleetViews)) * 1000) / 10 : 0,
			visitorsTrendPct: hasPriorWindow ? trend(Number(tot.cur?.visitors || 0), Number(tot.prev?.visitors || 0)) : null,
		},
		...ranked,
	};
}

async function databaseSection() {
	if (args.includes('--prod-env')) {
		const { loadCloudRunEnv } = await import('./lib/cloud-run-env.mjs');
		loadCloudRunEnv({ wanted: /^DATABASE_URL$/, required: ['DATABASE_URL'] });
	} else {
		loadRepoEnv();
	}
	if (!process.env.DATABASE_URL) return { skipped: 'DATABASE_URL is not set; rerun with --prod-env to read it from Cloud Run.' };
	const { sql } = await import('../api/_lib/db.js');
	const cur = `${days} days`;
	const prev = `${days * 2} days`;
	const [kinds, tools, apiProducts, forge, forgePaths, people] = await Promise.all([
		sql`SELECT kind,
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval)::int AS events,
			count(*) FILTER (WHERE created_at <= now() - ${cur}::interval)::int AS prev_events,
			count(DISTINCT coalesce(user_id::text, client_id::text, api_key_id::text)) FILTER (WHERE created_at > now() - ${cur}::interval)::int AS actors
			FROM usage_events WHERE created_at > now() - ${prev}::interval GROUP BY kind ORDER BY events DESC`,
		sql`SELECT tool,
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval)::int AS calls,
			count(*) FILTER (WHERE created_at <= now() - ${cur}::interval)::int AS prev_calls,
			count(DISTINCT coalesce(user_id::text, client_id::text, api_key_id::text)) FILTER (WHERE created_at > now() - ${cur}::interval)::int AS actors,
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval AND status = 'error')::int AS failed,
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval AND status IN ('sign_in_required', 'insufficient_scope'))::int AS gated
			FROM usage_events WHERE kind = 'tool_call' AND tool IS NOT NULL AND created_at > now() - ${prev}::interval
			GROUP BY tool ORDER BY calls DESC LIMIT 60`,
		sql`SELECT tool,
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval)::int AS calls,
			count(*) FILTER (WHERE created_at <= now() - ${cur}::interval)::int AS prev_calls,
			count(DISTINCT coalesce(user_id::text, api_key_id::text)) FILTER (WHERE created_at > now() - ${cur}::interval)::int AS actors
			FROM usage_events WHERE kind = 'api' AND tool IS NOT NULL AND created_at > now() - ${prev}::interval
			GROUP BY tool ORDER BY calls DESC LIMIT 40`,
		sql`SELECT
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval)::int AS generations,
			count(*) FILTER (WHERE created_at <= now() - ${cur}::interval)::int AS prev_generations,
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval AND status = 'failed')::int AS failed,
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval AND status = 'done')::int AS done,
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval AND downloaded)::int AS downloaded,
			count(*) FILTER (WHERE created_at > now() - ${cur}::interval AND status = 'done' AND (visibility IS NULL OR visibility = 'public'))::int AS public_done,
			count(DISTINCT coalesce(user_id::text, client_key)) FILTER (WHERE created_at > now() - ${cur}::interval)::int AS creators,
			count(DISTINCT coalesce(user_id::text, client_key)) FILTER (WHERE created_at <= now() - ${cur}::interval)::int AS prev_creators
			FROM forge_creations WHERE created_at > now() - ${prev}::interval AND NOT coalesce(internal, false)`,
		sql`SELECT coalesce(path, 'text') AS path, count(*)::int AS generations,
			count(*) FILTER (WHERE status = 'failed')::int AS failed,
			count(DISTINCT coalesce(user_id::text, client_key))::int AS creators
			FROM forge_creations WHERE created_at > now() - ${cur}::interval AND NOT coalesce(internal, false)
			GROUP BY 1 ORDER BY generations DESC`,
		sql`SELECT
			(SELECT count(*) FROM users WHERE created_at > now() - ${cur}::interval)::int AS signups,
			(SELECT count(*) FROM users WHERE created_at BETWEEN now() - ${prev}::interval AND now() - ${cur}::interval)::int AS prev_signups,
			(SELECT count(*) FROM agent_identities WHERE created_at > now() - ${cur}::interval)::int AS agents,
			(SELECT count(*) FROM agent_identities WHERE created_at BETWEEN now() - ${prev}::interval AND now() - ${cur}::interval)::int AS prev_agents`,
	]);
	const f = forge[0] || {};
	const p = people[0] || {};
	const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : 0);
	return {
		people: {
			signups: p.signups, signupsTrendPct: trend(p.signups, p.prev_signups),
			agentsCreated: p.agents, agentsTrendPct: trend(p.agents, p.prev_agents),
		},
		forge: {
			generations: f.generations, generationsTrendPct: trend(f.generations, f.prev_generations),
			creators: f.creators, creatorsTrendPct: trend(f.creators, f.prev_creators),
			failedPct: pct(f.failed, f.generations), downloadedPct: pct(f.downloaded, f.done),
			publicPct: pct(f.public_done, f.done),
			byPath: forgePaths.map((r) => ({ path: r.path, generations: r.generations, creators: r.creators, failedPct: pct(r.failed, r.generations) })),
		},
		eventKinds: kinds.map((k) => ({ kind: k.kind, events: k.events, actors: k.actors, trendPct: trend(k.events, k.prev_events) })),
		mcpTools: tools.map((t) => ({ tool: t.tool, calls: t.calls, actors: t.actors, failedPct: pct(t.failed, t.calls), signInWallPct: pct(t.gated, t.calls), trendPct: trend(t.calls, t.prev_calls) })),
		apiProducts: apiProducts.map((t) => ({ tool: t.tool, calls: t.calls, actors: t.actors, trendPct: trend(t.calls, t.prev_calls) })),
	};
}

const fmtN = (n) => Number(n || 0).toLocaleString('en-US');
const fmtT = (t) => (t == null ? '' : ` (${t > 0 ? '+' : ''}${t}%)`);

function printText(report) {
	const out = [];
	const r = report.requests;
	out.push(`three.ws usage: last ${days} days, compared with the ${days} before`);
	if (r?.error) out.push(`\nRequest logs: unavailable (${r.error})`);
	if (r && !r.error) {
		if (r.coverage.note) out.push(`Note: ${r.coverage.note[0].toUpperCase()}${r.coverage.note.slice(1)} Product events below cover the full window.`);
		out.push(`\nPeople on the site: ${fmtN(r.totals.visitors)} visitors${fmtT(r.totals.visitorsTrendPct)}, ${fmtN(r.totals.pageViews)} page views, ${fmtN(r.totals.apiClients)} API clients. Automated traffic was ${r.totals.botSharePct}% of page loads and is excluded: ${fmtN(r.totals.botViews)} from declared bots, ${fmtN(r.totals.scraperViews)} from browser-looking clients that never ran the page's JavaScript, ${fmtN(r.totals.fleetViews)} from crawler fleets behind one browser string.`);
		out.push(`\nMost used surfaces (by visitors):`);
		r.surfaces.slice(0, top).forEach((s, i) => out.push(`${String(i + 1).padStart(3)}. ${s.title} ${s.path !== s.title ? `${s.path} ` : ''}- ${fmtN(s.visitors)} visitors${fmtT(s.visitorsTrendPct)}, ${fmtN(s.views)} views${s.serverErrors ? `, ${s.errorRatePct}% 5xx` : ''}${s.p95Ms >= 1000 ? `, p95 ${s.p95Ms} ms` : ''}`));
		out.push(`\nBusiest API families:`);
		r.apis.slice(0, top).forEach((a, i) => out.push(`${String(i + 1).padStart(3)}. ${a.family} - ${fmtN(a.calls)} calls${fmtT(a.callsTrendPct)}, ${fmtN(a.callers)} callers, ${a.machineSharePct}% machine, p95 ${a.p95Ms} ms${a.serverErrors ? `, ${a.errorRatePct}% 5xx` : ''}${a.rateLimited ? `, ${fmtN(a.rateLimited)} rate-limited` : ''}`));
		const o = r.opportunities;
		const list = (title, items, fmt) => { if (items?.length) { out.push(`\n${title}`); items.slice(0, top).forEach((it) => out.push(`  - ${fmt(it)}`)); } };
		list('Fix first (heavily used and failing):', o.fixFirst, (x) => `${x.what}: ${x.why}`);
		list('Speed up (heavily used and slow):', o.speedUp, (x) => `${x.what}: ${x.why}`);
		list('Broken links people follow (404 on a page path):', o.brokenLinks, (x) => `${x.what}: ${fmtN(x.notFound)} visits`);
		list('Growing (invest):', o.growing, (x) => `${x.title}: ${fmtT(x.visitorsTrendPct).trim()} visitors, now ${fmtN(x.visitors)}`);
		list('Declining (find out why):', o.declining, (x) => `${x.title}: ${fmtT(x.visitorsTrendPct).trim()} visitors, now ${fmtN(x.visitors)}`);
		if (o.unvisited) list(`Registered pages nobody opened (${o.unvisited.length}; promote, merge or retire):`, o.unvisited, (x) => `${x.title} ${x.path}`);
		else out.push(`\nUnvisited pages: needs ${days} days of history before it can say a page got no visits.`);
	}
	const d = report.database;
	if (d?.skipped) out.push(`\nProduct events: skipped (${d.skipped})`);
	if (d?.error) out.push(`\nProduct events: unavailable (${d.error})`);
	if (d && !d.skipped && !d.error) {
		out.push(`\nAccounts and agents: ${fmtN(d.people.signups)} sign-ups${fmtT(d.people.signupsTrendPct)}, ${fmtN(d.people.agentsCreated)} agents created${fmtT(d.people.agentsTrendPct)}.`);
		const fg = d.forge;
		out.push(`Forge: ${fmtN(fg.generations)} generations${fmtT(fg.generationsTrendPct)} by ${fmtN(fg.creators)} creators${fmtT(fg.creatorsTrendPct)}; ${fg.failedPct}% failed, ${fg.downloadedPct}% of finished models downloaded, ${fg.publicPct}% of finished models are public.`);
		fg.byPath.forEach((p) => out.push(`  - ${p.path}: ${fmtN(p.generations)} generations, ${fmtN(p.creators)} creators, ${p.failedPct}% failed`));
		out.push(`\nMCP tools by calls:`);
		d.mcpTools.slice(0, top).forEach((t, i) => out.push(`${String(i + 1).padStart(3)}. ${t.tool} - ${fmtN(t.calls)} calls${fmtT(t.trendPct)}, ${fmtN(t.actors)} callers${t.failedPct ? `, ${t.failedPct}% failed` : ''}${t.signInWallPct ? `, ${t.signInWallPct}% hit a sign-in wall` : ''}`));
		out.push(`\nAPI products by calls:`);
		d.apiProducts.slice(0, top).forEach((t, i) => out.push(`${String(i + 1).padStart(3)}. ${t.tool} - ${fmtN(t.calls)} calls${fmtT(t.trendPct)}, ${fmtN(t.actors)} accounts`));
		out.push(`\nAll product event kinds:`);
		d.eventKinds.forEach((k) => out.push(`  - ${k.kind}: ${fmtN(k.events)} events${fmtT(k.trendPct)}, ${fmtN(k.actors)} actors`));
	}
	if (report.bytesBilledGb != null) out.push(`\nBigQuery billed ${report.bytesBilledGb} GB for this report.`);
	console.log(out.join('\n'));
}

const report = { generatedAt: new Date().toISOString(), days };
let bqFailed = false;
try {
	token = accessToken();
	report.requests = await requestLogSection();
} catch (err) {
	bqFailed = true;
	report.requests = { error: err.message };
}
report.bytesBilledGb = Math.round((bytesBilled / 1e9) * 100) / 100;
if (!args.includes('--skip-db')) {
	try {
		report.database = await databaseSection();
	} catch (err) {
		report.database = { error: String(err.message || err).slice(0, 300) };
	}
}
if (asJson) console.log(JSON.stringify(report, null, 2));
else printText(report);
process.exit(bqFailed ? 2 : 0);
