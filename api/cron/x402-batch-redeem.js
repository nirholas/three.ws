// @ts-check
// GET /api/cron/x402-batch-redeem: claims the newest voucher of every live x402
// `batch-settlement` channel and pays out what settles.
//
// Runs every 5 minutes (BATCH_REDEEM_INTERVAL_SECONDS in api/_lib/x402/batch.js,
// the vercel.json schedule must match). Every channel is opened with a grace
// period of at least 6 intervals (the default is 86,400 s, 288 passes), so a
// closing channel is sealed long before a buyer's forced close could take back
// voucher value. The pass itself is api/_lib/x402/batch-redeem.js.

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';
import { runBatchRedeemPass } from '../_lib/x402/batch-redeem.js';

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;
	const summary = await runBatchRedeemPass();
	return json(res, 200, summary);
});
