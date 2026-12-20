// POST /api/tab/activate  { tab_id, signature } -> { tab }
//
// Checks the visitor's signature over the terms from /api/tab/open off-chain,
// then moves the ceiling into Base's AuthCaptureEscrow (the operator pays the
// gas; the visitor never sends a transaction). Safe to retry: a tab the escrow
// already holds answers with the active tab.

import { json, method, wrap, readJson, rateLimited, error } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { activateTab, agentTabConfig } from '../_lib/agent-tab/service.js';
import { tabCors, tabError } from '../_lib/agent-tab/route-helpers.js';

export const maxDuration = 60;

export default wrap(async (req, res) => {
	if (tabCors(req, res, 'POST,OPTIONS')) return;
	if (!method(req, res, ['POST'])) return;
	if (!agentTabConfig()) return error(res, 503, 'agent_tab_not_configured', 'Paying with a tab is not available right now.');

	const rl = await limits.agentTab(`ip:${clientIp(req)}`);
	if (!rl.success) return rateLimited(res, rl);
	const body = (await readJson(req)) || {};
	try {
		const tab = await activateTab({ tabId: body.tab_id, signature: body.signature });
		return json(res, 200, { tab }, { 'cache-control': 'no-store' });
	} catch (err) {
		return tabError(res, err);
	}
});
