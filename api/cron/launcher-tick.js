// @ts-check
// GET/POST /api/cron/launcher-tick - drives one tick of the coin launcher engine
// (api/_lib/launcher-engine.js) across every owner-enabled USER scope. Each user
// scope launches only that owner's agents, paid from the agent's own wallet.
// Platform-initiated (global) launches are closed (synthetic_activity), so a
// tick with no enabled user scope does nothing. Bounded by daily SOL caps, an
// hourly ceiling, the cadence gate and the circuit breaker.

import { json, method, wrapCron } from '../_lib/http.js';
import { runLauncherTick } from '../_lib/launcher-engine.js';
import { requireCron } from '../_lib/cron-auth.js';

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;

	const out = await runLauncherTick();
	return json(res, 200, out);
}, { requireWriteCapacity: true });
