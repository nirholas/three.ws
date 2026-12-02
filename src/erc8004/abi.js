/**
 * ERC-8004 Registry ABIs & canonical deployments.
 *
 * Contract addresses below are the canonical ERC-8004 reference deployments
 * shared across every EVM chain (deployed via CREATE2). Source:
 * https://github.com/nirholas/erc8004-agents
 *
 * ValidationRegistry exists on the testnet class only; MAINNET.validationRegistry
 * stays empty until a reference deployment lands on mainnet. Fill it in only after
 * probing the address's bytecode for the selectors in VALIDATION_REGISTRY_ABI: a
 * 0x8004-vanity address is not by itself proof that the contract behind it is the
 * one this ABI describes.
 */

// The canonical deployments run the ERC-8004 reference implementation, which is a
// SUBSET of contracts/src/IdentityRegistry.sol. Verified by eth_call on
// 2026-08-15: name/symbol/ownerOf/balanceOf/tokenURI/register/setAgentURI/
// setMetadata/setAgentWallet answer on both Base and Base Sepolia;
// getMetadata/getAgentWallet/supportsInterface answer on Base Sepolia only; and
// the spend-delegation trio below, plus ERC-721 Enumerable, revert everywhere.
// Those fragments are for an instance you deploy from contracts/src yourself.
export const IDENTITY_REGISTRY_ABI = [
	// --- Registration ---
	'function register() external returns (uint256 agentId)',
	'function register(string agentURI) external returns (uint256 agentId)',
	'function register(string agentURI, tuple(string metadataKey, bytes metadataValue)[] metadata) external returns (uint256 agentId)',

	// --- URI ---
	'function setAgentURI(uint256 agentId, string newURI) external',
	'function tokenURI(uint256 tokenId) external view returns (string)',

	// --- Metadata ---
	'function setMetadata(uint256 agentId, string metadataKey, bytes metadataValue) external',
	'function getMetadata(uint256 agentId, string metadataKey) external view returns (bytes)',

	// --- Wallet ---
	'function getAgentWallet(uint256 agentId) external view returns (address)',

	// --- Agent spend delegation ---
	'function setSpendAllowance(uint256 agentId, address spender, uint256 maxWei) external',
	'function spend(uint256 agentId, address payable recipient, uint256 amountWei, string memo) external',
	'function spendAllowance(uint256 agentId, address spender) external view returns (uint256)',
	'event SpendAllowanceSet(uint256 indexed agentId, address indexed spender, uint256 maxWei)',
	'event AgentPayment(uint256 indexed agentId, address indexed spender, address indexed recipient, uint256 amountWei, string memo)',

	// --- ERC-721 basics ---
	'function ownerOf(uint256 tokenId) external view returns (address)',
	'function balanceOf(address owner) external view returns (uint256)',
	'function tokenOfOwnerByIndex(address owner, uint256 index) external view returns (uint256)',
	'function totalSupply() external view returns (uint256)',
	'function name() external view returns (string)',
	'function symbol() external view returns (string)',
	'function getVersion() external pure returns (string)',

	// --- ERC-721 transfer ---
	'function transferFrom(address from, address to, uint256 tokenId) external',
	'function safeTransferFrom(address from, address to, uint256 tokenId) external',
	'function safeTransferFrom(address from, address to, uint256 tokenId, bytes data) external',
	'function approve(address to, uint256 tokenId) external',
	'function setApprovalForAll(address operator, bool approved) external',

	// --- Events ---
	'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
	'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
];

// LEGACY dialect. Mirrors contracts/src/ReputationRegistry.sol exactly. That source
// is deployed NOWHERE by us: the canonical REGISTRY_DEPLOYMENTS[*].reputationRegistry
// addresses run the ERC-8004 reference implementation (REPUTATION_REFERENCE_ABI
// below), which reverts on every selector here. This ABI only answers on an instance
// someone deployed from contracts/src themselves. Never read reputation with it
// directly: go through src/erc8004/reputation-read.js, which speaks both dialects.
// Shape notes: submitFeedback takes a signed int8 score in [-100, 100]; getReputation
// returns the average already multiplied by 100 alongside the count, so divide once
// for display and never by count; the FeedbackSubmitted event names the reviewer
// `from`, not `submitter`.
export const REPUTATION_REGISTRY_ABI = [
	'function submitFeedback(uint256 agentId, int8 score, string uri) external',
	'function getReputation(uint256 agentId) external view returns (int256 avgX100, uint256 count)',
	'function getFeedbackCount(uint256 agentId) external view returns (uint256)',
	'function getFeedback(uint256 agentId, uint256 index) external view returns (tuple(address from, int8 score, uint64 timestamp, string uri))',
	'function getFeedbackRange(uint256 agentId, uint256 offset, uint256 limit) external view returns (tuple(address from, int8 score, uint64 timestamp, string uri)[])',
	'function hasReviewed(uint256 agentId, address reviewer) external view returns (bool)',
	'function stakeReputation(uint256 agentId, uint8 score, string comment) external payable',
	'function withdrawStake(uint256 agentId) external',
	'function getTotalStake(uint256 agentId) external view returns (uint256)',
	'function getStake(uint256 agentId, address staker) external view returns (uint256)',
	'event FeedbackSubmitted(uint256 indexed agentId, address indexed from, int8 score, string uri)',
	'event ReputationStaked(uint256 indexed agentId, address indexed staker, uint8 score, uint256 value)',
	'event StakeWithdrawn(uint256 indexed agentId, address indexed staker, uint256 value)',
];

