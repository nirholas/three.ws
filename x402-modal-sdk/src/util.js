// Pure, browser-API-free helpers shared by the modal. Kept in their own module
// so they can be unit-tested in Node without a DOM, and so the core stays lean.

// USDC EIP-3009 typed-data sig works against Base USDC. The domain `version`
// must match the on-chain `EIP712_DOMAIN_SEPARATOR_VERSION` — Base USDC is "2".
export const EVM_NETWORKS = {
	'eip155:8453': { chainId: 8453, name: 'Base', explorer: 'https://basescan.org/tx/' },
	'eip155:84532': { chainId: 84532, name: 'Base Sepolia', explorer: 'https://sepolia.basescan.org/tx/' },
	'eip155:42161': { chainId: 42161, name: 'Arbitrum', explorer: 'https://arbiscan.io/tx/' },
	'eip155:10': { chainId: 10, name: 'Optimism', explorer: 'https://optimistic.etherscan.io/tx/' },
};

// Tokens the modal recognises, keyed by mint on Solana and by
// `<network>/<lowercase address>` on EVM (Circle's native USDC on each network
// above). The symbol and decimals here are what the buyer sees and what the caps
// count: `extra.name`/`extra.decimals` come from the endpoint asking to be paid,
// so they never override this table.
const USDC = { symbol: 'USDC', decimals: 6, stable: true };
const KNOWN_SOLANA_TOKENS = {
	EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: USDC,
	'4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU': USDC, // devnet
	Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: 'USDT', decimals: 6, stable: true },
	FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump: { symbol: 'THREE', decimals: 6, stable: false },
};
const KNOWN_EVM_TOKENS = {
	'eip155:8453/0x833589fcd6edb6e08f4c7c32d4f71b54bda02913': USDC, // Base
	'eip155:84532/0x036cbd53842c5426634e7929541ec2318f3dcf7e': USDC, // Base Sepolia
	'eip155:42161/0xaf88d065e77c8cc2239327c5edb3a432268e5831': USDC, // Arbitrum
	'eip155:10/0x0b2c639c533813f4aa9d7837caf62653d097ff85': USDC, // Optimism
};

// Normalize a single 402 `accept` entry. The x402 spec's canonical atomic-price
// field is `maxAmountRequired`; some merchants emit `amount`. We read `amount`
// everywhere downstream, so coerce here once. Without this a spec-compliant
// merchant yields `accept.amount === undefined` → "NaN USDC".
export function normalizeAccept(accept) {
	if (!accept || typeof accept !== 'object') return accept;
	const amount = accept.amount ?? accept.maxAmountRequired;
	return amount != null && accept.amount == null ? { ...accept, amount: String(amount) } : accept;
}

// Whether an accept's `amount` is a whole number written in plain digits. Anything
// else ("0b1", "1e3", "0x10") is read as different numbers by different parsers, so
// the price shown and the amount the wallet signs could disagree.
export function hasPlainAmount(accept) {
	const amount = accept?.amount;
	return typeof amount === 'string' ? /^\d+$/.test(amount) : Number.isSafeInteger(amount) && amount >= 0;
}

export function isSolanaNetwork(net) {
	return typeof net === 'string' && (net === 'solana' || net.startsWith('solana:'));
}
export function isEvmNetwork(net) {
	return typeof net === 'string' && net.startsWith('eip155:');
}
// The modal only signs EIP-3009 transferWithAuthorization for EVM. When the
// server publishes both an EIP-3009 entry and a Permit2 sibling (the
// gas-sponsoring path), pick the EIP-3009 one — the sibling carries
// `extra.assetTransferMethod === 'permit2'`.
export function isEip3009Accept(accept) {
	if (!isEvmNetwork(accept?.network)) return false;
	const method = accept?.extra?.assetTransferMethod;
	return !method || method === 'eip3009';
}
export function networkLabel(net) {
	if (isSolanaNetwork(net)) return 'Solana';
	const meta = EVM_NETWORKS[net];
	return meta?.name || net;
}
export function explorerUrl(net, tx) {
	if (!tx) return null;
	if (isSolanaNetwork(net)) return `https://solscan.io/tx/${tx}`;
	const meta = EVM_NETWORKS[net];
	return meta ? `${meta.explorer}${tx}` : null;
}

export function formatAmount(rawAtomics, decimals = 6) {
	const n = Number(rawAtomics) / 10 ** decimals;
	if (n < 0.01) return n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
	if (n < 1) return n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
	return n.toFixed(2);
}

// The built-in entry for an accept's asset, or null when the modal does not know
// it. EVM addresses are matched in any letter case, and only on their own chain.
function knownToken(accept) {
	const { asset, network } = accept || {};
	if (typeof asset !== 'string') return null;
	const solana = isSolanaNetwork(network);
	const table = solana ? KNOWN_SOLANA_TOKENS : KNOWN_EVM_TOKENS;
	const key = solana ? asset : `${network}/${asset.toLowerCase()}`;
	return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;
}

