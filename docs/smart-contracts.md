# ERC-8004 Smart Contracts

Three Solidity contracts make up the ERC-8004 registry system for three.ws identities. This document covers the contract interfaces, deployed addresses, and how to read from and write to each registry using ethers.js v6.

| Contract | Purpose |
|---|---|
| `IdentityRegistry` | ERC-721 token registry, register and resolve three.ws identities on-chain |
| `ReputationRegistry` | Submit and aggregate feedback scores for agents |
| `ValidationRegistry` | Record attestations of off-chain validation results (glTF schema, behavioral tests, etc.) |

ABIs and deployed addresses are in [`sdk/src/erc8004/abi.js`](../sdk/src/erc8004/abi.js).

---

## Deployed Addresses

Contracts are deployed at the same address on every supported EVM chain, using CREATE2 deterministic deployment. There are two address sets: mainnet and testnet. The one exception is Elysium (99901), which has its own addresses in `REGISTRY_DEPLOYMENTS`.

> All three canonical registries are ERC-1967 proxies in front of the ERC-8004 **reference upgradeable** implementations. Some members in the SDK's ABIs are not part of that implementation. On Base (8453) and Base Sepolia (84532), as of 2026-08-15:
>
> | Member | Deployed registry |
> |---|---|
> | `name`, `symbol`, `ownerOf`, `balanceOf`, `tokenURI`, `register`, `setAgentURI`, `setMetadata`, `setAgentWallet` | yes |
> | `getMetadata`, `getAgentWallet`, `supportsInterface` | Base Sepolia only (the mainnet implementation is older) |
> | `totalSupply`, `tokenOfOwnerByIndex` (ERC-721 Enumerable) | **no**, reverts |
> | `isAgent`, `DOMAIN_SEPARATOR` | **no**, reverts |
> | every member of the SDK's `REPUTATION_REGISTRY_ABI` (`submitFeedback`, `getReputation`, `hasReviewed`, `getFeedbackCount`, `getFeedback`, `getFeedbackRange`) | **no**, reverts; use the reference interface shown under [ReputationRegistry](#reputationregistry) |
>
> Verify with `eth_call` before relying on any row: implementations sit behind upgradeable proxies and can change without the address changing.

### Mainnet

Chains with confirmed bytecode: Ethereum (1), Optimism (10), BSC (56), Gnosis (100), Polygon (137), Mantle (5000), Base (8453), Arbitrum One (42161), Celo (42220), Avalanche (43114), Linea (59144), Scroll (534352).

Fantom (250), zkSync Era (324), and Moonbeam (1284) are listed in `REGISTRY_DEPLOYMENTS` for address parity but have **no contract code yet** (`eth_getCode` returned empty on all three as of 2026-06-19; zkSync Era additionally derives CREATE2 addresses differently, so the canonical address is unreachable there without a chain-specific deploy). Writes on those chains revert until the registries are deployed.

| Contract | Address |
|---|---|
| IdentityRegistry | `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432` |
| ReputationRegistry | `0x8004BAa17C55a88189AE136b182e5fdA19dE9b63` |
| ValidationRegistry | *(not yet deployed)* |

### Testnet

Chains: BSC Testnet (97), Ethereum Sepolia (11155111), Base Sepolia (84532), Arbitrum Sepolia (421614), Optimism Sepolia (11155420), Polygon Amoy (80002), Avalanche Fuji (43113).

| Contract | Address |
|---|---|
| IdentityRegistry | `0x8004A818BFB912233c491871b3d84c89A494BD9e` |
| ReputationRegistry | `0x8004B663056A597Dffe9eCcC1965A193B7388713` |
| ValidationRegistry | `0x8004Cb1BF31DAf7788923b405b754f57acEB4272` |

Always read addresses from the SDK rather than hardcoding them:

```js
import { REGISTRY_DEPLOYMENTS } from '@three-ws/sdk';

const { identityRegistry, reputationRegistry, validationRegistry } =
  REGISTRY_DEPLOYMENTS[chainId];
```

### CREATE2 Factory: ThreeWSFactory

Vanity-prefixed CREATE2 deployer used to obtain matching addresses across chains.