// REFERENCE dialect: the ERC-8004 `ReputationRegistryUpgradeable` that actually runs at
// the canonical addresses. Verified 2026-09-20 against the Basescan-verified
// implementation behind 0x8004BAa1... on Base and by eth_call. Two things differ from
// the legacy shape and both matter:
//   - getSummary REVERTS with "clientAddresses required" on an empty list. The caller
//     must say whose feedback it counts; pass getClients(agentId) to count everyone.
//   - giveFeedback reverts with "Self-feedback not allowed" for the agent's owner and
//     operators, and there is no staking at all.
export const REPUTATION_REFERENCE_ABI = [
	'function giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash) external',
	'function revokeFeedback(uint256 agentId, uint64 feedbackIndex) external',
	'function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) external view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)',
	'function getClients(uint256 agentId) external view returns (address[])',
	'function getLastIndex(uint256 agentId, address clientAddress) external view returns (uint64)',
	'function readFeedback(uint256 agentId, address clientAddress, uint64 feedbackIndex) external view returns (int128 value, uint8 valueDecimals, string tag1, string tag2, bool isRevoked)',
	'function getIdentityRegistry() external view returns (address)',
	'event NewFeedback(uint256 indexed agentId, address indexed clientAddress, uint64 feedbackIndex, int128 value, uint8 valueDecimals, string indexed indexedTag1, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)',
];

/**
 * Validation Registry ABI: mirrors the deployed ERC-8004
 * `ValidationRegistryUpgradeable` (and the canonical SDK ABI in
 * sdk/src/erc8004/abi.js). Two-legged by design: the agent's owner (or an
 * approved operator) opens a request naming a validator, and only that validator
 * can answer it with a 0..100 score. `responseURI` is emitted, never stored, so
 * the pinned report link has to come from the event or an index. Mainnet has no
 * Validation Registry deployed yet.
 */
export const VALIDATION_REGISTRY_ABI = [
	'function validationRequest(address validatorAddress, uint256 agentId, string requestURI, bytes32 requestHash) external',
	'function validationResponse(bytes32 requestHash, uint8 response, string responseURI, bytes32 responseHash, string tag) external',
	'function getValidationStatus(bytes32 requestHash) external view returns (address validatorAddress, uint256 agentId, uint8 response, bytes32 responseHash, string tag, uint256 lastUpdate)',
	'function getAgentValidations(uint256 agentId) external view returns (bytes32[])',
	'function getValidatorRequests(address validatorAddress) external view returns (bytes32[])',
	'function getSummary(uint256 agentId, address[] validatorAddresses, string tag) external view returns (uint64 count, uint8 avgResponse)',
	'event ValidationRequest(address indexed validatorAddress, uint256 indexed agentId, string requestURI, bytes32 indexed requestHash)',
	'event ValidationResponse(address indexed validatorAddress, uint256 indexed agentId, bytes32 indexed requestHash, uint8 response, string responseURI, bytes32 responseHash, string tag)',
];

// ---------------------------------------------------------------------------
// Canonical deployments (same address on every chain)
// ---------------------------------------------------------------------------

const TESTNET = {
	identityRegistry: '0x8004A818BFB912233c491871b3d84c89A494BD9e',
	reputationRegistry: '0x8004B663056A597Dffe9eCcC1965A193B7388713',
	validationRegistry: '0x8004Cb1BF31DAf7788923b405b754f57acEB4272',
};

const MAINNET = {
	identityRegistry: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432',
	reputationRegistry: '0x8004BAa17C55a88189AE136b182e5fdA19dE9b63',
	validationRegistry: '', // not yet deployed on mainnet
};

// Elysium (Kinetiq, chain 99901) has no canonical deployment, and the canonical
// addresses cannot be created there (their upgrade is signed by the canonical
// owner key). It runs the immutable port of the same contracts
// (contracts/src/erc8004): identical interface, no owner, no upgrade path, no
// payable function. Addresses are fixed by CREATE2 through the Arachnid factory
// (contracts/script/erc8004/DeployImmutableRegistries.s.sol) and do not depend
// on the deployer. Writes are refused until the bytecode is live
// (getLiveIdentityRegistry in agent-registry.js).
const ELYSIUM = {
	identityRegistry: '0x0e500E8185b590aAF27883ED02a1B72Dd6128A77',
	reputationRegistry: '0x4E6b3A3e4832fb2678F6A1d23E9a80Af8C6C958A',
	validationRegistry: '',
};

/**
 * Known deployments keyed by chainId.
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
