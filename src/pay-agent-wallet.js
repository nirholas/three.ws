// Agent wallet generation for the /pay gateway (public/pay/index.html).
//
// POST /api/agents/:id/solana creates a platform-held Solana wallet for the
// agent. Accounts opened on or after the custody cutoff (2 December 2026, see
// api/_lib/custody-policy.js) are refused with 451 product_closed for the
// platform_custody product. The page used to throw the bare `error` code, so a
// new account read "Failed to generate wallet: product_closed". This module
// sorts the answer into the three outcomes the page renders: a wallet, the
// shared closed-product notice, or a sentence a person can act on.

import { isProductClosed } from './shared/closed-product.js';

/**
 * @param {(url: string, init?: object) => Promise<Response>} apiFetch
 * @param {string} agentId
 * @returns {Promise<{ ok: true } | { ok: false, closed: object } | { ok: false, message: string }>}
 */
export async function requestAgentWallet(apiFetch, agentId) {
	let res;
	try {
		res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/solana`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: '{}',
			allowAnonymous: true,
		});
	} catch {
		return { ok: false, message: 'Could not reach three.ws. Check your connection and try again.' };
	}
	if (res.ok) return { ok: true };

	let body = null;
	try {
		body = await res.json();
	} catch {
		body = null;
	}
	if (isProductClosed(body)) return { ok: false, closed: body };
	if (res.status === 401) return { ok: false, message: 'Sign in to set up a wallet for this agent.' };
	const detail = body && (body.error_description || body.message);
	if (detail) return { ok: false, message: String(detail) };
	return { ok: false, message: `The server could not create the wallet (HTTP ${res.status}). Try again in a moment.` };
}
