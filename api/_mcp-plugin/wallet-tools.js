// Public wallet, token and payment lookups. Everything here reads a public
// ledger. Nothing connects to a wallet, holds a key, or builds a transaction.

import { getBalances, solanaBalancesViaIndex } from '../_lib/balances.js';
import { buildOverview } from '../_lib/portfolio-overview.js';
import { fetchDexPairsByMint } from '../_lib/dexscreener-pairs.js';
import { composeTokenSnapshot } from '../_lib/crypto-token-snapshot.js';
import { composeTokenSecurity } from '../_lib/crypto-token-security.js';
import { composeTokenHolders } from '../_lib/crypto-token-holders.js';
import { ensLookupName, ensResolveAddress } from '../_lib/evm/ens.js';
import { solanaConnection } from '../_lib/solana/connection.js';
import { fetchUpstreamJson } from '../_lib/upstream-fetch.js';
import { isSnsNameNotFound, resolveSnsOwner, reverseLookupAddress } from '../../src/solana/sns.js';
import {
	B,
	ENS_NAME,
	EVM_ADDRESS,
	N,
	PluginToolError,
	SOLANA_ADDRESS,
	SOL_NAME,
	T,
	clean,
	either,
	input,
	list,
	num,
	obj,
	pct,
	shortAddress,
	source,
	str,
	suitable,
	usd,
	within,
} from './kit.js';

const CHAIN_LABEL = { solana: 'Solana', ethereum: 'Ethereum' };

// The name service's own resolver and index. They answer when every Solana
// network provider is rate-limiting us.
const SNS_RESOLVER = 'https://sdk-proxy.sns.id/resolve/';
const SNS_MAIN_NAMES = 'https://sns-api.bonfida.com/v2/user/fav-domains/';
const PATIENCE_MS = 3_000;

const readJson = (url, name) => fetchUpstreamJson(url, { headers: { accept: 'application/json' } }, { name, timeoutMs: 5_000, attempts: 2 });

/**
 * The address a .sol name points to, or null when nobody holds the name. A
 * lookup that fails everywhere throws, so an outage is never reported as "not
 * registered".
 */
function solNameOwner(name) {
	const onChain = async () => {
		for (let attempt = 0; ; attempt++) {
			try {
				return (await resolveSnsOwner(solanaConnection({ network: 'mainnet' }), name)).toBase58();
			} catch (err) {
				if (isSnsNameNotFound(err)) return null;
				if (attempt) throw err;
			}
		}
	};
	const resolver = async () => {
		const bare = name.replace(/\.sol$/, '');
		const r = await readJson(SNS_RESOLVER + encodeURIComponent(bare), 'sns-resolver');
		if (r?.s === 'ok' && SOLANA_ADDRESS.test(r.result)) return r.result;
		// It does not know every name under a name, so only a plain one is settled.
		if (r?.result === 'Domain not found' && !bare.includes('.')) return null;
		throw new Error('the name resolver gave no answer');
	};
	return either(onChain, resolver, PATIENCE_MS);
}

/**
 * The main .sol name of an address, or null when none is set. The on-chain
 * helper also answers null when it fails, so null is checked with the index,
 * and this throws when the index does not answer either.
 */
async function solMainName(address) {
	const onChain = await within(3_500, reverseLookupAddress(address), 'late').catch(() => null);
	if (onChain) return onChain;
	const r = await readJson(SNS_MAIN_NAMES + address, 'sns-main-name');
	if (!r || typeof r !== 'object') throw new Error('the name index gave no answer');
	const name = r[address];
	return typeof name === 'string' && name ? `${name.replace(/\.sol$/, '')}.sol` : null;
}

