// Shared ERC-8004 on-chain read layer.
//
// Single source of truth for the canonical ERC-8004 reference deployments
// (Identity + Reputation registries), the supported chain table, and the read
// helpers (does a wallet hold an agent, read the aggregate reputation). Both
// the `agent_reputation` tool and the agent-commerce tools (discovery +
// reputation-gated hiring) read through here, so the contract addresses, ABIs,
// and the feedback value decode rule live in exactly one place and can never
// drift between the two surfaces.
//
// All reads are made directly against the canonical deployments via an ethers
// JsonRpcProvider — no third-party indexers, no cached snapshots, no fallback
// values.

import { Contract, formatUnits, isAddress } from 'ethers';

export const IDENTITY_REGISTRY_MAINNET = '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432';
export const REPUTATION_REGISTRY_MAINNET = '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63';

// Only what the reference implementation behind these addresses answers, per
// packages/agent-3d/src/erc8004/abi.js, which checked it on Base and Base
// Sepolia. The other chains in CHAINS have not been checked: a read that does not
// decode there throws, and the callers report it as unavailable.
//
// ERC-721 Enumerable (tokenOfOwnerByIndex, totalSupply) reverts everywhere, so a
// wallet cannot be turned into an agentId by a call. getAgentWallet has only been
// seen to answer on Base Sepolia, so callers must tolerate it failing.
export const IDENTITY_REGISTRY_ABI = [
	'function balanceOf(address owner) external view returns (uint256)',
	'function ownerOf(uint256 tokenId) external view returns (address)',
	'function tokenURI(uint256 tokenId) external view returns (string)',
	'function getAgentWallet(uint256 agentId) external view returns (address)',
];

// The read half of REPUTATION_REFERENCE_ABI in the same file, which was checked on
// Base only. getSummary reverts on an empty client list, and there is no staking.
export const REPUTATION_REGISTRY_ABI = [
	'function getClients(uint256 agentId) external view returns (address[])',
	'function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) external view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)',
	'event NewFeedback(uint256 indexed agentId, address indexed clientAddress, uint64 feedbackIndex, int128 value, uint8 valueDecimals, string indexed indexedTag1, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)',
];

// Canonical mainnet RPCs. Operators may pin custom endpoints via
// MCP_AGENT_REP_RPC_<chainId> to avoid rate-limiting the public defaults.
export const CHAINS = {
	base: { id: 8453, rpc: 'https://mainnet.base.org', name: 'Base' },
	ethereum: { id: 1, rpc: 'https://eth.llamarpc.com', name: 'Ethereum' },
	arbitrum: { id: 42161, rpc: 'https://arb1.arbitrum.io/rpc', name: 'Arbitrum One' },
	optimism: { id: 10, rpc: 'https://mainnet.optimism.io', name: 'Optimism' },
	polygon: { id: 137, rpc: 'https://polygon-rpc.com', name: 'Polygon' },
	bsc: { id: 56, rpc: 'https://bsc-dataseed1.binance.org', name: 'BNB Chain' },
	avalanche: { id: 43114, rpc: 'https://api.avax.network/ext/bc/C/rpc', name: 'Avalanche' },
	celo: { id: 42220, rpc: 'https://forno.celo.org', name: 'Celo' },
	linea: { id: 59144, rpc: 'https://rpc.linea.build', name: 'Linea' },
	scroll: { id: 534352, rpc: 'https://rpc.scroll.io', name: 'Scroll' },
};

const CHAIN_BY_ID = Object.fromEntries(Object.values(CHAINS).map((c) => [c.id, c]));

/**
 * Resolve a chain selector (name, numeric id, or numeric string) to a chain
 * record. Defaults to Base. Throws on an unknown selector.
 * @param {string|number|null|undefined} input
 * @returns {{id:number, rpc:string, name:string}}
 */
export function resolveChain(input) {
	if (!input) return CHAINS.base;
	if (typeof input === 'string') {
		const lower = input.toLowerCase();
		if (CHAINS[lower]) return CHAINS[lower];
		const id = Number(input);
		if (!Number.isNaN(id) && CHAIN_BY_ID[id]) return CHAIN_BY_ID[id];
	}
	if (typeof input === 'number' && CHAIN_BY_ID[input]) return CHAIN_BY_ID[input];
	throw new Error(`unsupported chain "${input}" — known: ${Object.keys(CHAINS).join(', ')}`);
}

/**
 * Whether a wallet holds any ERC-8004 agent. The registry can count a wallet's
 * agents but not list them, so this cannot say which agentId it is.
 * @param {import('ethers').Provider} provider
 * @param {string} wallet
 * @returns {Promise<boolean>}
 */
export async function walletHoldsAgent(provider, wallet) {
	if (!isAddress(wallet)) throw new Error(`invalid wallet address "${wallet}"`);
	const id = new Contract(IDENTITY_REGISTRY_MAINNET, IDENTITY_REGISTRY_ABI, provider);
	return (await id.balanceOf(wallet)) > 0n;
}

/**
 * Decode a feedback value: a signed integer with its own number of decimals.
 * @param {bigint} value
 * @param {bigint|number} decimals
 * @returns {number}
 */
export function feedbackValue(value, decimals) {
	return Number(formatUnits(value, decimals));
}

/**
 * Read the aggregate reputation for an agentId, counting every client that left
 * feedback under any tag. `average` treats summaryValue as the mean of the
 * feedback values, following the public reference source; that has not been
 * confirmed by a call from this package, so the raw value is returned too.
 *
 * @param {import('ethers').Provider} provider
 * @param {bigint} agentId
 * @returns {Promise<{average:number|null, count:string, clientCount:number, summaryValue:string, summaryValueDecimals:number}>}
 */
export async function readReputationAggregate(provider, agentId) {
	const rep = new Contract(REPUTATION_REGISTRY_MAINNET, REPUTATION_REGISTRY_ABI, provider);
	const clients = [...(await rep.getClients(agentId))];
	const [count, summaryValue, decimals] = clients.length
		? await rep.getSummary(agentId, clients, '', '')
		: [0n, 0n, 0n];
	return {
		average: count > 0n ? feedbackValue(summaryValue, decimals) : null,
		count: count.toString(),
		clientCount: clients.length,
		summaryValue: summaryValue.toString(),
		summaryValueDecimals: Number(decimals),
	};
}