function shortAddress(asset) {
	const s = String(asset ?? 'unknown token');
	return s.length > 14 ? `${s.slice(0, 4)}…${s.slice(-4)}` : s;
}

// An amount whose decimals are not known, in the token's smallest units.
function formatUnits(rawAtomics) {
	try {
		return `${BigInt(rawAtomics).toLocaleString('en-US')} units`;
	} catch {
		return 'NaN units';
	}
}

// Resolve what to show for an `accept`, as `amount` and `symbol` text. A token
// outside the table is shown by its address and raw amount, because the
// merchant's own name and decimals for it cannot be checked. Never throws.
export function tokenInfo(accept) {
	const known = knownToken(accept);
	return {
		known: Boolean(known),
		symbol: known?.symbol || shortAddress(accept?.asset),
		amount: known ? formatAmount(accept.amount, known.decimals) : formatUnits(accept?.amount),
	};
}

export function offerText(accept) {
	const info = tokenInfo(accept);
	return `${info.amount} ${info.symbol}`;
}

// Whether the offers cost different things, so one price cannot speak for all.
export function offersDiffer(offers) {
	if (offers.length < 2) return false;
	const infos = offers.map(tokenInfo);
	return infos.some((i) => !i.known || i.amount !== infos[0].amount || i.symbol !== infos[0].symbol);
}

export function b64encode(obj) {
	const json = JSON.stringify(obj);
	if (typeof Buffer !== 'undefined') return Buffer.from(json, 'utf8').toString('base64');
	return btoa(unescape(encodeURIComponent(json)));
}
export function b64decode(str) {
	if (!str) return null;
	try {
		const bin = typeof Buffer !== 'undefined' ? Buffer.from(str, 'base64').toString('utf8') : decodeURIComponent(escape(atob(str)));
		return JSON.parse(bin);
	} catch (_) {
		return null;
	}
}

// Base58 (Bitcoin alphabet) — Solana's encoding for addresses and signatures.
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function base58encode(bytes) {
	if (!bytes || bytes.length === 0) return '';
	let leadingZeros = 0;
	while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) leadingZeros++;
	let n = 0n;
	for (let i = 0; i < bytes.length; i++) n = (n << 8n) | BigInt(bytes[i]);
	let out = '';
	while (n > 0n) {
		out = BASE58_ALPHABET[Number(n % 58n)] + out;
		n /= 58n;
	}
	for (let i = 0; i < leadingZeros; i++) out = BASE58_ALPHABET[0] + out;
	return out;
}

// Micro-USD value of a payment for cap accounting, or null when it is not a known
// stablecoin (the browser modal fetches no prices).
export function toMicroUsd(amount, accept) {
	const known = knownToken(accept);
	if (!known?.stable) return null;
	const atomic = BigInt(amount);
	if (known.decimals >= 6) return atomic / 10n ** BigInt(known.decimals - 6);
	return atomic * 10n ** BigInt(6 - known.decimals);
}

export function spendBuckets(timestamp = Date.now()) {
	const hour = Math.floor(timestamp / 3_600_000);
	const day = Math.floor(timestamp / 86_400_000);
	return { hour, day };
}

// Build the CAIP-122 SIWX message string. The server rebuilds the same string
// from payload fields when verifying — any line-by-line drift makes the
// recovered signer mismatch payload.address and the signature is rejected.
export function buildSiwxMessage(info, chain, address) {
	const isEvm = chain.type === 'eip191';
	const accountHeader = isEvm
		? `${info.domain} wants you to sign in with your Ethereum account:`
		: `${info.domain} wants you to sign in with your Solana account:`;
	const [, chainTail = ''] = String(chain.chainId).split(':');
	const chainRef = isEvm ? String(parseInt(chainTail, 10)) : chainTail;

	const lines = [accountHeader, address, ''];
	if (info.statement) {
		lines.push(info.statement, '');
	} else if (isEvm) {
		// siwe's prepareMessage() reserves the statement block even when absent,
		// emitting an extra blank line. SIWS does not.
		lines.push('');
	}
	lines.push(`URI: ${info.uri}`);
	lines.push(`Version: ${info.version || '1'}`);
	lines.push(`Chain ID: ${chainRef}`);
	lines.push(`Nonce: ${info.nonce}`);
	lines.push(`Issued At: ${info.issuedAt}`);
	if (info.expirationTime) lines.push(`Expiration Time: ${info.expirationTime}`);
	if (info.notBefore) lines.push(`Not Before: ${info.notBefore}`);
	if (info.requestId !== undefined && info.requestId !== null) lines.push(`Request ID: ${info.requestId}`);
	if (Array.isArray(info.resources) && info.resources.length) {
		lines.push('Resources:');
		for (const r of info.resources) lines.push(`- ${r}`);
	}
	return lines.join('\n');
}