| Chain | Address |
|---|---|
| BSC (56) | `0x00000000D49195AE81759cd247cFeDD9D0B479df` |
| Base (8453) | `0x00000000D49195AE81759cd247cFeDD9D0B479df` |
| Arbitrum One (42161) | `0x00000000D49195AE81759cd247cFeDD9D0B479df` |

The 4-byte zero prefix (`0x00000000…`) saves calldata gas when the address is passed as an argument. The source (solc 0.8.35, optimizer 200 runs, MIT) is verified on BscScan.

```solidity
function deploy(bytes32 salt, bytes initCode) external returns (address);
function predict(bytes32 salt, bytes32 initCodeHash) external view returns (address);
event Deployed(address indexed addr, bytes32 indexed salt);
```

`deploy` wraps `CREATE2(0, initCode, salt)` and reverts `"create2 failed"` if the resulting address is zero.

---

## IdentityRegistry

`IdentityRegistry` is the canonical on-chain registry for three.ws identities. Each agent is minted as an ERC-721 token; the token URI points to an ERC-8004 registration JSON (typically hosted on IPFS).

The deployed registries expose no ERC-721 enumeration: see the deployment note above for exactly which members answer and which revert.

### Registration

Three overloads of `register()` are available depending on how much you want to set at mint time:

```solidity
// Mint with no URI: set it later with setAgentURI
function register() external returns (uint256 agentId)

// Mint and set the agent URI in one transaction
function register(string calldata agentURI) external returns (uint256 agentId)

// Mint, set URI, and write key/value metadata atomically
function register(
    string calldata agentURI,
    MetadataEntry[] calldata metadata
) external returns (uint256 agentId)
```

`agentURI` should be a URL pointing to the ERC-8004 registration JSON, typically `ipfs://Qm...` or an HTTPS URL. The `MetadataEntry` array lets you attach arbitrary bytes under named keys:

```solidity
struct MetadataEntry {
    string metadataKey;
    bytes metadataValue;
}
```

All three overloads emit:

```solidity
event Registered(uint256 indexed agentId, string agentURI, address indexed owner);
```

### URI Management

```solidity
// Update the registration JSON pointer (owner or approved operator)
function setAgentURI(uint256 agentId, string calldata newURI) external

// Read the current URI (standard ERC-721 tokenURI)
function tokenURI(uint256 tokenId) external view returns (string memory)
```

`setAgentURI` emits:

```solidity
event URIUpdated(uint256 indexed agentId, string newURI, address indexed updatedBy);
```

### Arbitrary Metadata

Key/value metadata store per agent. Values are raw bytes, ABI-encode complex types before writing. The key `agentWallet` is reserved: set it with `setAgentWallet` below.

```solidity
// Set a metadata value (owner or approved operator)
function setMetadata(
    uint256 agentId,
    string calldata metadataKey,
    bytes calldata metadataValue
) external

// Read a metadata value
function getMetadata(
    uint256 agentId,
    string calldata metadataKey
) external view returns (bytes memory)
```

Emits:

```solidity
event MetadataSet(
    uint256 indexed agentId,
    string indexed indexedMetadataKey,
    string metadataKey,
    bytes metadataValue
);
```

### Wallet Delegation (EIP-712)

An agent NFT owner can bind a separate "hot wallet" address to an agent. The binding requires an EIP-712 signature from the wallet being bound, which proves its holder agreed. Registering sets the wallet to the registering address, and transferring the NFT clears it:

```solidity
// Bind a delegated wallet. Sent by the owner or an approved operator, with an
// EIP-712 signature (or ERC-1271 for smart contract wallets) from newWallet.
// The deadline may be at most 5 minutes ahead.
function setAgentWallet(
    uint256 agentId,
    address newWallet,
    uint256 deadline,
    bytes calldata signature
) external

// Returns the bound wallet, or the zero address if it was unset.
function getAgentWallet(uint256 agentId) external view returns (address)

// Remove the bound wallet (owner or approved operator)
function unsetAgentWallet(uint256 agentId) external
```

The EIP-712 typehash is:

```
AgentWalletSet(uint256 agentId,address newWallet,address owner,uint256 deadline)
```

Domain: `name = "ERC8004IdentityRegistry"`, `version = "1"`.

### Helpers

```solidity
// Standard ERC-721
function balanceOf(address owner) external view returns (uint256)
function ownerOf(uint256 tokenId) external view returns (address)
```

