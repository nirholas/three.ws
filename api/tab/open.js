// GET  /api/tab/open?agent_id=<id>
//   -> 200 { chain_id, chain_name, usdc, explorer, min_usd, max_usd, max_uses, markup_bps, hours }
// POST /api/tab/open  { agent_id, payer, max_usd }
//   -> 201 { tab, typed_data, payment_info, token }
//
// GET is what an embed reads before it offers a tab: the chain, the allowed
// ceiling and the owner's markup (503 agent_tab_not_configured while off).
//
// Opens an Agent Tab (docs/agent-tab.md): stores the escrow terms and returns
// the EIP-712 typed data the visitor signs with eth_signTypedData_v4. Nothing
// moves until they sign and POST /api/tab/activate. `token` proves the caller
// holds this tab (send it as `x-agent-tab: <tab id>.<token>`); it is shown only
// here and stored only as a hash. Visitors may be signed out.

import { json, method, wrap, readJson, rateLimited, error } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { agentTabConfig, agentTabTerms, openTab } from '../_lib/agent-tab/service.js';
import { sessionUserId, tabCors, tabError } from '../_lib/agent-tab/route-helpers.js';

export default wrap(async (req, res) => {
	if (tabCors(req, res, 'GET,POST,OPTIONS')) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!agentTabConfig()) return error(res, 503, 'agent_tab_not_configured', 'Paying with a tab is not available right now.');
	if (req.method === 'GET') {
		const rl = await limits.authedReadIp(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);
		const agentId = String(req.query?.agent_id || new URL(req.url, 'http://x').searchParams.get('agent_id') || '');
		try {
			return json(res, 200, await agentTabTerms(agentId), { 'cache-control': 'public, max-age=60' });
		} catch (err) {
			return tabError(res, err);
		}
	}

	const ipLimit = await limits.agentTab(`ip:${clientIp(req)}`);
	if (!ipLimit.success) return rateLimited(res, ipLimit);
	const body = (await readJson(req)) || {};
	const payer = typeof body.payer === 'string' ? body.payer.trim() : '';
	if (/^0x[0-9a-fA-F]{40}$/.test(payer)) {
		const payerLimit = await limits.agentTab(`payer:${payer.toLowerCase()}`);
		if (!payerLimit.success) return rateLimited(res, payerLimit);
	}
	const dollars = Number(body.max_usd);
	if (!Number.isFinite(dollars) || dollars <= 0) return error(res, 400, 'bad_amount', 'max_usd must be a positive number of dollars, for example 2.');

	try {
		const opened = await openTab({
			agentId: body.agent_id,
			payer,
			maxUnits: BigInt(Math.round(dollars * 1_000_000)),
			visitorUserId: await sessionUserId(req, res),
		});
		return json(
			res,
			201,
			{ tab: opened.tab, typed_data: opened.typedData, payment_info: opened.paymentInfo, token: opened.token },
			{ 'cache-control': 'no-store' },
		);
	} catch (err) {
		return tabError(res, err);
	}
});