/** A Solana wallet's balances. An older saved copy is used only as a last resort. */
async function solanaHoldings(address) {
	let saved = null;
	const live = async () => {
		const value = await getBalances({ chain: 'solana', address, deadlineMs: 12_000 });
		if (!value.stale) return value;
		saved = value;
		throw new Error('only a saved copy is available');
	};
	try {
		return await withSoundPrices(await either(live, () => solanaBalancesViaIndex(address), 4_000));
	} catch (err) {
		if (saved) return withSoundPrices(saved);
		throw err;
	}
}

// Nearly every pool is quoted in these two, so a market list that counts only
// pools selling them understates their depth.
const ALWAYS_DEEP = new Set(['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB']);
const SMALL_MARKET_USD = 250_000;

/**
 * Remove the price of a holding that is "worth" more than the whole of a small
 * market. One last trade can put a huge number on tokens nobody could sell, and
 * the wallet's total would then be wrong. Also names tokens that have no label.
 */
export async function withSoundPrices(balances) {
	const tokens = balances.tokens || [];
	const unsure = tokens
		.filter((t) => t.mint && t.usd >= 50 && !ALWAYS_DEEP.has(t.mint) && (!t.symbol || !(t.liquidity >= SMALL_MARKET_USD)))
		.sort((a, b) => b.usd - a.usd)
		.slice(0, 30);
	if (!unsure.length) return balances;
	const pairs = await fetchDexPairsByMint(unsure.map((t) => t.mint), { timeoutMs: 3_000 }).catch(() => new Map());
	const checked = new Set(unsure);
	return {
		...balances,
		tokens: tokens.map((t) => {
			if (!checked.has(t)) return t;
			const pair = pairs.get(t.mint);
			const market = Math.max(Number(t.liquidity) || 0, Number(pair?.liquidity?.usd) || 0);
			const sound = !market || market >= SMALL_MARKET_USD || t.usd <= market;
			return {
				...t,
				symbol: t.symbol || pair?.baseToken?.symbol || shortAddress(t.mint),
				name: t.name || pair?.baseToken?.name || null,
				...(sound ? {} : { price: 0, usd: 0, change24h: null }),
			};
		}),
	};
}

/** What the user typed, as one address on one chain. */
export async function resolveWallet(raw) {
	const q = String(raw).trim();
	if (EVM_ADDRESS.test(q)) return { address: q, chain: 'ethereum', name: null };
	if (SOL_NAME.test(q)) {
		const address = await source('Solana name lookup', () => solNameOwner(q.toLowerCase()), 12_000);
		if (!address) throw new PluginToolError(`${q} is not registered to a Solana address.`);
		return { address, chain: 'solana', name: q.toLowerCase() };
	}
	if (ENS_NAME.test(q)) {
		const address = await source('Ethereum name lookup', () => ensResolveAddress(q.toLowerCase(), { timeoutMs: 8_000 }), 9_000);
		if (!address) throw new PluginToolError(`${q} is not registered to an Ethereum address.`);
		return { address, chain: 'ethereum', name: q.toLowerCase() };
	}
	if (SOLANA_ADDRESS.test(q)) return { address: q, chain: 'solana', name: null };
	throw new PluginToolError('That is not a Solana or Ethereum address, or a .sol or .eth name. Check for a missing character.');
}

const primaryName = (address, chain, ms = 4_000) => source('Name lookup', () => (chain === 'solana' ? solMainName(address) : ensLookupName(address, { timeoutMs: 3_000 })), ms);

// How brightly the guide's ring glows. It reflects only how much priced value is
// visible, and is decoration: it is never described as a score.
const ringFor = (total) => (total >= 100_000 ? 'violet' : total >= 1_000 ? 'gold' : total >= 10 ? 'teal' : 'grey');

// Never a smile: a clean check must not look like a recommendation to buy.
const RISK = { low: 'neutral', medium: 'thinking', high: 'concerned', unknown: 'thinking' };

const lamports = (n) => n / 1_000_000_000;

/**
 * Transfers inside one parsed Solana transaction: native SOL and tokens, with
 * token accounts mapped back to the wallets that own them.
 */