### Errors

| Revert | When |
|---|---|
| `Not authorized` | caller is not the NFT owner or an approved operator |
| `reserved key` | `agentWallet` was passed as a metadata key |
| `bad wallet` | `newWallet` is the zero address in `setAgentWallet` |
| `expired` / `deadline too far` | the `setAgentWallet` deadline has passed, or is more than 5 minutes ahead |
| `invalid wallet sig` | signature verification failed in `setAgentWallet` |
| `ERC721NonexistentToken` | agentId does not exist |

### Reading from ethers.js

```js
import { ethers } from 'ethers';
import { IDENTITY_REGISTRY_ABI, REGISTRY_DEPLOYMENTS } from '@three-ws/sdk';

const provider = new ethers.JsonRpcProvider('https://mainnet.base.org');
const registry = new ethers.Contract(
  REGISTRY_DEPLOYMENTS[8453].identityRegistry,
  IDENTITY_REGISTRY_ABI,
  provider
);

// Resolve a single agent
const owner = await registry.ownerOf(42);
const uri   = await registry.tokenURI(42);

// How many agents an address holds
const balance = await registry.balanceOf('0xYourAddress');

// Whether a given agentId is registered. ownerOf reverts for an unminted id,
// which is the portable existence check: isAgent() and totalSupply() revert on
// the deployed registries.
const exists = await registry.ownerOf(42).then(() => true, () => false);
```

To list the ids an address owns, index the `Transfer` event rather than calling `tokenOfOwnerByIndex`. Public RPCs cap `eth_getLogs` at a 10,000-block range, so page it:

```js
const latest = await provider.getBlockNumber();
const STEP = 10_000;
const ids = new Set();
for (let to = latest; to > latest - 40_000; to -= STEP) {
  const events = await registry.queryFilter(
    registry.filters.Transfer(null, '0xYourAddress'),
    to - STEP + 1,
    to,
  );
  for (const e of events) ids.add(String(e.args.tokenId));
}
```

Widen the window (or use an indexed provider) to cover the registry's full history rather than a recent slice.

### Registering from ethers.js

```js
// In a browser, use a wallet: await new ethers.BrowserProvider(window.ethereum).getSigner()
const signer = new ethers.Wallet(process.env.PRIVATE_KEY, provider);
const registryWithSigner = registry.connect(signer);

// Option 1: register with a URI in one call
const tx = await registryWithSigner['register(string)'](
  'ipfs://QmYourManifestCid'
);
const receipt = await tx.wait();

// Parse the agentId from the Registered event
const iface = new ethers.Interface(IDENTITY_REGISTRY_ABI);
const log = receipt.logs
  .map(l => { try { return iface.parseLog(l); } catch { return null; } })
  .find(e => e?.name === 'Registered');
const agentId = Number(log.args.agentId);

// Option 2: register + write metadata atomically
const metadata = [
  {
    metadataKey: 'name',
    metadataValue: ethers.toUtf8Bytes('Aria'),
  },
  {
    metadataKey: 'description',
    metadataValue: ethers.toUtf8Bytes('Product guide agent'),
  },
];

const tx2 = await registryWithSigner['register(string,(string,bytes)[])'](
  'ipfs://QmYourManifestCid',
  metadata
);
await tx2.wait();
```

---

## ReputationRegistry

`ReputationRegistry` stores feedback about registered agents. A score is a signed integer plus a number of decimals, so reviewers choose their own scale: three.ws star reviews are 1 to 5, and other ERC-8004 clients commonly submit 0 to 100. A client can leave feedback more than once and can revoke its own. Agent owners and their approved operators cannot review their own agents.

The registry holds a reference to `IdentityRegistry`, submitting feedback for an unregistered agentId reverts with `ERC721NonexistentToken`.

### Submitting Feedback

```solidity
function giveFeedback(
    uint256 agentId,
    int128 value,
    uint8 valueDecimals,        // 0 to 18
    string calldata tag1,       // optional
    string calldata tag2,       // optional
    string calldata endpoint,   // optional
    string calldata feedbackURI,// optional ipfs:// or https:// pointer to review details
    bytes32 feedbackHash        // optional hash of the content at feedbackURI
) external

// Only the client that left the feedback can revoke it. Indexes start at 1.
function revokeFeedback(uint256 agentId, uint64 feedbackIndex) external
```

