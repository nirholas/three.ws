// GET  /api/tab/:id        -> { tab, remaining_usd, pending_usd }
// POST /api/tab/:id/close  -> { tab, void_tx, captures }
//
// Both need the tab token from /api/tab/open (`x-agent-tab: <id>.<token>`,
// `authorization: Bearer <token>`, or `token` in the close body), or the
// session of the signed-in visitor who opened it. Close captures what was used
// and voids the rest of the ceiling back to the visitor's wallet.
// The two paths are mapped onto this file by vercel.json routes.

import { json, method, wrap, readJson, rateLimited, error } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { agentTabConfig, canUseTab, closeTab, getTab } from '../_lib/agent-tab/service.js';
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

	const closing = req.method === 'POST';
	if (closing && action !== 'close') return error(res, 404, 'not_found', 'POST /api/tab/:id/close closes a tab.');
	const rl = closing ? await limits.agentTab(`ip:${clientIp(req)}`) : await limits.authedReadIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	try {
		const body = closing ? (await readJson(req).catch(() => null)) || {} : null;
		const tab = await getTab(id);
		if (!tab) return error(res, 404, 'not_found', 'Tab not found.');
		if (!(await mayUseTab(req, res, id, body))) {
			return error(res, 401, 'tab_token_required', 'Send the tab token from /api/tab/open as x-agent-tab: <tab id>.<token>.');
		}
		const noStore = { 'cache-control': 'private, no-store' };
		if (!closing) {
			return json(res, 200, { tab, remaining_usd: tab.remaining_usd, pending_usd: tab.pending_usd }, noStore);
		}
		const closed = await closeTab({ tabId: id });
		return json(res, 200, closed, noStore);
	} catch (err) {
		return tabError(res, err);
	}
});
