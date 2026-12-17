// Credit top-ups through a Coinbase checkout page (docs/coinbase-business.md).
//
// POST /api/credits/coinbase   { amount_usd: 25 } -> { topup: { id, url, x402_url, ... } }
//   Creates a single-use checkout. Send the buyer to `url`, or have an agent pay
//   `x402_url`. With { buy: { kind: 'plan', id: 'pro' } } in place of an amount,
//   the payment also buys that (api/purchases.js lists the kinds).
// GET  /api/credits/coinbase?id=<topup id>        -> { topup, balance_usd }
//   Asks Coinbase where that payment stands and credits it once it is paid.
// GET  /api/credits/coinbase                      -> { topups, balance_usd }
//   The same for every top-up the caller still has open.
//
// The reply to a GET is never the buyer's word: credits land only when Coinbase
// itself reports the checkout as completed (api/_lib/credit-coinbase.js).

import { getSessionUser, authenticateBearer, extractBearer } from '../_lib/auth.js';
import { cors, error, json, method, wrap, readJson, rateLimited, respondError } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { isUuid } from '../_lib/validate.js';
import { getCreditAccount } from '../_lib/credits.js';
import { coinbaseTopupOptions, createTopup, getTopup, publicTopup, syncOpenTopups, syncTopup } from '../_lib/credit-coinbase.js';

async function resolveUserId(req, res) {
	const session = await getSessionUser(req, res);
	if (session) return session.id;
	const bearer = await authenticateBearer(extractBearer(req));
	return bearer?.userId || null;
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	const ipLimit = await limits.authedReadIp(clientIp(req));
	if (!ipLimit.success) return rateLimited(res, ipLimit);
	const userId = await resolveUserId(req, res);
	if (!userId) return error(res, 401, 'unauthorized', 'sign in to add credits');
	if (!coinbaseTopupOptions()) return error(res, 503, 'coinbase_not_configured', 'Coinbase payments are not available right now.');
	const noStore = { 'cache-control': 'private, no-store' };

	try {
		if (req.method === 'POST') {
			const rl = await limits.coinbaseTopup(userId);
			if (!rl.success) return rateLimited(res, rl);
			const body = await readJson(req);
			return json(res, 201, { topup: await createTopup({ userId, amount: body?.amount_usd, buy: body?.buy ?? null, req }) }, noStore);
		}

		const id = new URL(req.url, 'http://x').searchParams.get('id');
		if (id) {
			if (!isUuid(id)) return error(res, 400, 'bad_request', 'id must be a top-up id');
			const row = await getTopup(userId, id);
			if (!row) return error(res, 404, 'not_found', 'top-up not found');
			const topup = publicTopup(row.status === 'pending' ? await syncTopup(row) : row);
			return json(res, 200, { topup, balance_usd: (await getCreditAccount(userId)).balanceUsd }, noStore);
		}
		const topups = (await syncOpenTopups(userId)).map(publicTopup);
		return json(res, 200, { topups, balance_usd: (await getCreditAccount(userId)).balanceUsd }, noStore);
	} catch (err) {
		// `expose` marks messages written for the buyer. respondError would replace
		// a 5xx one with "internal error", hiding that they can simply try again.
		if (err.expose) return error(res, err.status, err.code, err.message);
		return respondError(res, err.status || 500, err.code || 'topup_failed', err);
	}
});
