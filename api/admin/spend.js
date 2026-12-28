// GET /api/admin/spend: what the platform's prepaid Replicate and OpenRouter
// accounts have spent today, against the limits in api/_lib/spend-guard.js.
// Auth: authorizeOps, the gate every internal board uses.

import { error, json, method, rateLimited, wrap } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { authorizeOps } from '../_lib/ops-auth.js';
import { respondMfaRequired } from '../_lib/admin-mfa.js';
import { spendReport } from '../_lib/spend-guard.js';

export default wrap(async (req, res) => {
	if (!method(req, res, ['GET'])) return;
	const rl = await limits.authedReadIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	const auth = await authorizeOps(req);
	if (auth.mfaRequired) return respondMfaRequired(res);
	if (!auth.ok) return error(res, 401, 'unauthorized', 'admin session or ops secret required');
	return json(res, 200, await spendReport(), { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
});
