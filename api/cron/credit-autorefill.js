// @ts-check
// GET /api/cron/credit-autorefill: one pass of automatic credit refills under
// Coinbase mandates (api/_lib/credit-autorefill.js). Syncs approvals, moves
// charges already under way, then starts a refill for everyone whose balance
// is under their threshold.
//
// Every 5 minutes. Off until Mandates are configured: it answers
// 503 `mandates_not_configured` and charges nothing. Authenticated like every
// other cron (requireCron, docs/ops/cron-auth.md).

import { error, json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { coinbaseMandatesConfig } from '../_lib/coinbase-mandates.js';
import { runAutorefill } from '../_lib/credit-autorefill.js';

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;
	const config = coinbaseMandatesConfig();
	if (!config) {
		return error(res, 503, 'mandates_not_configured', 'automatic refills are off until COINBASE_MANDATES_ENABLED, COINBASE_MANDATES_TARGET_ACCOUNT_ID and the CDP key are set');
	}
	return json(res, 200, await runAutorefill({ config }));
});
