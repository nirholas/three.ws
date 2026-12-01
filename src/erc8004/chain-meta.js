/**
 * Chain metadata (re-exported from ./chain-meta-data.js) plus readProvider(),
 * the one export that needs ethers. Import from chain-meta-data.js instead when
 * only the data is needed and the caller must stay ethers-free.
 */

import { FallbackProvider, JsonRpcProvider, Network } from 'ethers';

import { CHAIN_META } from './chain-meta-data.js';

export * from './chain-meta-data.js';

/**
 * Read-only provider for a chain that survives one public node being down,
 * rate-limiting the visitor's IP, or stalling. Every node in `rpcUrl` +
 * `rpcUrls` becomes a JsonRpcProvider pinned to the chain (`staticNetwork`, so
 * no eth_chainId probe per call) and they are combined in a FallbackProvider
 * with quorum 1: the first healthy node answers and a stalled one is passed
 * over after `stallTimeout`.
 *
 * @param {number} chainId
 * @returns {import('ethers').AbstractProvider}
 */
export function readProvider(chainId) {
	const meta = CHAIN_META[chainId];
	if (!meta?.rpcUrl) throw new Error(`No RPC configured for chainId ${chainId}`);
	const urls = [...new Set([meta.rpcUrl, ...(meta.rpcUrls || [])])];
	const network = Network.from(chainId);
	const providers = urls.map((url, i) => ({
		provider: new JsonRpcProvider(url, network, { staticNetwork: network, batchMaxCount: 1 }),
		priority: i + 1,
		stallTimeout: 4_000,
		weight: 1,
	}));
	if (providers.length === 1) return providers[0].provider;
	return new FallbackProvider(providers, network, { quorum: 1 });
}
