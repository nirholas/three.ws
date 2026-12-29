/**
 * ERC-8004 Registry ABIs.
 *
 * Only the functions needed for agent registration, reputation, and validation.
 * Full spec: https://eips.ethereum.org/EIPS/eip-8004
 */

export const IDENTITY_REGISTRY_ABI = [
	// --- Registration ---
	'function register(string agentURI) external returns (uint256 agentId)',
	'function register(string agentURI, tuple(string metadataKey, bytes metadataValue)[] metadata) external returns (uint256 agentId)',
	'function register() external returns (uint256 agentId)',

	// --- URI ---
	'function setAgentURI(uint256 agentId, string newURI) external',
	'function tokenURI(uint256 agentId) external view returns (string)',

	// --- Wallet ---
	'function setAgentWallet(uint256 agentId, address newWallet, uint256 deadline, bytes signature) external',
	'function getAgentWallet(uint256 agentId) external view returns (address)',
	'function unsetAgentWallet(uint256 agentId) external',
	'function nonces(address owner) external view returns (uint256)',
	'function DOMAIN_SEPARATOR() external view returns (bytes32)',

	// --- Metadata ---
	'function getMetadata(uint256 agentId, string metadataKey) external view returns (bytes)',
	'function setMetadata(uint256 agentId, string metadataKey, bytes metadataValue) external',

	// --- ERC-721 basics ---
	'function ownerOf(uint256 tokenId) external view returns (address)',
	'function balanceOf(address owner) external view returns (uint256)',
	'function totalSupply() external view returns (uint256)',
	'function isAgent(uint256 agentId) external view returns (bool)',

	// --- Events ---
	'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
	'event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy)',
	'event WalletSet(uint256 indexed agentId, address indexed wallet)',
	'event WalletUnset(uint256 indexed agentId)',
	'event MetadataSet(uint256 indexed agentId, string indexed indexedMetadataKey, string metadataKey, bytes metadataValue)',
	'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
];

// The reference implementation behind every reputationRegistry address below.
// getSummary reverts on an empty clientAddresses list: pass getClients(agentId) to
// count everyone. giveFeedback reverts for the agent's own owner and operators.
export const REPUTATION_REGISTRY_ABI = [
	'function giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash) external',
	'function revokeFeedback(uint256 agentId, uint64 feedbackIndex) external',
	'function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) external view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)',
	'function getClients(uint256 agentId) external view returns (address[])',
	'function getLastIndex(uint256 agentId, address clientAddress) external view returns (uint64)',
	'function readFeedback(uint256 agentId, address clientAddress, uint64 feedbackIndex) external view returns (int128 value, uint8 valueDecimals, string tag1, string tag2, bool isRevoked)',
	'function getIdentityRegistry() external view returns (address)',
	'event NewFeedback(uint256 indexed agentId, address indexed clientAddress, uint64 feedbackIndex, int128 value, uint8 valueDecimals, string indexed indexedTag1, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)',
];

export const VALIDATION_REGISTRY_ABI = [
	// --- Request (agent owner or an approved operator) ---
	'function validationRequest(address validatorAddress, uint256 agentId, string requestURI, bytes32 requestHash) external',

	// --- Response (only the validator named in the request) ---
	'function validationResponse(bytes32 requestHash, uint8 response, string responseURI, bytes32 responseHash, string tag) external',

	// --- Query ---
	'function getValidationStatus(bytes32 requestHash) external view returns (address validatorAddress, uint256 agentId, uint8 response, bytes32 responseHash, string tag, uint256 lastUpdate)',
	'function getAgentValidations(uint256 agentId) external view returns (bytes32[])',
	'function getValidatorRequests(address validatorAddress) external view returns (bytes32[])',
	'function getSummary(uint256 agentId, address[] validatorAddresses, string tag) external view returns (uint64 count, uint8 avgResponse)',
	'function getIdentityRegistry() external view returns (address)',

	// --- Events ---
	'event ValidationRequest(address indexed validatorAddress, uint256 indexed agentId, string requestURI, bytes32 indexed requestHash)',
	'event ValidationResponse(address indexed validatorAddress, uint256 indexed agentId, bytes32 indexed requestHash, uint8 response, string responseURI, bytes32 responseHash, string tag)',
];


