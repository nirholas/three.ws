// Elysium: Kinetiq's Arbitrum Orbit rollup that settles to HyperEVM, with
// native HYPE as gas. Pump.fun added Elysium trading to its app at mainnet
// launch (2026-11-09). On three.ws it is one more chain on the agent's EVM leg
// (api/_lib/evm-leg/chains.js): the agent's existing custodial EVM address
// holds and sends HYPE and USDC there. It is never a replacement for the Solana
// leg.
//
// viem's bundled `elysium` chain is a DIFFERENT, older network (Vulcan Forged,
// chain id 1339), so the definition lives here. Facts are from Kinetiq's docs
// (elysium.kinetiq.xyz/docs/connecting-to-elysium and
// /docs/bridging-hyperevm-tokens-to-elysium), verified live on 2026-12-02:
// eth_chainId -> 0x1863d (99901); USDC at the address below answers
// symbol() "USDC", decimals() 6; WHYPE answers "WHYPE", 18.
//
// The explorer's landing page is /explorer, but its address and transaction
// pages live at the site root (/address/<addr>, /tx/<hash>, EIP-3091, as the
// ethereum-lists entry for eip155-99901 records); /explorer/address/... only
// works by redirect. Checked in a browser on 2026-12-02.
//
// HYPE is native gas (msg.value), bridged 1:1 from HyperEVM. USDC and WHYPE
// are the canonical Arbitrum token bridge's representations of their HyperEVM
// originals, not separately issued contracts.

import { fallback, http } from 'viem';

export const ELYSIUM_MAINNET = Object.freeze({
	id: 99901,
	name: 'Elysium',
	nativeCurrency: { name: 'HYPE', symbol: 'HYPE', decimals: 18 },
	rpcUrls: { default: { http: ['https://rpc.elysium.kinetiq.xyz'] } },
	blockExplorers: { default: { name: 'Elysium Explorer', url: 'https://elysium.kinetiq.xyz' } },
	testnet: false,
});

/** Elysium's bridged USDC (HyperEVM original 0xb88339CB7199b77E23DB6E890353E22632Ba630f). */
export const ELYSIUM_USDC = '0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65';

/** Elysium's bridged WHYPE (HyperEVM original 0x5555555555555555555555555555555555555555). */
export const ELYSIUM_WHYPE = '0xbA876237B0F021A6c6D852d6c26E107997cC5E81';

/** CoinGecko coin id for HYPE, which prices Elysium's gas coin. */
export const HYPE_COINGECKO_ID = 'hyperliquid';

/**
 * Priority-ordered RPC URLs: an explicit RPC_URL_99901 override, then Alchemy
 * (the provider Kinetiq recommends for production traffic) when a key is set,
 * then the shared public RPC as the safety net. Same contract as the Robinhood
 * Chain transport in api/_lib/robinhood.js.
 */
export function elysiumRpcUrls(env = process.env) {
	const key = env.ELYSIUM_ALCHEMY_KEY || env.ALCHEMY_API_KEY || null;
	const urls = [
		env[`RPC_URL_${ELYSIUM_MAINNET.id}`] || null,
		key ? `https://elysium-mainnet.g.alchemy.com/v2/${key}` : null,
		...ELYSIUM_MAINNET.rpcUrls.default.http,
	];
	return urls.filter((u, i, a) => u && a.indexOf(u) === i);
}

/** viem transport over elysiumRpcUrls(), strict priority with per-lane retries. */
export function elysiumTransport() {
	const urls = elysiumRpcUrls();
	const opts = { timeout: 12_000, retryCount: 2 };
	return urls.length === 1 ? http(urls[0], opts) : fallback(urls.map((u) => http(u, opts)), { rank: false });
}
