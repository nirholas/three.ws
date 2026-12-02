// GET/POST /api/cron/x402-fresh-workers
//
// CLOSED (synthetic_activity, 2026-12-02). This cron used to mint single-use wallets that each
// paid one platform x402 endpoint and were then closed, which made platform
// spend look like many distinct payers. Payments the
// platform makes to its own endpoints from its own wallets read as real x402
// demand, so the driver is a closed product (api/_lib/closed-products.js) and
// its payment path is deleted. The handler stays only so an existing scheduler
// entry gets a clean 200 until the entry is removed.

import { json, method, wrapCron } from '../_lib/http.js';
import { requireCron } from '../_lib/cron-auth.js';

export default wrapCron(async (req, res) => {
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!requireCron(req, res)) return;
	return json(res, 200, { ok: true, closed: true, product: 'synthetic_activity' });
});
