// Reads a wallet's recent USDC payments straight from Solana. Read-only: it needs only the
// public address.

import { HttpError } from '../../coinbase-checkout-agent/src/app.js';

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const LIMIT = 12;
const CACHE_MS = 30_000;
const AT_ONCE = 2;
const RETRIES = 4;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** USDC has six decimals. Returns a plain decimal string, never a float. */
export function formatUsdc(atomic) {
	const abs = atomic < 0n ? -atomic : atomic;
	const part = String(abs % 1_000_000n).padStart(6, '0').replace(/0+$/, '').padEnd(2, '0');
	return `${abs / 1_000_000n}.${part}`;
}

/** How one transaction changed this wallet's USDC, or null if it did not. */
export function toPayment(tx, signature, wallet) {
	if (!tx?.meta || tx.meta.err || !tx.blockTime) return null;
	const change = new Map();
	const add = (balances, sign) => {
		for (const b of balances || []) {
			if (b.mint !== USDC || !b.owner) continue;
			change.set(b.owner, (change.get(b.owner) ?? 0n) + sign * BigInt(b.uiTokenAmount.amount));
		}
	};
	add(tx.meta.preTokenBalances, -1n);
	add(tx.meta.postTokenBalances, 1n);
	const mine = change.get(wallet) ?? 0n;
	if (mine === 0n) return null;
	let other = null;
	let most = 0n;
	for (const [owner, delta] of change) {
		const size = mine > 0n ? -delta : delta;
		if (owner !== wallet && size > most) [other, most] = [owner, size];
	}
	return {
		id: signature,
		direction: mine > 0n ? 'in' : 'out',
		amount: formatUsdc(mine),
		currency: 'USDC',
		time: tx.blockTime * 1000,
		counterparty: other,
		link: `https://solscan.io/tx/${signature}`,
	};
}

export function createActivity({ wallet, rpcUrl, fetchFn = fetch, now = Date.now, wait = sleep }) {
	let cached = null;
	// A finished transaction never changes, so each one is only ever fetched once.
	const known = new Map();

	async function post(body) {
		for (let attempt = 0; ; attempt++) {
			const res = await fetchFn(rpcUrl, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body,
				signal: AbortSignal.timeout(10_000),
			});
			if (res.ok) return res.json();
			if (res.status !== 429 || attempt === RETRIES) throw new Error(`HTTP ${res.status}`);
			await wait(500 * 2 ** attempt);
		}
	}

	async function rpc(method, params) {
		let data;
		try {
			data = await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }));
		} catch (err) {
			const why = err.message === 'HTTP 429' ? 'it is busy; set SOLANA_RPC_URL to your own endpoint' : err.message;
			throw new HttpError(502, 'solana_unreachable', `Could not read Solana: ${why}.`);
		}
		if (data.error) throw new HttpError(502, 'solana_error', `Solana answered: ${data.error.message}`);
		return data.result;
	}

	async function load() {
		const { value: accounts } = await rpc('getTokenAccountsByOwner', [wallet, { mint: USDC }, { encoding: 'jsonParsed' }]);
		const balance = accounts.reduce((sum, a) => sum + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n);
		const seen = new Map();
		for (const { pubkey } of accounts) {
			for (const s of await rpc('getSignaturesForAddress', [pubkey, { limit: LIMIT }])) if (!s.err) seen.set(s.signature, s);
		}
		const newest = [...seen.values()].sort((a, b) => b.slot - a.slot).slice(0, LIMIT);
		const missing = newest.filter(({ signature }) => !known.has(signature));
		const worker = async () => {
			for (let next = missing.shift(); next; next = missing.shift()) {
				const tx = await rpc('getTransaction', [
					next.signature,
					{ encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 },
				]);
				// null means this server has not caught up yet, so ask again next time.
				if (tx) known.set(next.signature, toPayment(tx, next.signature, wallet));
			}
		};
		await Promise.all(Array.from({ length: AT_ONCE }, worker));
		const payments = newest.map(({ signature }) => known.get(signature));
		for (const signature of known.keys()) if (!seen.has(signature)) known.delete(signature);
		return { wallet, balance: formatUsdc(balance), payments: payments.filter(Boolean) };
	}

	return async function activity() {
		if (!wallet) {
			throw new HttpError(503, 'no_wallet', 'No wallet yet. Set WALLET_ADDRESS to your Solana address, then restart.');
		}
		if (!cached || now() - cached.at > CACHE_MS) {
			const entry = { at: now(), result: load() };
			cached = entry;
			entry.result.catch(() => {
				if (cached === entry) cached = null;
			});
		}
		return cached.result;
	};
}