// Canonical ERC-8004 reference deployments — same address on every chain via
// CREATE2. Source: https://github.com/nirholas/erc8004-agents
//
// `null` for a registry means it has not yet been deployed on this network
// tier. Callers should resolve via `getRegistry(chainId, kind)` below, which
// reads `THREE_WS_REGISTRY_<KIND>_<CHAIN_ID>` env overrides first and throws
// a clear error rather than returning empty/zero, preventing accidental
// "send to nothing" txs.

const TESTNET = {
	identityRegistry: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
	reputationRegistry: '0x8004B663056A597Dffe9eCcC1965A193B7388713',
	validationRegistry: '0x8004Cb1BF31DAf7788923b405b754f57acEB4272',
};

const MAINNET = {
	identityRegistry: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
	reputationRegistry: '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63',
	validationRegistry: null,
};

// Elysium (Kinetiq, chain 99901) has no canonical deployment and the canonical
// addresses cannot be created there. It runs the immutable port of the same
// contracts (contracts/src/erc8004 in the three.ws repo): identical interface,
// no owner, no upgrade path, no payable function. CREATE2 through the Arachnid
// factory fixes these addresses independently of the deployer.
const ELYSIUM = {
	identityRegistry: '0x0e500E8185b590aAF27883ED02a1B72Dd6128A77',
	reputationRegistry: '0x4E6b3A3e4832fb2678F6A1d23E9a80Af8C6C958A',
	validationRegistry: null,
};

/**
 * Known deployments keyed by chainId.
 * Format follows agentRegistry spec: eip155:{chainId}:{address}
 */
export const REGISTRY_DEPLOYMENTS = {
	// Mainnets
	1: MAINNET, // Ethereum
	10: MAINNET, // Optimism
	56: MAINNET, // BSC
	100: MAINNET, // Gnosis
	137: MAINNET, // Polygon
	250: MAINNET, // Fantom
	324: MAINNET, // zkSync Era
	1284: MAINNET, // Moonbeam
	5000: MAINNET, // Mantle
	8453: MAINNET, // Base
	42161: MAINNET, // Arbitrum One
	42220: MAINNET, // Celo
	43114: MAINNET, // Avalanche
	59144: MAINNET, // Linea
	534352: MAINNET, // Scroll
	99901: ELYSIUM, // Elysium (immutable port, see above)

	// Testnets
	97: TESTNET, // BSC Testnet
	11155111: TESTNET, // Ethereum Sepolia
	84532: TESTNET, // Base Sepolia
	421614: TESTNET, // Arbitrum Sepolia
	11155420: TESTNET, // Optimism Sepolia
	80002: TESTNET, // Polygon Amoy
	43113: TESTNET, // Avalanche Fuji
};

/**
 * Build the agentRegistry string per spec.
 * @param {number} chainId
 * @param {string} registryAddress
 * @returns {string}  e.g. "eip155:8453:0x742..."
 */
export function agentRegistryId(chainId, registryAddress) {
	return `eip155:${chainId}:${registryAddress}`;
}

/**
 * Resolve a registry address for a chain with an env override path. Throws
 * if no real address is available rather than returning an empty/falsy
 * value that would silently land at the zero address.
 *
 * Env: `THREE_WS_REGISTRY_<KIND>_<chainId>=0x…` where KIND is one of
 * IDENTITY / REPUTATION / VALIDATION.
 *
 * @param {number} chainId
 * @param {'identityRegistry'|'reputationRegistry'|'validationRegistry'} kind
 * @returns {string} 0x EVM address
 */
export function getRegistry(chainId, kind) {
	const slug = {
		identityRegistry: 'IDENTITY',
		reputationRegistry: 'REPUTATION',
		validationRegistry: 'VALIDATION',
	}[kind];
	if (!slug) throw new Error(`unknown_registry_kind: ${kind}`);
	if (typeof process !== 'undefined' && process.env) {
		const env = process.env[`THREE_WS_REGISTRY_${slug}_${chainId}`];
		if (env && /^0x[0-9a-fA-F]{40}$/.test(env.trim())) return env.trim();
	}
	const deployments = REGISTRY_DEPLOYMENTS[chainId];
	const addr = deployments?.[kind];
	if (!addr || !/^0x[0-9a-fA-F]{40}$/.test(addr)) {
		throw new Error(
			`erc8004_not_deployed: ${kind} is not available on chain ${chainId}. ` +
				`Set THREE_WS_REGISTRY_${slug}_${chainId}=0x… to opt in.`,
		);
	}
	return addr;
}