Reverts with:
- `too many decimals`: if `valueDecimals > 18`
- `Self-feedback not allowed`: if caller is the agent's NFT owner or an approved operator

Emits:

```solidity
event NewFeedback(
    uint256 indexed agentId,
    address indexed clientAddress,
    uint64 feedbackIndex,
    int128 value,
    uint8 valueDecimals,
    string indexed indexedTag1,
    string tag1,
    string tag2,
    string endpoint,
    string feedbackURI,
    bytes32 feedbackHash
);
```

### Reading Reputation

```solidity
// Every address that has left feedback for an agent
function getClients(uint256 agentId) external view returns (address[] memory)

// Average over the clients you name, skipping revoked feedback.
// Reverts with "clientAddresses required" on an empty list.
// Pass '' for a tag to count every tag.
function getSummary(uint256 agentId, address[] calldata clientAddresses, string calldata tag1, string calldata tag2)
    external view
    returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)

// Number of entries a client has left. Valid indexes are 1 to this number.
function getLastIndex(uint256 agentId, address clientAddress) external view returns (uint64)

// Fetch a single entry
function readFeedback(uint256 agentId, address clientAddress, uint64 feedbackIndex)
    external view
    returns (int128 value, uint8 valueDecimals, string memory tag1, string memory tag2, bool isRevoked)
```

### Reading from ethers.js

The SDK's `REPUTATION_REGISTRY_ABI` does not match the canonical addresses, so declare the reference members you need:

```js
import { ethers } from 'ethers';
import { REGISTRY_DEPLOYMENTS } from '@three-ws/sdk';

const REPUTATION_REFERENCE_ABI = [
  'function giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash) external',
  'function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) external view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)',
  'function getClients(uint256 agentId) external view returns (address[])',
];

const repRegistry = new ethers.Contract(
  REGISTRY_DEPLOYMENTS[8453].reputationRegistry,
  REPUTATION_REFERENCE_ABI,
  provider
);

// Get the aggregate reputation
const clients = Array.from(await repRegistry.getClients(42));
if (clients.length === 0) {
  console.log('No reviews yet');
} else {
  const [count, value, decimals] = await repRegistry.getSummary(42, clients, '', '');
  console.log(`Score: ${ethers.formatUnits(value, decimals)} (${count} reviews)`);
}
```

### Submitting from ethers.js

```js
const repWithSigner = repRegistry.connect(signer);

const tx = await repWithSigner.giveFeedback(
  42,           // agentId
  85,           // value
  0,            // valueDecimals
  '',           // tag1
  '',           // tag2
  '',           // endpoint
  'ipfs://QmReviewDetails',  // feedbackURI: optional, pass '' to omit
  ethers.ZeroHash            // feedbackHash: optional
);
await tx.wait();
```

---

## ValidationRegistry

`ValidationRegistry` records attestations of off-chain validation results against registered agents. Typical use cases are glTF schema checks, behavioral test results, or any third-party quality signal.

The deployed registry (`REGISTRY_DEPLOYMENTS[chainId].validationRegistry`, testnet only for now) is the ERC-8004 reference `ValidationRegistryUpgradeable`.

### The two-legged model

There is no validator allowlist. Authority comes from the request instead:

| Call | Who may send it |
| ---- | --------------- |
| `validationRequest(address validator, uint256 agentId, string requestURI, bytes32 requestHash)` | the agent's ERC-721 owner, its per-token approved operator, or an operator approved for all |
| `validationResponse(bytes32 requestHash, uint8 response, string responseURI, bytes32 responseHash, string tag)` | only the validator named in that request |

`requestHash` is an id the requester picks. three.ws derives it so the flow is idempotent: `keccak256(abi.encode(chainId, agentId, kind, subjectHash))`, which means re-validating the same subject answers the same request instead of piling up duplicates.

`response` is a 0..100 score, not a boolean. A binary suite writes 100 for a pass and 0 for a fail, and readers treat 50 and above as a pass. `tag` carries the validation kind, e.g. `"glb-schema"`.

