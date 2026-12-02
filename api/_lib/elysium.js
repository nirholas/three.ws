// Elysium: Kinetiq's Arbitrum Orbit rollup that settles to HyperEVM, with
// native HYPE as gas. Pump.fun added Elysium trading to its app at mainnet
// launch (2026-11-09).
//
// On three.ws, Elysium is a chain agents DEPLOY to: an agent gets an ERC-8004
// identity there, registered from the owner's own wallet against the immutable
// registries in contracts/src/erc8004 (docs/elysium-agents.md). The platform
// never custodies funds on Elysium (owner decision 2026-12-02), so it is not on
// the agent EVM wallet leg (api/_lib/evm-leg/chains.js). The ERC-8004 chain
// tables (api/_lib/erc8004-chains.js, src/erc8004/abi.js) carry its registry
// addresses; RPC failover is the shared one in api/_lib/evm/rpc.js
// (RPC_URL_99901, then Alchemy's elysium-mainnet, then the public RPC).
//
// viem's bundled `elysium` chain is a DIFFERENT, older network (Vulcan Forged,
// chain id 1339), so the definition lives here. Facts are from Kinetiq's docs
// (elysium.kinetiq.xyz/docs/connecting-to-elysium), verified live on
// 2026-12-02: eth_chainId -> 0x1863d (99901).
//
// The explorer's landing page is /explorer, but its address and transaction
// pages live at the site root (/address/<addr>, /tx/<hash>, EIP-3091, as the
// ethereum-lists entry for eip155-99901 records); /explorer/address/... only
// works by redirect. Checked in a browser on 2026-12-02.

export const ELYSIUM_MAINNET = Object.freeze({
	id: 99901,
	name: 'Elysium',
	nativeCurrency: Object.freeze({ name: 'HYPE', symbol: 'HYPE', decimals: 18 }),
	rpcUrls: Object.freeze({ default: Object.freeze({ http: Object.freeze(['https://rpc.elysium.kinetiq.xyz']) }) }),
	blockExplorers: Object.freeze({ default: Object.freeze({ name: 'Elysium Explorer', url: 'https://elysium.kinetiq.xyz' }) }),
	testnet: false,
});
