// Reads public facts about a Coinbase link or a Base payment. No key, no account.

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SESSION = new RegExp(`^(?:/platform/v2)?/payment-sessions/(paymentSession_${UUID})(?:/authorizations/x402)?/?$`, 'i');
const SESSIONS = 'https://api.cdp.coinbase.com/platform/v2/payment-sessions';
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

export class ToolError extends Error {}

export function usdc(atomic) {
	const s = BigInt(atomic).toString().padStart(7, '0');
	return `${s.slice(0, -6)}.${s.slice(-6).replace(/0{1,4}$/, '')}`;
}

/** Only Coinbase's own hosts. Anything else could be a lookalike. */
export function parseLink(input) {
	let url;
	try {
		url = new URL(String(input).trim());
	} catch {
		throw new ToolError('That is not a link. Pass the full Coinbase payment link.');
	}
	const ours = url.hostname === 'coinbase.com' || url.hostname.endsWith('.coinbase.com');
	if (url.protocol !== 'https:' || !ours || url.username || url.port) {
		throw new ToolError('The stage only shows payment links on coinbase.com.');
	}
	const session = SESSION.exec(url.pathname)?.[1] ?? null;
	// People scan the page, so an agent link is turned back into the page for the same session.
	return { session, url: session ? `https://payments.coinbase.com/payment-sessions/${session}` : url.href };
}

/**
 * Asks Coinbase about a checkout.
 * @returns {Promise<{ known: boolean, amount?: string }>} known: true means Coinbase itself named the amount
 */
export async function readCheckout(session, fetchFn = fetch) {
	let res;
	try {
		res = await fetchFn(`${SESSIONS}/${session}/authorizations/x402`, { method: 'POST', signal: AbortSignal.timeout(8000) });
	} catch {
		return { known: false };
	}
	if (res.status === 404) throw new ToolError('Coinbase says this checkout does not exist. Check the link.');
	if (res.status !== 402) return { known: false };
	try {
		const terms = JSON.parse(atob(res.headers.get('payment-required')));
		const option = terms.accepts.find((a) => String(a.asset).toLowerCase() === USDC && /^[1-9]\d*$/.test(String(a.amount)));
		return option ? { known: true, amount: usdc(option.amount) } : { known: false };
	} catch {
		return { known: false };
	}
}

/** Looks a payment up on Base and returns its USDC transfers, or null if it is not there yet. */
export async function readBaseTx(hash, fetchFn = fetch) {
	if (!/^0x[0-9a-f]{64}$/i.test(hash)) throw new ToolError('That is not a Base transaction hash.');
	let data;
	try {
		const res = await fetchFn('https://mainnet.base.org', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] }),
			signal: AbortSignal.timeout(8000),
		});
		data = await res.json();
	} catch {
		throw new ToolError('Base did not answer. Try again.');
	}
	if (data.error) throw new ToolError('Base did not answer. Try again.');
	if (!data.result) return null;
	if (data.result.status !== '0x1') throw new ToolError('That transaction failed on Base.');
	return data.result.logs
		.filter((l) => l.address.toLowerCase() === USDC && l.topics[0] === TRANSFER && l.topics.length === 3)
		.map((l) => ({ to: `0x${l.topics[2].slice(26)}`, amount: usdc(BigInt(l.data)) }));
}
