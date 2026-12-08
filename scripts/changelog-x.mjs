#!/usr/bin/env node
// Preview what the automatic X changelog lane will post. Sends nothing.
//
// Posting is done only by /api/cron/changelog-push (api/_lib/changelog-push.js,
// pushXLane), which keeps its record in Postgres, so a second poster here could
// only ever double-post. This script runs the lane's own planner and formatter
// against the local feed and, with DATABASE_URL set, the production lane state.
//
// Usage:
//   node scripts/changelog-x.mjs                 # the next tick, plus the backlog
//   node scripts/changelog-x.mjs --backfill=10   # the next 10 backfill posts, as posted
//   DATABASE_URL=... node scripts/changelog-x.mjs   # against production state
//
// Reads public/changelog.json (run `npm run build:pages` first if it is stale).

import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	backfillHash,
	backfillProvenance,
	formatXPost,
	loadXBackfill,
	loadXFilter,
	planXTick,
	xLaneConfig,
	xLength,
} from '../api/_lib/changelog-push.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const backfillArg = process.argv.find((a) => a.startsWith('--backfill='));
const backfillCount = backfillArg ? Math.max(1, Number(backfillArg.split('=')[1]) || 1) : 0;

const feed = JSON.parse(readFileSync(resolve(root, 'public/changelog.json'), 'utf8'));

let state = {};
if (process.env.DATABASE_URL) {
	const { neon } = await import('@neondatabase/serverless');
	const sql = neon(process.env.DATABASE_URL);
	const [row] = await sql`SELECT value FROM app_settings WHERE key = 'changelog_push_x'`;
	state = row?.value || {};
	console.log(`production state: ${(state.done || []).length} posted, last post ${state.lastPostAt || 'never'}${state.lastError ? `, last error ${state.lastError.status} ${state.lastError.message}` : ''}`);
} else {
	console.log('no DATABASE_URL: planning from an empty lane state');
}

const cfg = xLaneConfig();
const filter = loadXFilter();
const backfill = loadXBackfill();
const show = (label, e, provenance) => {
	const text = formatXPost(e, provenance);
	console.log(`\n--- ${label} · ${xLength(text)} chars as X counts them ---\n${text}`);
};

if (backfillCount) {
	// Walk the backfill as successive ticks would, ignoring the daily spacing.
	const done = [...(state.done || [])];
	for (let i = 0; i < backfillCount; i++) {
		const plan = planXTick({ feed, state: { done }, cfg: { ...cfg, liveDaily: 0 }, filter, backfill });
		const e = plan.backfill[0];
		if (!e) break;
		show(`backfill ${i + 1} of ${plan.backlog.backfill}`, e, backfillProvenance(backfill.entries.get(backfillHash(e))));
		done.push(backfillHash(e));
	}
	process.exit(0);
}

const plan = planXTick({ feed, state, cfg, filter, backfill });
console.log(`budget: ${plan.budget.used24h}/${cfg.dailyCap} posts in the last 24h (${plan.budget.backfill24h}/${cfg.backfillDaily} backfill)`);
console.log(`backlog: ${plan.backlog.live} live, ${plan.backlog.backfill} backfill`);
console.log(`at ${cfg.backfillDaily}/day the backfill takes ${cfg.backfillDaily ? Math.ceil(plan.backlog.backfill / cfg.backfillDaily) : 'infinite'} days`);
for (const e of plan.live) show('live', e, null);
for (const e of plan.backfill) show('backfill', e, backfillProvenance(backfill.entries.get(backfillHash(e))));
if (!plan.live.length && !plan.backfill.length) console.log('\nnothing due this tick');
