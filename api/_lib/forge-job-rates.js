// The one definition of a Forge job success rate.
//
// /api/nvidia/stats, scripts/forge-protected-lanes.mjs and the docs all read
// success_pct, and the protected-lanes rule in docs/ops/forge-protected-lanes.md
// turns it into "hands off this lane". So the rule lives here, once, and every
// window (24h, 7d, 30d) is counted the same way.

import { FORGE_JOB_HARD_TTL_MINUTES } from './forge-job-deadline.js';

// A job still marked `generating` this long after it started can no longer
// finish: every lane's reap limit in api/cron/forge-finalize.js (LANE_TIME_LIMITS,
// at most the 45-minute hard TTL) has passed, plus 15 minutes for the finalize
// cron to have had its chance. Counting it as in progress forever would hide a
// lane whose jobs silently vanish, so past this age it counts as failed.
export const ABANDONED_AFTER_MINUTES = FORGE_JOB_HARD_TTL_MINUTES + 15;

export const JOB_COUNTING = Object.freeze({
	success_pct: 'done / (done + failed) * 100, rounded to one decimal, over forge_creations rows created inside the window. null when the window has no finished job.',
	done: 'rows with status done.',
	failed: `rows with status failed (including ones a failover later replaced), plus abandoned rows.`,
	abandoned: `rows still marked generating ${ABANDONED_AFTER_MINUTES} or more minutes after they started: past every lane's reap limit, so they can no longer finish. Counted inside failed and also shown on their own.`,
	in_progress: `rows marked generating for less than ${ABANDONED_AFTER_MINUTES} minutes. Neither a success nor a failure yet, so excluded from success_pct.`,
	windows: 'every window (24h, 7d, 30d) counts rows by created_at, so a job belongs to the window it started in.',
});

/** Success percentage for finished jobs, or null when nothing has finished. */
export function successPct(done, failed) {
	const d = Number(done) || 0;
	const f = Number(failed) || 0;
	if (d + f === 0) return null;
	return Math.round((d / (d + f)) * 1000) / 10;
}
