// GET /api/ops/forge-smoke: what the daily Forge smoke run saw.
//
// The run (api/cron/forge-smoke.js, write-up in docs/ops/forge-smoke.md) walks
// the user's front door twice a day and stores one record per run: passed,
// passed on a named fallback, throttled, failed (step, provider, response) or
// skipped. This board returns that history with a per-leg summary, the run in
// flight (if any), the lock holder, the model the rotating legs work on, the
// schedule and the daily cost.
//
//   limit  How many runs to return, newest first, 1 to 60. Default 20.
//
// Auth: authorizeOps (admin session, or x-ops-secret / OPS_SECRET). Read-only:
// cache reads and nothing else.

import { cors, json, method, wrap, error, rateLimited } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { authorizeOps } from '../_lib/ops-auth.js';
import { respondMfaRequired } from '../_lib/admin-mfa.js';
import { cacheGetFresh } from '../_lib/cache.js';
import { readRuns, readInflight, readSubject, LOCK_KEY, MAX_RUNS } from '../_lib/forge-smoke-runs.js';
import { summarizeSmokeRuns } from '../_lib/forge-smoke-outcome.js';

export const maxDuration = 15;

/** What the run costs and when it fires; stated here so the board carries it. */
export const SMOKE_SCHEDULE = Object.freeze({
	cron: '30 9,21 * * *',
	slots: [
		{ at: '09:30 UTC', slot: 'text', legs: ['text'], checks: ['forge health', 'agent payment surfaces', 'LLM chain', 'Redis quota'] },
		{ at: '21:30 UTC', slot: 'rotate', legs: ['photo', 'edit'], alternates: 'by UTC day' },
	],
	daily_cost: '1.5 GPU generations a day on average: one text generation with one reference image daily, one photo reconstruction every other day, and one CPU simplify on the days between',
});

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,OPTIONS' })) return;
	if (!method(req, res, ['GET'])) return;

	const rl = await limits.authedReadIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const auth = await authorizeOps(req);
	if (auth.mfaRequired) return respondMfaRequired(res);
	if (!auth.ok) return error(res, 401, 'unauthorized', 'ops secret or admin session required');

	const url = new URL(req.url, 'http://localhost');
	const asked = Number.parseInt(url.searchParams.get('limit') || '', 10);
	const limit = Number.isFinite(asked) ? Math.min(Math.max(asked, 1), MAX_RUNS) : 20;

	const [runs, inflight, subject, lock] = await Promise.all([readRuns(), readInflight(), readSubject(), cacheGetFresh(LOCK_KEY)]);
	return json(
		res,
		200,
		{
			ok: true,
			summary: summarizeSmokeRuns(runs),
			runs: runs.slice(0, limit),
			inflight,
			lock: lock || null,
			subject,
			schedule: SMOKE_SCHEDULE,
		},
		{ 'cache-control': 'private, no-store' },
	);
});