export function transfersIn(tx) {
	const keys = tx.transaction.message.accountKeys.map((k) => (k.pubkey?.toBase58 ? k.pubkey.toBase58() : String(k.pubkey ?? k)));
	const owners = new Map();
	for (const b of [...(tx.meta?.preTokenBalances || []), ...(tx.meta?.postTokenBalances || [])]) {
		owners.set(keys[b.accountIndex], { owner: b.owner || null, mint: b.mint, decimals: b.uiTokenAmount?.decimals ?? 0 });
	}
	const instructions = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions || []).flatMap((i) => i.instructions)];
	const out = [];
	for (const ix of instructions) {
		const type = ix.parsed?.type;
		const info = ix.parsed?.info;
		if (!info) continue;
		if (ix.program === 'system' && (type === 'transfer' || type === 'transferWithSeed')) {
			out.push({ asset: 'SOL', mint: null, amount: lamports(Number(info.lamports)), from: info.source, to: info.destination });
		} else if (/^spl-token/.test(ix.program || '') && (type === 'transfer' || type === 'transferChecked')) {
			const from = owners.get(info.source);
			const to = owners.get(info.destination);
			const mint = info.mint || from?.mint || to?.mint || null;
			const decimals = info.tokenAmount?.decimals ?? from?.decimals ?? to?.decimals ?? 0;
			const raw = info.tokenAmount?.amount ?? info.amount;
			out.push({ asset: null, mint, amount: Number(raw) / 10 ** decimals, from: from?.owner || info.authority || info.source, to: to?.owner || info.destination });
		}
	}
	return out.filter((t) => Number.isFinite(t.amount) && t.amount > 0);
}

