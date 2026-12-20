// The Agent Tab a visitor brings to a chat request (docs/agent-tab.md).
//
// An embed proves it holds a tab with `x-agent-tab: <tab id>.<token>`. Chat
// routes read it once with readTabHeader and pass it to openAgentCharge
// (api/_lib/ai-billing.js), which decides whether the tab pays for the turn and
// writes what happened on `tab.outcome`. tabOutcomeHeader turns that outcome
// into the `x-agent-tab-status` response header the embed reads.

// Kept free of imports, so a chat route that never sees a tab does not load
// the tab service (viem, the escrow ABI) to read one header.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[0-9a-f]{64}$/;

/** Split an `x-agent-tab: <tab_id>.<token>` header. Returns { tabId, token } or null. */
export function parseAgentTabHeader(value) {
	const raw = Array.isArray(value) ? value[0] : value;
	if (typeof raw !== 'string') return null;
	const [tabId, token, extra] = raw.trim().split('.');
	if (extra !== undefined || !UUID_RE.test(tabId || '') || !TOKEN_RE.test(token || '')) return null;
	return { tabId, token };
}

/**
 * The tab named by the request's x-agent-tab header, or null when there is
 * none or it is malformed.
 * @param {{ headers?: Record<string, string|string[]|undefined> }} req
 * @returns {{ id: string, token: string, outcome: object|null }|null}
 */
export function readTabHeader(req) {
	const parsed = parseAgentTabHeader(req?.headers?.['x-agent-tab']);
	return parsed ? { id: parsed.tabId, token: parsed.token, outcome: null } : null;
}

/**
 * The visitor's tab when it can pay for this agent right now (configured,
 * token matches, active, not about to expire), else null. Loads the tab
 * service only when a request brought a tab. Lookup failures answer null.
 * @param {string} agentId
 * @param {{ id: string, token: string }|null} tab
 */
export async function activeTabFor(agentId, tab) {
	if (!tab || !agentId) return null;
	const { agentTabConfig, findActiveTab } = await import('./service.js');
	if (!agentTabConfig()) return null;
	return findActiveTab({ agentId, tabId: tab.id, token: tab.token }).catch(() => null);
}

/**
 * Set `x-agent-tab-status` from what openAgentCharge decided, before the reply
 * starts: `billing` (the tab pays for this reply), `exhausted` (too little left,
 * so the owner's rules answered), `inactive` (not an open tab for this agent),
 * `off` (Agent Tab is not configured), or `unused` (this reply costs nothing).
 * No header when the request brought no tab.
 */
export function tabOutcomeHeader(res, tab) {
	if (!tab || typeof res?.setHeader !== 'function' || res.headersSent) return;
	res.setHeader('x-agent-tab-status', tab.outcome?.status || 'unused');
	if (tab.outcome?.remaining_usd) res.setHeader('x-agent-tab-remaining', tab.outcome.remaining_usd);
}
