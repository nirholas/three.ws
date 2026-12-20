// Shared pieces of the /api/tab/* routes (api/tab/*.js, docs/agent-tab.md).

import { cors, error, respondError } from '../http.js';
import { getSessionUser } from '../auth.js';
import { usd } from './meter.js';
import { parseAgentTabHeader } from './service.js';

/**
 * Tabs are used from <agent-3d> embeds on sites we have never heard of. The tab
 * token is the credential, never a cookie, so any origin may call these routes
 * without credentials; our own pages still send the session cookie same-origin.
 */
export function tabCors(req, res, methods) {
	return cors(req, res, { origins: '*', methods });
}

/** The tab token a caller presents: x-agent-tab header, bearer token, or body.token. */
export function presentedToken(req, tabId, body = null) {
	const header = parseAgentTabHeader(req.headers['x-agent-tab']);
	if (header && header.tabId === tabId) return header.token;
	const auth = String(req.headers.authorization || '');
	if (/^bearer\s+[0-9a-f]{64}$/i.test(auth)) return auth.slice(7).trim().toLowerCase();
	if (body && typeof body.token === 'string') return body.token.trim().toLowerCase();
	return null;
}

export async function sessionUserId(req, res) {
	try {
		return (await getSessionUser(req, res))?.id || null;
	} catch {
		return null;
	}
}

/** Errors written for the person holding the tab. */
export function tabError(res, err) {
	if (err?.code === 'tab_exhausted') {
		return error(res, 402, 'tab_exhausted', `This tab has ${usd(err.remaining)} left and this needs ${usd(err.requested)}. Close it and open a new one.`, {
			remaining_units: String(err.remaining),
			remaining_usd: usd(err.remaining),
		});
	}
	if (err?.expose) {
		const extra = {};
		for (const k of ['min_usd', 'max_usd']) if (err[k] !== undefined) extra[k] = err[k];
		return error(res, err.status, err.code, err.message, extra);
	}
	return respondError(res, err?.status || 500, err?.code || 'agent_tab_failed', err);
}
