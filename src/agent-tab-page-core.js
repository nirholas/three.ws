// Pure helpers behind the /agent-tab demo page (src/agent-tab-page.js): wallet
// requests, money formatting, the four steps and the errors a visitor reads.
// No DOM and no network here, so tests/agent-tab-page.test.js pins them.

export { parseSse } from './instant-agent.js';
// The embed's control and this page sign the same typed data the same way.
export { walletTypedData } from './agent-tab/typed-data.js';

const UNITS = 1_000_000n;

/** Dollars from USDC base units (6 decimals), like the API's usd(): $1.50, $0.0036. */
export function usdFromUnits(units) {
	let v;
	try {
		v = BigInt(units ?? 0);
	} catch {
		v = 0n;
	}
	const sign = v < 0n ? '-' : '';
	if (v < 0n) v = -v;
	const whole = v / UNITS;
	const frac = (v % UNITS).toString().padStart(6, '0').replace(/0{1,4}$/, '');
	return `${sign}$${whole}.${frac.length < 2 ? frac.padEnd(2, '0') : frac}`;
}

/** Units from an API dollar string such as "$0.50" or "2". */
export function unitsFromUsd(text) {
	const m = /^\$?(\d+)(?:\.(\d{1,6}))?$/.exec(String(text ?? '').trim());
	if (!m) return 0n;
	return BigInt(m[1]) * UNITS + BigInt((m[2] || '').padEnd(6, '0'));
}

/** The ceilings a visitor can pick: the usual three, kept inside the server's range. */
export function amountChoices(config) {
	const min = unitsFromUsd(config?.min_usd);
	const max = unitsFromUsd(config?.max_usd);
	const picks = [500_000n, 1_000_000n, 2_000_000n].filter((u) => u >= min && u <= max);
	if (picks.length === 0 && max > 0n) picks.push(max);
	return picks;
}

/** An address as 0x1234…abcd for display; anything else unchanged. */
export function shortAddress(a) {
	const s = String(a || '');
	return /^0x[0-9a-fA-F]{40}$/.test(s) ? `${s.slice(0, 6)}…${s.slice(-4)}` : s;
}

/** eth_call payload for USDC.balanceOf(account). */
export function balanceOfCall(usdc, account) {
	const addr = String(account || '').toLowerCase().replace(/^0x/, '');
	return { to: usdc, data: `0x70a08231${addr.padStart(64, '0')}` };
}

export function unitsFromHex(hex) {
	try {
		return BigInt(hex && hex !== '0x' ? hex : 0);
	} catch {
		return 0n;
	}
}

/** wallet_addEthereumChain parameters for the chain the server runs on. */
export function chainParams(config) {
	const id = Number(config?.chain_id);
	const testnet = id === 84532;
	return {
		chainId: `0x${id.toString(16)}`,
		chainName: config?.chain_name || (testnet ? 'Base Sepolia' : 'Base'),
		nativeCurrency: { name: testnet ? 'Sepolia Ether' : 'Ether', symbol: 'ETH', decimals: 18 },
		rpcUrls: [testnet ? 'https://sepolia.base.org' : 'https://mainnet.base.org'],
		blockExplorerUrls: [config?.explorer || (testnet ? 'https://sepolia.basescan.org' : 'https://basescan.org')],
	};
}

const CLOSED = new Set(['closed', 'expired', 'failed']);

/**
 * Which of Connect, Sign once, Chat and Close are done, which one is current.
 * @param {{ account?: string|null, chainOk?: boolean, tab?: object|null, uses?: number }} s
 */
export function stepStates({ account = null, chainOk = false, tab = null, uses = 0 } = {}) {
	const connected = Boolean(account && chainOk);
	const active = tab && (tab.status === 'active' || tab.status === 'closing');
	const closed = tab && CLOSED.has(tab.status);
	const signed = Boolean(active || closed);
	const chatted = uses > 0;
	const out = { connect: 'upcoming', sign: 'upcoming', chat: 'upcoming', close: 'upcoming' };
	out.connect = connected || signed ? 'done' : 'current';
	if (signed) out.sign = 'done';
	else if (out.connect === 'done') out.sign = 'current';
	if (closed) {
		out.chat = chatted ? 'done' : 'upcoming';
		out.close = 'done';
	} else if (active) {
		out.chat = chatted ? 'done' : 'current';
		out.close = chatted ? 'current' : 'upcoming';
	}
	return out;
}

/** Held, spent (paid out plus pending) and left, in units, and the share spent. */
export function tabNumbers(tab) {
	const held = BigInt(tab?.held_units ?? 0);
	const captured = BigInt(tab?.captured_units ?? 0);
	const pending = BigInt(tab?.pending_units ?? 0);
	const spent = captured + pending;
	const left = tab?.remaining_units !== undefined ? BigInt(tab.remaining_units) : held - spent;
	const closed = CLOSED.has(tab?.status);
	return {
		held,
		spent,
		pending,
		left: closed ? 0n : left,
		pct: held > 0n ? Number((spent * 10_000n) / held) / 100 : 0,
	};
}

/** What the chat reply's `tab` outcome means for the visitor, in one line. */
export function outcomeLine(outcome) {
	if (!outcome) return '';
	switch (outcome.status) {
		case 'charged':
			return `Paid ${usdFromUnits(BigInt(Math.round(Number(outcome.charged_usd || 0) * 1e6)))} from your tab${outcome.remaining_usd ? `, ${outcome.remaining_usd} left` : ''}`;
		case 'billing':
			return 'Paid from your tab';
		case 'exhausted':
			return 'Your tab could not cover this reply, so it was not charged. Close the tab and open a new one.';
		case 'inactive':
			return 'Your tab could not pay for this reply (it is closed or has used all its replies), so it was not charged.';
		case 'off':
			return 'Agent Tab is off on this server, so this reply was not charged.';
		case 'charge_failed':
			return 'This reply could not be recorded on your tab, so it was free.';
		default:
			return 'This reply cost nothing.';
	}
}

/** A sentence for any failure: API errors carry their own, wallets have codes. */
export function errorText(err) {
	const code = err?.code;
	if (code === 4001 || code === 'ACTION_REJECTED') return 'You declined the request in your wallet. Nothing was signed or sent.';
	if (code === -32002) return 'Your wallet already has a request open. Finish it in the wallet window, then try again.';
	if (err?.status === 429) return 'Too many requests from here right now. Wait a minute and try again.';
	if (err?.name === 'TypeError' && /fetch/i.test(err?.message || '')) return 'Could not reach three.ws. Check your connection and try again.';
	return String(err?.message || 'Something went wrong. Try again.');
}
