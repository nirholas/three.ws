// GET /api/cron/nvidia-opportunity-watch: twice a day, read NVIDIA's public
// blog, technical blog and developer-forum announcement feeds plus the GTC
// startup and call-for-submissions pages, and page ops once per opportunity
// three.ws could enter (a contest, hackathon, challenge, call for submissions,
// startup pitch, pavilion or credits program), with its deadline, link and a
// note on how it fits three.ws.
//
// Why: the Cosmos Cookoff and the G-Assist plug-in hackathon both promised to
// feature their winners on NVIDIA's own channels, and both opened and closed
// without anyone here noticing. Rules decide what alerts; the model only
// writes the summary (api/_lib/nvidia-opportunities.js). Already-alerted
// opportunities live in one cache-backed state key, so a rerun, a cross-post or
// a "last chance" reminder never alerts twice.
//
// Schedule: vercel.json `crons`, fired by the scheduler tick (api/_lib/cron-tick.js).
// In the essentials cron profile it also needs CRON_EXTRA to name it
// (api/_lib/cron-profile.js). Runbook: docs/ops/nvidia-opportunity-watch.md.
// Tracker: docs/nvidia-opportunities.md.

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { runOpportunityWatch } from '../_lib/nvidia-opportunities.js';

/**
 * The handler body, with its run injectable so tests can drive it without the
 * network.
 * @param {{ run?: typeof runOpportunityWatch }} [deps]
 */
export function createHandler({ run = runOpportunityWatch } = {}) {
	return async (req, res) => {
		if (!method(req, res, ['GET', 'POST'])) return;
		if (!requireCron(req, res)) return;

		const report = await run();
		const failed = report.sources.filter((s) => s.status === 'failed');
		// Cloud Run log line first: alerts are best-effort, the log is not.
		console.log(
			`[nvidia-opportunity-watch] ${report.sources.length - failed.length}/${report.sources.length} sources read, ` +
				`${report.scanned} items, ${report.candidates.length} opportunities, ${report.alerted.length} alerted` +
				(failed.length ? `; failed: ${failed.map((s) => `${s.id} (${s.error})`).join(', ')}` : ''),
		);
		return json(res, 200, { ok: true, ...report });
	};
}

export default wrapCron(createHandler());
