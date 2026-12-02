// GET /api/cron/mirror-fanout - retired with automatic copy trading.
//
// Automatic copy trading is a closed product (api/_lib/closed-products.js): the
// platform no longer places trades in a follower's wallet on a leader's signals.
// This handler stays so the scheduler entry still resolves, answers at once, and
// reads nothing and trades nothing.

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;
	return json(res, 200, { ok: true, closed: true, product: 'agent_mirror', note: 'automatic copy trading is closed; no mirrored trades are placed' });
});
