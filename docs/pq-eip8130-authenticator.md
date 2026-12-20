# Post-quantum signer for Base accounts: an ML-DSA-44 EIP-8130 authenticator

**Testnet only.** EIP-8130 (Base's native account abstraction) is unaudited, deployed only on Base Sepolia, and the mainnet upgrade that turns it on (Everest) has no date. The ML-DSA-44 verifier underneath is unaudited research code. Nothing here is registered on, or meant for, a mainnet account.

Where this sits: three.ws accounts and agents live on Solana, and our platform attestations already carry an ML-DSA-87 co-signature ([post-quantum.md](post-quantum.md)). Solana transactions themselves still sign with ed25519, because the chain requires it. This page covers a separate Base leg: a contract that lets a Base account be controlled by a post-quantum key.

## What it is

EIP-8130 lets an account name any contract as the "authenticator" for one of its keys (an "actor"). The protocol checks a signature by calling `IAuthenticator.authenticate(hash, data)`, which returns the actor's id or zero. Base ships authenticators for secp256k1, P-256 and WebAuthn, and its examples only include a stand-in for ML-DSA.

[`MLDSA44Authenticator`](../contracts/src/eip8130/MLDSA44Authenticator.sol) is a real one. It verifies an ML-DSA-44 (FIPS 204) signature fully on-chain, so a Keystore actor can be a lattice key that a future quantum computer cannot forge, instead of a curve key.

| Piece | Path |
|---|---|
| Authenticator | `contracts/src/eip8130/MLDSA44Authenticator.sol` |
| Interface (vendored) | `contracts/src/eip8130/IAuthenticator.sol` |
| Verifier (vendored byte for byte, with SHA-256 pins) | `contracts/src/eip8130/vendor/mldsa44/` (`SOURCE.md`, `LICENSE`) |
| Prepared-key builder (JS) | `scripts/lib/mldsa44-blob.mjs` |
| Foundry tests and fixtures | `contracts/test/eip8130/` |
| Fixture generator | `scripts/pq-eip8130-fixtures.mjs` |
| Foundry deploy script | `contracts/script/eip8130/DeployMLDSA44Authenticator.s.sol` |
| Base Sepolia proof runner | `scripts/pq-eip8130-sepolia.mjs` |
| Off-chain checks (vitest) | `tests/pq-eip8130.test.js` |

## How a signature is checked

`data` is exactly 2,440 bytes: the address of the key's **prepared-key contract** (20 bytes), then the standard 2,420-byte ML-DSA-44 signature over the 32-byte `hash` (pure mode, empty context).

Verifying ML-DSA needs the public key expanded into NTT form (the matrix A and the vector t1, 20,544 bytes). Doing that expansion on-chain would cost far more than the verification, so it is done once off-chain by `buildPkBlob()` and deployed as the code of a small data contract (a leading `0x00` STOP byte, then the payload). The verifier reads it with `EXTCODECOPY`.

**The actorId is `keccak256(prepared key)`, the data contract's `EXTCODEHASH`.** It is a pure function of the public key, so a client computes it before registering the actor. It is deliberately not `keccak256(publicKey)`: nothing on-chain can cheaply prove that a prepared key was built from a given raw key, so binding the id to the raw key would let someone deploy a forged prepared key for another person's raw key and sign as them. Binding the id to the prepared key's own content closes that: a forged blob has a different hash, which no account has registered. The admin who registers the actor builds the blob from a genuine key; the runner also refuses a degenerate key (one whose t1 is mostly zero, which would accept signatures nobody made) before it registers anything.

Every malformed input returns zero instead of reverting: a wrong length, an address without exactly 20,545 bytes of code, a verifier revert, or a rejected signature.

## Pinned upstreams

| What | Repository | Commit |
|---|---|---|
| `IAuthenticator` | base/eip-8130 | `812317be00d6829e217e0cc92f75be362fde0711` (HEAD on 2026-12-20; the file is identical at the deployed commit below) |
| Base Sepolia Keystore ABI | base/eip-8130 | `97b5203f37743546d0d9a1f1418874fdad958628` (the commit in `broadcast/Deploy.s.sol/84532/run-latest.json`) |
| ML-DSA-44 verifier and Keccak helper | nirholas/pq-agent-wallets | `37fb3ae68d9cbd5a44d0bc29a554eee70ed2d864` |

The live Keystore is `0x8130b291585518d44a6250952b7385d00db900ac` on Base Sepolia. Its code is from commit `97b5203`, not from HEAD: `getActor` answers there and `getActorWithPolicy`, added later, reverts (checked 2026-12-20). The functions the proof uses (`createAccount`, `computeAddress`, `getActorConfig`, `authenticateActor`, `validateSignature`, `envelopeDigest`) have the same signatures at both commits.

## What it costs (measured 2026-12-20)

| Operation | Gas |
|---|---|
| `authenticate`, one ML-DSA-44 signature (Foundry, cold accounts) | 1,235,719 |
| `authenticate` as a transaction (`eth_estimateGas`, includes the 21,000 base and 2,440 bytes of calldata) | 1,287,872 |
| `Keystore.authenticateActor` through the live Keystore (fork) | 1,408,261 |
| Deploy the Keccak-f[1600] helper (once per chain) | 4,725,529 |
| Deploy `MLDSA44Verifier` (once per chain) | 5,173,804 |
| Deploy `MLDSA44Authenticator` (once per chain) | 266,822 |
| Deploy one key's prepared-key contract (once per key) | 4,443,035 |
| `Keystore.createAccount` with the ML-DSA key as the only actor | 126,552 |

Base Sepolia's block gas limit was 120,000,000 when measured, so one verification uses about 1% of a block, and every step fits under the 16,777,216 per-transaction cap of EIP-7825. At the Base Sepolia gas price seen the same day (0.006 gwei), the whole first run costs under 0.0001 test ETH. A secp256k1 signature costs about 3,000 gas through `ecrecover`; whether a 1.24M-gas check is admissible for native EIP-8130 transactions depends on the validation-gas rules Everest ships with, which are not final.

## Run it

Unit tests (offline) and the vitest checks:

```bash
cd contracts && FOUNDRY_PROFILE=eip8130 forge test --match-path 'test/eip8130/*'
npx vitest run tests/pq-eip8130.test.js
```

The same Foundry run against a fork of Base Sepolia also registers the key on the live Keystore and authenticates through it:

```bash
cd contracts && EIP8130_FORK_RPC=https://sepolia.base.org FOUNDRY_PROFILE=eip8130 forge test --match-path 'test/eip8130/*' -vv
```

The full proof on an anvil fork (no test ETH needed):

```bash
anvil --fork-url https://sepolia.base.org --chain-id 84532 --port 5567
RPC=http://127.0.0.1:5567 node scripts/pq-eip8130-sepolia.mjs
```

The same proof on Base Sepolia itself. The first run creates fresh keys in `~/.config/three-ws/pq-eip8130/keys.env` (mode 600) and prints the deployer address to fund with about 0.0002 test ETH; rerun once it is funded:

```bash
RPC=https://sepolia.base.org node scripts/pq-eip8130-sepolia.mjs
```

It deploys the helper, verifier, authenticator and the key's prepared-key contract through the deterministic CREATE2 factory (`0x4e59b448…956C`, so a rerun skips what exists), calls `authenticate` the way the Keystore does, creates an EIP-8130 account whose only actor is the ML-DSA key, reads the actor back with `getActorConfig`, resolves it with `authenticateActor`, validates a signature over the account-bound envelope digest with `validateSignature`, and shows a tampered signature reverting with `AuthenticationFailed`. The deterministic addresses are:

| Contract | Base Sepolia address |
|---|---|
| Keccak-f[1600] helper | `0xD896f274C007C395E3cAbf93b0522246eB3E9FA1` |
| `MLDSA44Verifier` | `0xa2EC19C743Db67245C5af33337f104dc22a8Fe84` |
| `MLDSA44Authenticator` | `0xbB7EC4756ef173b403630f7e5d82716eCBf3Da18` |

They come from solc 0.8.30 with the `eip8130` Foundry profile (no metadata hash), so any machine with that profile computes the same ones. The Foundry script deploys the same three:

```bash
cd contracts && FOUNDRY_PROFILE=eip8130 forge script script/eip8130/DeployMLDSA44Authenticator.s.sol \
  --rpc-url https://sepolia.base.org --broadcast --private-key "$(grep DEPLOYER_KEY ~/.config/three-ws/pq-eip8130/keys.env | cut -d= -f2)"
```

To regenerate the test fixtures with a fresh key: `node scripts/pq-eip8130-fixtures.mjs`.

## Status

- **2026-12-20:** the full proof passed on an anvil fork of Base Sepolia against the live Keystore (all steps above, including `validateSignature`), and the fork Foundry suite passed against the same Keystore. The live Base Sepolia run waits for its deployer (`0x09A5442F373Ba9Fb40888E83c4270e8E1cdcF737`) to hold test ETH.

## What changes after PR #114

[base/eip-8130#114](https://github.com/base/eip-8130/pull/114) ("Minimal Keystore", open, last updated 2026-12-15) renames the scopes to ADMIN, OPERATOR, SPONSOR and POLICY and adds a threshold authenticator, so the Keystore ABI will change and the Keystore will be redeployed. The authenticator depends only on `IAuthenticator`, which the PR leaves as is, so it keeps working unchanged. Two files hold the Keystore ABI and need updating then: `contracts/script/eip8130/IKeystoreSepolia.sol` and the `KEYSTORE_ABI`, `KEYSTORE` and `DEFAULT_ACCOUNT_IMPL` constants in `scripts/pq-eip8130-sepolia.mjs`. The new scope value for a full owner replaces the `scope: 0` used today.

## Build settings

The vendored verifier needs solc 0.8.25 or newer and `via_ir`, so it builds in its own Foundry profile (`eip8130` in `contracts/foundry.toml`: solc 0.8.30, `via_ir`, 10,000 optimizer runs, `evm_version = "prague"` because the code uses `MCOPY` and nothing newer). The default profile never compiles it, the same arrangement as the `erc8004` registries.
