// Buy a plan, a developer plan or a data pass (docs/coinbase-business.md).
//
// GET  /api/purchases?kind=plan&id=pro
//   -> { purchase: { kind, id, label, amount_usd }, balance_usd, pay: { credits, coinbase } }
//   What it costs this account, and the ways it can pay here.
// POST /api/purchases   { kind, id, pay: 'credits' } -> { purchase, active_until, balance_usd, api_key? }
//   Buys it from the balance now. A new data pass returns its API key once.
// POST /api/purchases   { kind, id, pay: 'coinbase' } -> { topup: { id, url, ... } }
//   Opens a Coinbase checkout. Once it is paid the purchase completes on its own;
//   follow it with GET /api/credits/coinbase?id=<topup id>.
//
// kind is plan (pro, team, enterprise), dev_plan (builder, scale, enterprise) or
// pass (developer, pro, enterprise). Browser session and CSRF token only: an API
// key can spend credits on usage, but not commit the account to a plan.

import { randomUUID } from 'node:crypto';
import { getSessionUser } from './_lib/auth.js';
import { requireCsrf } from './_lib/csrf.js';
import { cors, error, json, method, wrap, readJson, rateLimited } from './_lib/http.js';
import { limits } from './_lib/rate-limit.js';
import { getCreditAccount } from './_lib/credits.js';
import { coinbaseTopupOptions, createTopup } from './_lib/credit-coinbase.js';
import { buyWithCredits, quotePurchase } from './_lib/purchases.js';

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	const user = await getSessionUser(req, res);
	if (!user) return error(res, 401, 'unauthorized', 'sign in to buy this');
	const noStore = { 'cache-control': 'private, no-store' };

	try {
		if (req.method === 'GET') {
			const q = new URL(req.url, 'http://x').searchParams;
			const purchase = await quotePurchase(user.id, { kind: q.get('kind'), id: q.get('id') });
			const { balanceUsd } = await getCreditAccount(user.id);
			const coinbase = coinbaseTopupOptions();
			return json(res, 200, {
				purchase,
				balance_usd: balanceUsd,
				pay: {
					credits: { enough: balanceUsd >= purchase.amount_usd, missing_usd: Math.max(0, Math.round((purchase.amount_usd - balanceUsd) * 100) / 100) },
					coinbase: coinbase && { sandbox: coinbase.sandbox },
				},
			}, noStore);
		}

		if (!(await requireCsrf(req, res, user.id))) return;
		const rl = await limits.coinbaseTopup(user.id);
		if (!rl.success) return rateLimited(res, rl);
		const body = await readJson(req);
		const buy = { kind: body?.kind, id: body?.id };
		if (body?.pay === 'coinbase') return json(res, 201, { topup: await createTopup({ userId: user.id, buy, req }) }, noStore);
		if (body?.pay !== 'credits') return error(res, 400, 'bad_request', 'pay must be credits or coinbase');
		const purchase = await quotePurchase(user.id, buy);
		const result = await buyWithCredits({ userId: user.id, purchase, key: randomUUID(), req });
		return json(res, 200, {
			purchase,
			active_until: result.activeUntil,
			balance_usd: (await getCreditAccount(user.id)).balanceUsd,
			...(result.apiKey ? { api_key: result.apiKey } : {}),
		}, noStore);
	} catch (err) {
		if (err.code === 'insufficient_credits') {
			return error(res, 402, err.code, `This costs $${Number(err.required_usd).toFixed(2)} and your balance is $${Number(err.available_usd).toFixed(2)}. Add credits, or pay another way.`, {
				required_usd: err.required_usd,
				available_usd: err.available_usd,
			});
		}
		// Messages marked `expose`, and every 4xx, are written for the buyer.
		if (err.expose || (err.status >= 400 && err.status < 500)) return error(res, err.status, err.code || 'bad_request', err.message);
		throw err;
	}
});
