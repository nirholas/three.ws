// GET /api/cron/teams-forge-sweep: finish Teams and Copilot "Create a 3D model"
// jobs whose run went away.
//
// Each job runs in its own request (api/microsoft-teams/forge-run.js), which
// polls the generator and replaces the posted card when the model is ready. If
// that request dies (an instance reclaimed, a revision rollout, a crash) or
// yields at its 13 minute budget while the model is still rendering, nothing
// else would settle the job: the card would sit on "generating" in a shared
// channel until someone happened to refresh it. This cron is the something
// else. Every two minutes it walks the active-job index and, for each job with
// no live run, probes the generator and updates the card for the whole chat
// with the model, the error, or the timeout (api/_lib/teams-forge.js
// sweepTeamsForge).

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { sweepTeamsForge } from '../_lib/teams-forge.js';

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET'])) return;
	if (!requireCron(req, res)) return;
	const report = await sweepTeamsForge();
	return json(res, 200, { ok: true, ...report });
});
