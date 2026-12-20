// GET  /api/tab/:id         -> { tab, remaining_usd, pending_usd, charges, captures, returned_usd }
// POST /api/tab/:id/settle  -> { tab, settled, captures, reason }
// POST /api/tab/:id/close   -> { tab, void_tx, captures }
//
// All three need the tab token from /api/tab/open (`x-agent-tab: <id>.<token>`,
// `authorization: Bearer <token>`, or `token` in the close body), or the
// session of the signed-in visitor who opened it. Close captures what was used
// and voids the rest of the ceiling back to the visitor's wallet. Settle pays
// out every pending use now, whatever the sweep threshold, so a visitor (or the
// /agent-tab demo) sees a payout land without waiting for the cron.
// The three paths are mapped onto this file by vercel.json routes.

import { json, method, wrap, readJson, rateLimited, error } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { agentTabConfig, canUseTab, closeTab, getTab, settleTab, tabLedger } from '../_lib/agent-tab/service.js';
import { presentedToken, sessionUserId, tabCors, tabError } from '../_lib/agent-tab/route-helpers.js';
import { isUuid } from '../_lib/validate.js';

export const maxDuration = 120;

async function mayUseTab(req, res, tabId, body) {
	const token = presentedToken(req, tabId, body);
	if (token && (await canUseTab(tabId, { token }))) return true;
	return canUseTab(tabId, { userId: await sessionUserId(req, res) });
}

export default wrap(async (req, res) => {
	if (tabCors(req, res, 'GET,POST,OPTIONS')) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	if (!agentTabConfig()) return error(res, 503, 'agent_tab_not_configured', 'Paying with a tab is not available right now.');

	const url = new URL(req.url, 'http://x');
	const id = String(req.query?.id || url.searchParams.get('id') || '');
	const action = String(req.query?.action || url.searchParams.get('action') || '');
	if (!isUuid(id)) return error(res, 404, 'not_found', 'Tab not found.');

	const writing = req.method === 'POST';
	if (writing && action !== 'close' && action !== 'settle') {
		return error(res, 404, 'not_found', 'POST /api/tab/:id/settle pays out what is pending; POST /api/tab/:id/close closes a tab.');
	}
	const rl = writing ? await limits.agentTab(`ip:${clientIp(req)}`) : await limits.authedReadIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	try {
		const body = writing ? (await readJson(req).catch(() => null)) || {} : null;
		const tab = await getTab(id);
		if (!tab) return error(res, 404, 'not_found', 'Tab not found.');
		if (!(await mayUseTab(req, res, id, body))) {
			return error(res, 401, 'tab_token_required', 'Send the tab token from /api/tab/open as x-agent-tab: <tab id>.<token>.');
		}
		const noStore = { 'cache-control': 'private, no-store' };
		if (!writing) {
			const ledger = await tabLedger(id);
			return json(res, 200, { tab, remaining_usd: tab.remaining_usd, pending_usd: tab.pending_usd, ...ledger }, noStore);
		}
		if (action === 'settle') {
			const settled = await settleTab({ tabId: id, closing: true });
			if (settled.failed > 0 && !settled.settled) {
				return error(res, 502, 'settle_failed', 'The payout did not go through yet. The uses stay pending; try again in a minute.');
			}
			return json(res, 200, { tab: settled.tab, settled: settled.settled, captures: settled.captures, reason: settled.reason ?? null }, noStore);
		}
		const closed = await closeTab({ tabId: id });
		return json(res, 200, closed, noStore);
	} catch (err) {
		return tabError(res, err);
	}
});
