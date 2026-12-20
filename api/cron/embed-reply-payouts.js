// @ts-check
// GET /api/cron/embed-reply-payouts: pays sites their accrued share of
// pay-per-reply revenue through CDP Disbursements (api/_lib/embed-payouts.js).
//
// Daily. Off until the platform Coinbase account is configured: it answers
// 503 `disbursements_not_configured` and moves nothing. Authenticated like
// every other cron (requireCron, docs/ops/cron-auth.md).

import { error, json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { embedPayoutsConfig, runEmbedPayouts } from '../_lib/embed-payouts.js';

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;
	const config = embedPayoutsConfig();
	if (!config) {
		return error(res, 503, 'disbursements_not_configured', 'site payouts are off until EMBED_PAYOUTS_ENABLED, COINBASE_DISBURSEMENT_SOURCE_ACCOUNT_ID and the CDP key are set');
	}
	return json(res, 200, await runEmbedPayouts({ config }));
});