export const WALLET_TOOLS = [
	{
		name: 'view_wallet',
		title: 'View a wallet',
		widget: 'guide',
		status: ['Reading the wallet…', 'Wallet ready'],
		description:
			'Use this when the user wants to see what a public Solana or Ethereum wallet holds. Accepts an address or a .sol or .eth name. The 3D guide shows the holdings around it. Returns total value and the largest priced holdings; tokens with no reliable price are only counted, because many are unsolicited spam. It is view-only: it cannot connect to a wallet or move anything.',
		inputSchema: input({ wallet: str('Public wallet address, or a name ending in .sol or .eth. Never a private key or recovery phrase.', { minLength: 5, maxLength: 120 }) }, ['wallet']),
		outputSchema: obj({
			view: { type: 'string' },
			address: T,
			name: T,
			blockchain: T,
			total_usd: N,
			change_24h_pct: N,
			share_in_stablecoins_pct: N,
			largest_holding_pct: N,
			holdings: list(obj({ symbol: T, name: T, amount: N, value_usd: N, share_pct: N })),
			unpriced_tokens: N,
			balances_delayed: B,
			ring: T,
			guide: obj({ mood: T, line: T }),
		}),
		async run({ wallet }) {
			const found = await resolveWallet(wallet);
			const [balances, reverse] = await Promise.all([
				source('Wallet data', () => (found.chain === 'solana' ? solanaHoldings(found.address) : getBalances({ chain: 'evm', address: found.address, deadlineMs: 16_000 })), 20_000),
				found.name ? null : primaryName(found.address, found.chain).catch(() => null),
			]);
			const o = buildOverview(balances);
			const priced = o.rows.filter((r) => Number(r.usd) >= 0.01 && suitable(r.symbol, r.name));
			const total = priced.reduce((s, r) => s + r.usd, 0);
			const share = (v) => (total > 0 ? num((v / total) * 100) : 0);
			const holdings = priced.slice(0, 12).map((r) => ({ symbol: clean(r.symbol, 16) || shortAddress(r.id), name: clean(r.name, 40), amount: num(r.amount, 4), value_usd: num(r.usd), share_pct: share(r.usd) }));
			const stable = share(priced.filter((r) => r.class === 'stable').reduce((s, r) => s + r.usd, 0));
			const name = found.name || clean(reverse, 80);
			const label = name || shortAddress(found.address);
			const top = holdings[0];
			const line = !top
				? `${label} holds nothing with a market price right now.`
				: `${label} holds ${usd(total)} on ${CHAIN_LABEL[found.chain]}. The largest part is ${top.symbol} at ${top.share_pct}%.`;
			return {
				data: {
					view: 'wallet',
					address: found.address,
					name,
					blockchain: CHAIN_LABEL[found.chain],
					total_usd: num(total),
					change_24h_pct: num(o.change24h?.pct),
					share_in_stablecoins_pct: stable,
					largest_holding_pct: top ? top.share_pct : null,
					holdings,
					unpriced_tokens: num(o.rows.length - priced.length, 0),
					balances_delayed: Boolean(balances.stale),
					ring: ringFor(total),
					guide: { mood: top ? 'happy' : 'thinking', line },
				},
				text: `${line}\n${holdings.map((h) => `${h.symbol}: ${h.amount} worth ${usd(h.value_usd)} (${h.share_pct}%)`).join('\n')}`,
			};
		},
	},
	{
		name: 'resolve_wallet_name',
		title: 'Resolve a wallet name',
		status: ['Looking up the name…', 'Name lookup finished'],
		description: 'Use this when the user wants the address behind a .sol or .eth name, or the name registered to a public address.',
		inputSchema: input({ name_or_address: str('A .sol or .eth name, or a public Solana or Ethereum address.', { minLength: 5, maxLength: 120 }) }, ['name_or_address']),
		outputSchema: obj({ name: T, address: T, blockchain: T }),
		async run({ name_or_address }) {
			const found = await resolveWallet(name_or_address);
			const name = found.name || clean(await primaryName(found.address, found.chain, 15_000), 80);
			return {
				data: { name, address: found.address, blockchain: CHAIN_LABEL[found.chain] },
				text: name ? `${name} is ${found.address} on ${CHAIN_LABEL[found.chain]}.` : `${found.address} has no name set as its main name on ${CHAIN_LABEL[found.chain]}.`,
			};
		},
	},
	{
		name: 'check_payment',
		title: 'Check a payment',
		widget: 'guide',
		status: ['Finding the payment…', 'Payment found'],
		description:
			'Use this when the user has a Solana transaction signature and wants to know whether the payment went through, how much was sent, and between which wallets. It looks up past payments only and cannot send, request or cancel one.',
		inputSchema: input({ signature: str('Solana transaction signature, as shown in a wallet or block explorer.', { minLength: 80, maxLength: 90, pattern: '^[1-9A-HJ-NP-Za-km-z]+$' }) }, ['signature']),
		outputSchema: obj({
			view: { type: 'string' },
			status: T,
			date: T,
			network_fee_sol: N,
			transfers: list(obj({ asset: T, token_address: T, amount: N, from: T, to: T })),
			other_transfers: N,
			guide: obj({ mood: T, line: T }),
		}),
		async run({ signature }) {
			// Version 1 is the newest transaction format. The network refuses to return
			// one to a caller that asks for 0, and recent payments already use it.
			const look = () => solanaConnection({ network: 'mainnet' }).getParsedTransaction(signature, { maxSupportedTransactionVersion: 1, commitment: 'confirmed' });
			const tx = await source('Payment lookup', () => look().catch(look), 25_000);
			if (!tx) throw new PluginToolError('No Solana payment has that signature yet. A new payment can take a minute to appear; otherwise check that the whole signature was copied.');
			const failed = Boolean(tx.meta?.err);
			const all = transfersIn(tx).sort((a, b) => b.amount - a.amount);
			const shown = all.slice(0, 5);
			const mints = [...new Set(shown.map((t) => t.mint).filter(Boolean))];
			const symbols = new Map(
				await Promise.all(
					mints.map(async (mint) => {
						const snap = await source('Token name', () => composeTokenSnapshot({ address: mint, chain: 'solana' }), 5_000).catch(() => null);
						const symbol = clean(snap?.snapshot?.symbol, 16);
						return [mint, suitable(symbol) ? symbol : null];
					}),
				),
			);
			const transfers = shown.map((t) => ({ asset: t.asset || symbols.get(t.mint) || null, token_address: t.mint, amount: num(t.amount, 6), from: t.from, to: t.to }));
			const first = transfers[0];
			const line = failed
				? 'This payment failed, so nothing was transferred except the network fee.'
				: first
					? `The payment went through: ${first.amount} ${first.asset || 'tokens'} from ${shortAddress(first.from)} to ${shortAddress(first.to)}.`
					: 'The transaction went through, but it did not move SOL or tokens between wallets.';
			return {
				data: {
					view: 'payment',
					status: failed ? 'failed' : 'completed',
					date: tx.blockTime ? new Date(tx.blockTime * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : null,
					network_fee_sol: num(lamports(tx.meta?.fee ?? 0), 9),
					transfers: failed ? [] : transfers,
					other_transfers: failed ? 0 : all.length - shown.length,
					guide: { mood: failed ? 'concerned' : 'happy', line },
				},
				text: line,
			};
		},
	},
	{
		name: 'get_token',
		title: 'Get token by address',
		status: ['Looking up the token…', 'Token details ready'],
		description: 'Use this when the user gives a token contract address on Solana, Ethereum or another EVM blockchain and wants its name, price, market value, liquidity and volume. For a coin known by name, use get_coin.',
		inputSchema: input({ address: str('Token contract address.', { minLength: 32, maxLength: 44 }) }, ['address']),
		outputSchema: obj({ address: T, blockchain: T, name: T, symbol: T, price_usd: N, change_24h_pct: N, market_cap_usd: N, liquidity_usd: N, volume_24h_usd: N, trading_since: T }),
		async run({ address }) {
			const a = address.trim();
			if (!SOLANA_ADDRESS.test(a) && !EVM_ADDRESS.test(a)) throw new PluginToolError('That is not a token contract address.');
			const r = await source('Token data', () => composeTokenSnapshot({ address: a, chain: null }));
			if (r?.status && r.status !== 'ok') throw new PluginToolError('No market lists a token with that address.');
			const s = r?.snapshot;
			if (!s || (s.priceUsd == null && !s.symbol) || !suitable(s.name, s.symbol)) throw new PluginToolError('No market lists a token with that address.');
			const data = {
				address: a,
				blockchain: clean(s.chain, 30),
				name: clean(s.name, 60),
				symbol: clean(s.symbol, 16),
				price_usd: num(s.priceUsd, 4),
				change_24h_pct: num(s.change24h),
				market_cap_usd: num(s.marketCapUsd, 0),
				liquidity_usd: num(s.liquidityUsd, 0),
				volume_24h_usd: num(s.volume24hUsd, 0),
				trading_since: typeof s.pairCreatedAt === 'string' ? s.pairCreatedAt.slice(0, 10) : null,
			};
			return { data, text: `${data.name} (${data.symbol}) on ${data.blockchain}: ${usd(data.price_usd)}, ${pct(data.change_24h_pct)} in 24h, market value ${usd(data.market_cap_usd)}, liquidity ${usd(data.liquidity_usd)}.` };
		},
	},
	{
		name: 'check_token_safety',
		title: 'Check token safety',
		widget: 'guide',
		status: ['Checking the token…', 'Safety check finished'],
		description:
			'Use this when the user asks whether a Solana token shows common warning signs. Checks whether more can be created, whether holders can be frozen, whether its details can change, liquidity and how concentrated ownership is. A clean result does not mean the token is a good or safe purchase.',
		inputSchema: input({ address: str('Solana token contract address.', { minLength: 32, maxLength: 44 }) }, ['address']),
		outputSchema: obj({
			view: { type: 'string' },
			address: T,
			risk_signs: T,
			checks: list(obj({ check: T, passed: B })),
			liquidity_usd: N,
			reasons: list(T),
			guide: obj({ mood: T, line: T }),
		}),
		async run({ address }) {
			const a = address.trim();
			if (!SOLANA_ADDRESS.test(a)) throw new PluginToolError('This check works for Solana tokens. Paste the token contract address, not a name or an Ethereum address.');
			const r = await source('Token safety data', () => composeTokenSecurity({ address: a }));
			if (r.status === 'not_found') throw new PluginToolError('No Solana token has that address.');
			if (r.status !== 'ok') throw new PluginToolError('Token safety data is not available right now. Try again in a minute.');
			const c = r.checks;
			const flip = (v) => (typeof v === 'boolean' ? !v : null);
			const keep = (v) => (typeof v === 'boolean' ? v : null);
			const risk = ['low', 'medium', 'high'].includes(r.riskLevel) ? r.riskLevel : 'unknown';
			const checks = [
				{ check: 'No new tokens can be created', passed: keep(c.mintAuthorityRevoked) },
				{ check: 'Holders cannot be frozen', passed: keep(c.freezeAuthorityRevoked) },
				{ check: 'Name and details are locked', passed: flip(c.metadataMutable) },
				{ check: 'Liquidity is burned or locked', passed: keep(c.lpBurnedOrLocked) },
				{ check: 'Ownership is not concentrated', passed: flip(c.topHolderPctFlag) },
			];
			const line = { low: 'I found few of the usual warning signs on this token. That is not a promise that it is safe.', medium: 'This token shows some warning signs. Look at the failed checks.', high: 'This token shows serious warning signs. Look at the failed checks.', unknown: 'There is not enough public data to judge this token.' }[risk];
			return {
				data: {
					view: 'safety',
					address: a,
					risk_signs: { low: 'few', medium: 'some', high: 'many', unknown: 'unknown' }[risk],
					checks,
					liquidity_usd: num(c.liquidityUsd, 0),
					reasons: (r.reasons || []).slice(0, 6).map((x) => clean(x, 200)),
					guide: { mood: RISK[risk], line },
				},
				text: `${line}\n${checks.map((k) => `${k.passed === null ? 'Unknown' : k.passed ? 'Passed' : 'Failed'}: ${k.check}`).join('\n')}`,
			};
		},
	},
	{
		name: 'get_token_holders',
		title: 'Get token holders',
		status: ['Counting holders…', 'Holder data ready'],
		description: 'Use this when the user asks how concentrated the ownership of a Solana token is. Returns the share held by the top ten accounts and the largest accounts. Large accounts are often exchanges or trading pools, not people.',
		inputSchema: input({ address: str('Solana token contract address.', { minLength: 32, maxLength: 44 }) }, ['address']),
		outputSchema: obj({ holder_count: N, top_10_share_pct: N, concentration: T, largest: list(obj({ account: T, share_pct: N })) }),
		async run({ address }) {
			const a = address.trim();
			if (!SOLANA_ADDRESS.test(a)) throw new PluginToolError('This works for Solana tokens. Paste the token contract address.');
			const r = await source('Holder data', () => composeTokenHolders({ address: a, limit: 10 }));
			if (r.status === 'not_found') throw new PluginToolError('No Solana token has that address.');
			if (r.status !== 'ok') throw new PluginToolError('Holder data is not available right now. Try again in a minute.');
			const largest = (r.top || []).map((h) => ({ account: h.owner, share_pct: num(h.pct) }));
			return {
				data: { holder_count: num(r.holderCount, 0), top_10_share_pct: num(r.top10Pct), concentration: clean(r.concentration, 20), largest },
				text: `The ten largest accounts hold ${r.top10Pct ?? 'an unknown share'}% of the supply. Concentration is ${r.concentration || 'unknown'}.`,
			};
		},
	},
];
