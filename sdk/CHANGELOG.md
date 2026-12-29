# Changelog

All notable changes to `@three-ws/sdk` are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- `PermissionsClient.revoke()` takes the signed `delegation` that `grant()` now returns, instead of `delegationHash`. The DelegationManager contract needs the full delegation to disable it.
- `register()` and `pinToIPFS()` pin through Pinata and take a Pinata JWT, set as `ipfsToken` or `window.__PINATA_JWT`. The web3.storage upload API they used was shut down in January 2024.
- `REPUTATION_REGISTRY_ABI` describes the reference implementation that runs at the addresses in `REGISTRY_DEPLOYMENTS` (`giveFeedback`, `getSummary`, `readFeedback`). The `submitFeedback` and `getReputation` functions it listed before revert on all of them.
- `manifests({ openapiUrl })` no longer lists the OpenAPI document as an `MCP` service in `agent-registration.json`. The URL still goes into `ai-plugin.json`. Declare a real MCP server through `services`.
- `AgentPanel` and `AgentKit` show `title`, `name`, `welcome` and `placeholder` as plain text. HTML in them is no longer rendered.

### Fixed

- `PermissionsClient.grant()` signs a delegation the DelegationManager accepts. The caveats now use the enforcer contracts and binary terms of MetaMask's delegation framework, and cover the token and the period as well as the amount, targets and expiry. The contract addresses for Sepolia and Base Sepolia are built in; other chains are configured with env vars.
- `PermissionsClient.revoke()` no longer fails with `chain_not_supported` on every chain.
- `register()` pins the agent's metadata before it sends the registration transaction, so a missing token or a failed upload costs no gas. An error after that point carries the `agentId` and `txHash`. An answer without a CID counts as a failed upload.
- When `PermissionsClient.grant()` fails after the wallet has signed, the error carries the signed `delegation`, so the grant can still be revoked. `revoke()` works without an `id` in that case.
- The Solana attestation and task helpers no longer need a global `Buffer`, which browsers do not have.
- `npm install`, `npm run build` and `npm test` work from this folder alone.
- Every Solana attestation helper (`attestFeedback`, `attestValidation`, `createTask`, `acceptTask`, `attestRevoke`, `attestDispute`) built a memo instruction listing the agent asset as a non-signer account. SPL Memo v2 requires every account passed to it to sign, so each of these transactions failed with `MissingRequiredSignature`. The asset now rides as a read-only account on a ComputeBudget `SetComputeUnitLimit` instruction (400k units, no priority fee, so the fee is unchanged), which keeps the attestation discoverable by `getSignaturesForAddress(agent)`.

### Added

- `registerSolanaAgent()`, `startSolanaCheckout()` and `confirmSolanaPayment()` take a `baseUrl`, for sites that do not serve the three.ws API themselves. The default is still the page's own origin.

## [0.2.3] - 2026-08-13

### Fixed

- Importing `@three-ws/sdk/permissions` or `@three-ws/sdk/permissions/advanced` no longer fails when the optional peer dependency `viem` is not installed. The ERC-7710 helpers now load `viem` at call time through the shared peer loader (`loadViem`), matching how `ethers` and `@solana/web3.js` are handled; a missing peer surfaces as an actionable install instruction instead of a module-resolution crash. `encodeCaveats()` is now async as a result (internal API; not exported from any package entry point).

### Changed

- README corrections: `register()` needs no manual registry configuration on the 22 chains with built-in canonical ERC-8004 deployments, and per-chain overrides are set via `THREE_WS_REGISTRY_<KIND>_<chainId>` env vars rather than by editing the source table. The license line now matches the LICENSE file (Apache-2.0).

### Added

- Core-path test suite for `AgentKit` (`test/agent-kit.test.js`): the README quickstart exercised against a real jsdom document, covering mount, open/close, the onMessage roundtrip, `addMessage`, `dispose`, and the three `.well-known` manifests.

## [0.2.0] — 2026-06-12

Packaging metadata release — no API or behavior changes. Public surface is identical to `0.1.0`.

### Changed

- Added `author`, `homepage`, and `repository` fields so the npm listing links back to three.ws and the canonical GitHub repo.
- Normalized `package.json` formatting (one keyword/optional-dependency per line) to match the repo's Prettier config.

## [0.1.0] — 2026-04-14

Initial public release.

### Added

- `AgentKit` — one-call class to ship an ERC-8004 agent (panel + registration + manifests).
- `AgentPanel` — standalone floating chat UI with voice I/O. Bring your own `onMessage` handler.
- ERC-8004 wallet + IPFS + on-chain registration flow via `registerAgent()`.
- `.well-known` manifest generators: `agentRegistration()`, `agentCard()`, `aiPlugin()`.
- Low-level exports: `IDENTITY_REGISTRY_ABI`, `REPUTATION_REGISTRY_ABI`, `VALIDATION_REGISTRY_ABI`, `REGISTRY_DEPLOYMENTS`, `agentRegistryId()`, `buildRegistrationJSON()`, `getIdentityRegistry()`, `connectWallet()`, `pinToIPFS()`.
- TypeScript declarations (`index.d.ts`).
- Standalone `styles.css` under the `.ak-*` namespace (no CSS-variable dependency).
- Runnable example at `example/index.html`.
