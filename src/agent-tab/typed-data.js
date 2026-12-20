// Pure helpers for the Agent Tab control in <agent-3d tab="on">
// (src/agent-tab/tab-control.js, docs/agent-tab.md). No DOM, no network, so
// tests/agent-tab-client.test.js can pin them.

const DOMAIN_FIELDS = [
	['name', 'string'],
	['version', 'string'],
	['chainId', 'uint256'],
	['verifyingContract', 'address'],
	['salt', 'bytes32'],
];

const stringify = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));

/**
 * The typed data from POST /api/tab/open in the form eth_signTypedData_v4
 * takes: `EIP712Domain` listed in `types` (wallets hash the domain from it, and
 * the server omits it because viem infers it), and every number a decimal
 * string. Returns the JSON string to pass as the second parameter.
 * @param {{ domain: object, types: object, primaryType: string, message: object }} td
 * @returns {string}
 */
export function walletTypedData(td) {
	if (!td || typeof td !== 'object' || !td.domain || !td.types || !td.primaryType || !td.message) {
		throw new TypeError('typed data needs domain, types, primaryType and message');
	}
	const domainType = DOMAIN_FIELDS.filter(([name]) => td.domain[name] !== undefined).map(([name, type]) => ({ name, type }));
	const types = { EIP712Domain: domainType, ...td.types };
	if (td.types.EIP712Domain) types.EIP712Domain = td.types.EIP712Domain;
	return stringify({ types, domain: td.domain, primaryType: td.primaryType, message: td.message });
}

/** The `x-agent-tab` header value an embed sends while a tab is open. */
export function tabHeaderValue(tab) {
	if (!tab?.tab_id || !tab?.token) return null;
	const id = String(tab.tab_id);
	const token = String(tab.token);
	if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f]{64}$/.test(token)) return null;
	return `${id}.${token}`;
}

/** Headers for a chat request: the caller's, plus x-agent-tab while a tab is open. */
export function withTabHeader(headers, tab) {
	const value = tabHeaderValue(tab);
	const out = new Headers(headers || {});
	if (value) out.set('x-agent-tab', value);
	else out.delete('x-agent-tab');
	return out;
}

/** 0x-prefixed hex chain id for wallet_switchEthereumChain. */
export const hexChainId = (id) => `0x${Number(id).toString(16)}`;

/** USDC amount for display, exact to the unit, never fewer than two decimals. */
export function formatUsd(value) {
	const n = Number(String(value ?? '').replace(/^\$/, ''));
	if (!Number.isFinite(n)) return '$0.00';
	return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;
}

/** Parse an amount the visitor typed into a tab ceiling within [min, max], or null. */
export function parseTabAmount(raw, { min = 0.5, max = 50 } = {}) {
	const n = Number(String(raw ?? '').replace(/^\$/, '').trim());
	if (!Number.isFinite(n) || n < min || n > max) return null;
	return Math.round(n * 100) / 100;
}
