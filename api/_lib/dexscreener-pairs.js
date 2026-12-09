// api/_lib/dexscreener-pairs.js
//
// Batched DexScreener market snapshot for Solana mints. /tokens/v1/solana takes
// up to 30 comma-separated mints and returns pairs carrying windowed volume
// (m5/h1/h6/h24), buy/sell txn counts and price change. One call covers a whole
// board, which is what lets the pump.fun trending and whale readers rank coins
// without decoding every coin's trades from Solana RPC (one getTransaction per
// trade; that path exhausted every RPC lane on 2026-12-09).

import { cacheWrap } from './cache.js';
import { fetchUpstreamJson } from './upstream-fetch.js';

const BATCH = 30;
const CACHE_TTL_S = Number(process.env.DEXSCREENER_PAIRS_TTL_S || 30);
const DEFAULT_TIMEOUT_MS = 6000;

function liquidityUsd(p) {
	const n = Number(p?.liquidity?.usd);
	return Number.isFinite(n) ? n : 0;
}

/**
 * The most liquid Solana pair per mint, keyed by mint. Each 30-mint batch is
 * cached for CACHE_TTL_S across callers. A batch that fails contributes nothing,
 * so an unreachable DexScreener yields an empty Map and callers fall back to
 * their own source rather than failing.
 *
 * @param {string[]} mints
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<Map<string, object>>}
 */
export async function fetchDexPairsByMint(mints, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
	const list = [...new Set((Array.isArray(mints) ? mints : []).filter((m) => typeof m === 'string' && m))];
	const out = new Map();
	for (let i = 0; i < list.length; i += BATCH) {
		const chunk = list.slice(i, i + BATCH);
		const key = `dexscreener:pairs:solana:${[...chunk].sort().join(',')}`;
		const pairs = await cacheWrap(key, CACHE_TTL_S, async () => {
			try {
				const data = await fetchUpstreamJson(
					`https://api.dexscreener.com/tokens/v1/solana/${chunk.join(',')}`,
					{},
					{ timeoutMs, attempts: 2, name: 'dexscreener-tokens', label: 'dexscreener tokens' },
				);
				return Array.isArray(data) ? data : null;
			} catch {
				return null;
			}
		});
		for (const p of Array.isArray(pairs) ? pairs : []) {
			const mint = p?.baseToken?.address;
			if (p?.chainId !== 'solana' || !chunk.includes(mint)) continue;
			const cur = out.get(mint);
			if (!cur || liquidityUsd(p) > liquidityUsd(cur)) out.set(mint, p);
		}
	}
	return out;
}
