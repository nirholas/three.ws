// Credits that refill themselves under a Coinbase mandate (docs/coinbase-business.md,
// "Automatic refills"; engine in api/_lib/credit-autorefill.js).
//
// GET    /api/credits/autorefill
//        -> { autorefill: { status, threshold_usd, refill_usd, monthly_cap_usd,
//             approval_url, last_error, charges: [...] } | null, options, balance_usd }
//        Asks Coinbase whether a pending approval went through.
// POST   /api/credits/autorefill  { threshold_usd, refill_usd, monthly_cap_usd }
//        Starts or changes automatic refills. Send the person to `approval_url`
//        to approve the caps on Coinbase; a threshold change alone needs no new approval.
// POST   /api/credits/autorefill  { action: "resume" }
//        After a decline, turns refills back on once the mandate still holds.
// DELETE /api/credits/autorefill
//        Cancels the mandate at Coinbase and stops refills.
//
// 503 mandates_not_configured until COINBASE_MANDATES_ENABLED, the CDP key and
// COINBASE_MANDATES_TARGET_ACCOUNT_ID are set.

import { getRequestUser, requestUserHasScope } from '../_lib/auth.js';
import { cors, error, json, method, wrap, readJson, rateLimited, respondError } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { requireCsrf } from '../_lib/csrf.js';
import { getCreditAccount } from '../_lib/credits.js';
import {
	autorefillOptions,
	cancelAutorefill,
	getAutorefill,
	listAutorefillCharges,
	publicAutorefill,
	resumeAutorefill,
	setupAutorefill,
	syncAutorefill,
} from '../_lib/credit-autorefill.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,DELETE,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST', 'DELETE'])) return;

	const ipLimit = await limits.authedReadIp(clientIp(req));
	if (!ipLimit.success) return rateLimited(res, ipLimit);
	const user = await getRequestUser(req, res);
	if (!user) return error(res, 401, 'unauthorized', 'sign in to manage your credits');
	const write = req.method !== 'GET';
	// It sets up charges to the person's Coinbase wallet: a key needs the wallet scopes.
	const scope = write ? 'wallet:write' : 'wallet:read';
	if (!requestUserHasScope(user, scope)) return error(res, 403, 'insufficient_scope', `this token needs ${scope}`);
	const options = autorefillOptions();
	if (!options) return error(res, 503, 'mandates_not_configured', 'Automatic refills are not available right now.');
	const noStore = { 'cache-control': 'private, no-store' };
	const userId = user.id;

	try {
		if (write) {
			const rl = await limits.coinbaseTopup(userId);
			if (!rl.success) return rateLimited(res, rl);
			if (!(await requireCsrf(req, res, userId))) return;
		}
		let row;
		if (req.method === 'POST') {
			const body = (await readJson(req)) || {};
			row = body.action === 'resume' ? await resumeAutorefill({ userId }) : await setupAutorefill({ userId, body, req });
		} else if (req.method === 'DELETE') {
			row = await cancelAutorefill({ userId, req });
		} else {
			row = await getAutorefill(userId);
			if (row?.status === 'pending_approval') row = await syncAutorefill(row);
		}
		const charges = row ? await listAutorefillCharges(userId) : [];
		return json(
			res,
			req.method === 'POST' && !row?.approved_at ? 201 : 200,
			{ autorefill: publicAutorefill(row, charges), options, balance_usd: (await getCreditAccount(userId)).balanceUsd },
			noStore,
		);
	} catch (err) {
		// `expose` marks messages written for the person; respondError would
		// replace a 5xx one with "internal error".
		if (err.expose) return error(res, err.status, err.code, err.message);
		return respondError(res, err.status || 500, err.code || 'autorefill_failed', err);
	}
});