`validationRequest` reverts with `Not authorized` when the caller has no authority over the agent, and `exists` when that `requestHash` was already used. `validationResponse` reverts with `unknown` for an id the registry has never seen, `not validator` when the sender is not the named validator, and `resp>100` for an out-of-range score.

### Reading validations

```solidity
// Every request id ever opened for an agent, oldest first
function getAgentValidations(uint256 agentId) external view returns (bytes32[] memory)

// Every request id addressed to a validator
function getValidatorRequests(address validator) external view returns (bytes32[] memory)

// One request's state; reverts ("unknown") if the id was never opened.
// An unanswered request returns response 0 with an EMPTY tag: that is pending,
// not a failing verdict.
function getValidationStatus(bytes32 requestHash)
    external view
    returns (
        address validatorAddress,
        uint256 agentId,
        uint8 response,
        bytes32 responseHash,
        string memory tag,
        uint256 lastUpdate
    )

// Aggregate over chosen validators for one tag
function getSummary(uint256 agentId, address[] calldata validators, string calldata tag)
    external view
    returns (uint64 count, uint8 avgResponse)
```

Note what is missing: `responseURI` is emitted in the `ValidationResponse` event but never stored. To link a verdict to its pinned report, read the event or keep your own index, and verify whatever URL you recover against the stored `responseHash`.

Events:

```solidity
event ValidationRequest(
    address indexed validatorAddress,
    uint256 indexed agentId,
    string requestURI,
    bytes32 indexed requestHash
);

event ValidationResponse(
    address indexed validatorAddress,
    uint256 indexed agentId,
    bytes32 indexed requestHash,
    uint8 response,
    string responseURI,
    bytes32 responseHash,
    string tag
);
```

### Recording from ethers.js

```js
import { ethers, keccak256, toUtf8Bytes } from 'ethers';
import { VALIDATION_REGISTRY_ABI, REGISTRY_DEPLOYMENTS } from '@three-ws/sdk';

const chainId = 84532; // Base Sepolia
const valRegistry = new ethers.Contract(
  REGISTRY_DEPLOYMENTS[chainId].validationRegistry,
  VALIDATION_REGISTRY_ABI,
  signer, // the agent's owner or operator for leg 1; the named validator for leg 2
);

const proofHash = keccak256(toUtf8Bytes(JSON.stringify(validationReport)));
const passed = validationReport.issues.numErrors === 0;
const proofURI = 'ipfs://QmYourPinnedReport'; // or '' to omit
const requestHash = keccak256(
  ethers.AbiCoder.defaultAbiCoder().encode(
    ['uint256', 'uint256', 'string', 'bytes32'],
    [chainId, 42, 'glb-schema', proofHash],
  ),
);

// Leg 1: the owner opens the request (skip when it already exists).
await (await valRegistry.validationRequest(validatorAddress, 42, proofURI, requestHash)).wait();

// Leg 2: the named validator answers it.
await (await valRegistry.validationResponse(
  requestHash,
  passed ? 100 : 0,
  proofURI,
  proofHash,
  'glb-schema',
)).wait();
```

### Verifying a Validation

```js
// The latest answered glb-schema attestation for agent 42
const hashes = await valRegistry.getAgentValidations(42);
const statuses = await Promise.all(hashes.map((h) => valRegistry.getValidationStatus(h)));
const answered = statuses.filter((s) => s[4] === 'glb-schema');
const record = answered.sort((a, b) => Number(b[5]) - Number(a[5]))[0];

// Re-run the same validator on the current GLB, then re-hash the output.
// runGlbValidator stands for the function that produced validationReport.
const freshReport = await runGlbValidator(glbUrl);
const recomputedHash = keccak256(toUtf8Bytes(JSON.stringify(freshReport)));

console.log('Passes:', Number(record[2]) >= 50, '| Attestation still valid:', recomputedHash === record[3]);
```

---

## Related

- [ERC-8004 guide](https://three.ws/docs/erc8004) - the higher-level walkthrough of registering three.ws identities on-chain.
- [Reputation system](https://three.ws/docs/reputation) - how feedback scores surface in the product.
- [Validation attestations](validation.md) - the off-chain validation flow that writes to `ValidationRegistry`.
- [Register on-chain tutorial](tutorials/register-onchain.md) - step-by-step registration from the UI and SDK.
