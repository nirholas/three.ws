// @ts-check
// GET /api/cron/content-safety-sweep: the recurring half of the public-listing
// safety screen (api/_lib/content-safety.js).
//
// Promotes models whose maker asked for public while the screen was unavailable,
// holds the ones that stay unscreenable past the deadline for an admin, takes down
// already-public models the screen blocks, and pages when the screen itself is
// down. Also warns the operator about public reports close to their deadline
// (api/_lib/safety-reports.js). Logic and rationale: api/_lib/content-safety-sweep.js. Runs every 5
// minutes from Cloud Scheduler.

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { sweepContentSafety } from '../_lib/content-safety-sweep.js';
import { warnDueReports } from '../_lib/safety-reports.js';
import { captureException } from '../_lib/sentry.js';

// vercel.json declares 300s for this route; wrapCron only honors it when the
// budget is passed in, otherwise it cuts the run at its 120s default.
export const maxDuration = 300;

// Models already public but never screened, judged per run (default 10, so about
// 2,880 a day at the 5-minute cadence). Each costs roughly 55 Workers AI neurons
// (image ~45 + text ~9), and the Workers AI free allocation is 10,000 neurons a
// day shared with every other vision caller, so on the free plan set this to 0-1
// to keep new publish requests answering; on Workers Paid the default clears the
// 16.7k pre-screen backlog in about six days for roughly US$10. 0 turns it off.
export function backfillLimit(env = process.env) {
	const n = parseInt(env.CONTENT_SAFETY_BACKFILL_LIMIT ?? '', 10);
	if (!Number.isFinite(n) || n < 0) return 10;
	return Math.min(n, 50);
}

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET'])) return;
	if (!requireCron(req, res)) return;
	// Reports with a legal deadline first: they must be warned about even when the
	// model screen is down. A failure here must not stop the sweep.
	const dueReports = await warnDueReports().catch((err) => {
		captureException(err, { route: 'content-safety-sweep', stage: 'due-reports' });
		return null;
	});
	const stats = await sweepContentSafety({ backfillLimit: backfillLimit() });
	return json(res, 200, { ok: true, ...stats, dueReports });
}, { maxDurationMs: maxDuration * 1000 });
