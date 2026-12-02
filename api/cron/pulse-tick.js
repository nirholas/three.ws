// @ts-check
// GET/POST /api/cron/pulse-tick: the old trigger for the platform-run agent
// activity engine. The engine is a closed product (synthetic_activity, see
// api/_lib/closed-products.js), so every tick answers the closed body and does
// no work. The handler stays only so an existing scheduler entry gets a clean
// 200 instead of a 404 until the entry is removed.

import { json, method, wrapCron } from '../_lib/http.js';
import { runCirculationTick } from '../_lib/circulation.js';
import { requireCron } from '../_lib/cron-auth.js';

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;

	const out = await runCirculationTick();
	return json(res, 200, out);
});
