# Coinbase and Base open source: reference for three.ws

What Coinbase's and Base's public repositories can do, checked in the code on 2026-12-18. Use it when building anything with Coinbase tools, so you start from what exists, who wrote it, whether it is audited, and where it is deployed.

- What to build from this: [coinbase-agentic-finance-plan.md](./coinbase-agentic-finance-plan.md)
- Tasks, owners and blockers: [coinbase-todo.md](./coinbase-todo.md)
- Contact record and what we may say in public: [coinbase-2026-12.md](./coinbase-2026-12.md)

**How to read this file.**

- Paths are relative to each repository's root.
- **[V]** means verified in code, or onchain with `eth_getCode` or `eth_call`. **[I]** means our inference.
- Addresses are on Base mainnet unless a line says otherwise.
- Where an address is shortened (`0x1234…abcd`), copy the full one from the linked repository's README or deployment files. Never type it from here.
- Code changes weekly, so re-check anything you build on.

## Contents

1. [Payments](#1-payments)
2. [Stablecoins](#2-stablecoins)
3. [Agents, wallets and accounts](#3-agents-wallets-and-accounts)
4. [Base chain features](#4-base-chain-features)
5. [Identity and proof](#5-identity-and-proof)
6. [Onboarding and onramp](#6-onboarding-and-onramp)
7. [Coinbase Business API](#7-coinbase-business-api)
8. [Deprecated or dormant](#8-deprecated-or-dormant)
9. [Unreleased and upcoming](#9-unreleased-and-upcoming)
10. [Address book](#10-address-book)
11. [How this was researched](#11-how-this-was-researched)

---

## 1. Payments

### base/commerce-payments: authorize, capture, refund

[github.com/base/commerce-payments](https://github.com/base/commerce-payments)

An onchain escrow that copies card payments: hold money now, pay it out later, refund it afterwards.

- **Maturity.** Audited by Spearbit/Cantina and Coinbase ProtoSec; the latest audit, of v1.1, is from July 2026 (`audits/`). It has fork and gas tests. Contracts are deployed with CREATE2 to the **same address on Base and Base Sepolia**.
- **How it works.**
  - The payer signs once.
  - An **operator** (anyone) calls `authorize` to move up to `maxAmount` into escrow.
  - The operator then calls `capture` any number of times (partial payouts), `void` to return the rest, and `refund` until `refundExpiry`.
  - The payer can `reclaim` held money themselves after `authorizationExpiry`, so the operator cannot trap funds.
- **Fee routing at capture [V].** See `src/AuthCaptureEscrow.sol`, `_validateFee`.
  - If `PaymentInfo.feeReceiver` is the zero address, the operator names the fee receiver and the fee amount on every `capture` or `charge`.
  - The fee must stay within `[minFeeBps, maxFeeBps]` of the captured amount, a range the payer signed.
  - So one payment can pay a different creator on each capture. three.ws Agent Tab is built on this.
- **Operators and collectors are open to anyone [V].**
  - Each operator gets its own TokenStore clone (`getTokenStore`).
  - Token collectors are pluggable (`src/collectors/`), and the escrow only checks the balance change.
  - Collectors:
    - `ERC3009PaymentCollector`: gasless USDC `receiveWithAuthorization`.
    - `Permit2PaymentCollector`.
    - `PreApprovalPaymentCollector`.
    - `SpendPermissionPaymentCollector`: can pull from a **Coinbase account balance** in the same transaction through MagicSpend.
    - `OperatorRefundCollector`: refunds out of the operator's own funds after the merchant has been paid.
- **Smart wallets work before they are deployed [V].** `ERC6492SignatureHandler.sol`.
- **ERC-3009 nonce [V].** The signature's nonce is the payment hash with `payer` set to zero (`TokenCollector._getHashPayerAgnostic`). The `to` address is the collector, `value` is `maxAmount`, and `validBefore` is `preApprovalExpiry`.
- **Hash [V].** `getHash` is `keccak256(abi.encode(chainId, escrow, keccak256(abi.encode(PAYMENT_INFO_TYPEHASH, paymentInfo))))`. three.ws mirrors it in `api/_lib/agent-tab/escrow.js` and checks it against the live contract.
- **x402's `auth-capture` scheme runs on this escrow.**

### coinbase/spend-permissions: recurring allowances

[github.com/coinbase/spend-permissions](https://github.com/coinbase/spend-permissions)

Lets a Coinbase Smart Wallet allow a spender to pull up to an amount each period. Manager at `0xf852…67Ad` [V]. Five Cantina audits.

- **SpendRouter** (`src/SpendRouter.sol`, audited March 2026, **not deployed**: its address is "TBD").
  - `extraData = abi.encode(executor, recipient)`, so a hot server key can trigger charges while the money can only go to a fixed cold treasury.
  - We would have to deploy it ourselves.
- `approveBatchWithSignature`: many spenders or tokens with one signature [V].
- `approveWithRevoke`: replace one permission with another in one step, which suits plan upgrades [V].
- Native ETH works via ERC-7528. `spendWithWithdraw` pulls through MagicSpend. `revokeAsSpender` lets the merchant cancel [V].

### coinbase/MagicSpend: paymaster and withdraw vault

[github.com/coinbase/MagicSpend](https://github.com/coinbase/MagicSpend)

An ERC-4337 (EntryPoint v0.6) paymaster plus a vault, live at `0x011A…aB92` [V].

- Whoever owns an instance signs `WithdrawRequest`s off-chain, and `withdraw()` works for any account [V]. A platform could deploy its own instance to turn off-chain credits into on-chain funds and gas.
- **Catch [V]:** SpendPermissionManager hard-codes Coinbase's instance, so `spendWithWithdraw` will not work with our own.

### base/account-policies: custom rules on a wallet

[github.com/base/account-policies](https://github.com/base/account-policies)

A PolicyManager that is an owner on the wallet and executes call plans that policies build. PolicyManager at `0xFdE7…e15B` [V], plus three Morpho policies. Four Cantina audits in 2026.

- **Anyone can deploy a Policy [V].**
  - It returns arbitrary wallet calls.
  - It gets an `onPostExecute` hook to check balance changes.
  - It installs by signature (ERC-6492 supported).
  - The account can always uninstall it.
  - This is much wider than spend permissions, which only pull tokens.
- **`TransferSettingsPolicy` [V]:** one-shot transfers behind a time-lock or co-signer, for escrow-style payments or a dead-man's switch. It exists only in a deploy script and is not on mainnet.
- **`MorphoLendPolicy` [V]:** an executor deposits into a pinned vault within a recurring budget, in effect an agent-run savings account.
- **[I]** Policies only work on wallets where PolicyManager has been added as an owner.

### base/flywheel: rewards and attribution

[github.com/base/flywheel](https://github.com/base/flywheel)

Campaigns, per-campaign treasuries and hooks. Flywheel at `0x0000…179F` [V]. Unit, attack and integration tests; no audit PDF in the repository.

- **`CashbackRewards`** pays buyers cashback on commerce-payments payments, checked against escrow state [V]. It is wired to the **v1.0** escrow (`0xBdEA0D1bcC5966192B070Fdf62aB4EF5b4420cff`), not v1.1.
- **`BridgeReferralFees`** is the only contract we found that pays builders for attributed volume. `send()` has no access control. The bridger sets `(user, builderCode, feeBps)`, capped at 100 bps in the deploy script. Its address was not verified.
- **`AdConversion`** carries publisher, click and attribution-provider fees, and third parties can add hooks [V].

### base/builder-codes: ERC-8021 attribution

[github.com/base/builder-codes](https://github.com/base/builder-codes)

An ERC-721 registry of codes and their payout addresses (UUPS proxy `0x0000…8E80`) [V].

- Registration needs `REGISTER_ROLE`. Payouts happen only through Flywheel hooks [V].
- Agents can get a code with no login: `POST https://api.base.dev/v1/agents/builder-codes {"wallet_address": "0x…"}` (base/skills, `build-on-base/scripts/register.sh`) [V].
- CDP's x402 and cdp-sdk support `builder_code` attribution [V].

### x402: protocol, schemes, extensions

[github.com/x402-foundation/x402](https://github.com/x402-foundation/x402). The protocol now lives here. [coinbase/x402](https://github.com/coinbase/x402) is stale (last push 2026-12-03).

- **Contracts.** Three Cantina audits (February, March and May 2026). CREATE2 addresses starting `0x4020…` on Base, Arbitrum, Polygon, Optimism, Monad and others:
  - ExactPermit2 `0x402085c2…0001`
  - UptoPermit2 `0x4020A4f3…0002`
  - BatchSettlement `0x4020074e…0003`
- **Schemes.**
  - `exact`
  - `upto`: pay up to a ceiling.
  - `auth-capture`: on the commerce-payments escrow.
  - `batch-settlement`: including a `cloudflare:402` network.
  - `clearing`: new, see below.
- **`clearing` [V]** (`specs/schemes/clearing/scheme_clearing_base.md`). An off-chain operator nets many micropayments from one deposit, and that deposit can pay any recipient. The Base Sepolia operator is live at `sepolia.micropayments.base.org`. The mainnet URL is "Reserved (published at mainnet launch)".
- **Extensions.**
  - `bazaar`: discovery, including MCP tools and `routeTemplate`.
  - `sign-in-with-x`: returning payers skip payment.
  - `offer-and-receipt`: signed receipts for reputation and disputes.
  - `payment-identifier`, `builder_code`, `gas-sponsoring`.
- **Open PRs.**
  - #4667 and #4634: card binding for auth-capture (`encrypted-card`), so x402 could be paid by card.
  - #4681: spending-policy extension with hierarchical per-agent caps.
  - #4639: SSE transport.
  - #1024: reputation.
  - #4770: up-front batch-settlement.

### coinbase/cdp-sdk: the CDP API

[github.com/coinbase/cdp-sdk](https://github.com/coinbase/cdp-sdk)

TypeScript SDK 1.65.0. three.ws pins `^1.64.1`. Commits are opaque ("sync from enterprise"), so read `CHANGELOG.md`. `openapi.yaml` has about 47.5k lines and 406 public operations.

- **Payment Sessions** (`/v2/payment-sessions`, 15 operations): authorize, capture, void and refund.
  - Authorization can come from a wallet, from x402 (the `PAYMENT-SIGNATURE` header, no login), or from the payer's Coinbase account without the payer present (OAuth scope `coinbase:stablecoins:payment-create`).
  - It can also come from a mandate.
- **Mandates** (`/v2/mandates`, about 11 operations).
  - A standing permission to charge a customer later, with no new signature.
  - Policy fields: `maxPerAuthorization`, `maxPerPeriod`, `minSetupBalance`.
  - The customer approves on a hosted page or by wallet signature.
  - They exist **only in the generated client** (`openapi-client/generated/mandates`), with no wrapper and no docs.
  - **[I]** Access may be allow-listed per account.
- **Other endpoints:**
  - Top-Up Links: single use, 24 hours, with webhooks.
  - Disbursements: pay out to a Coinbase user or an address.
  - Customers with KYC and customer-owned custodial accounts: US individuals only.
  - ACH and Fedwire.
  - `cdp.lend` vaults.
  - `cdp.policies.simulate` and pause: up to 100 rules.
- **Embedded wallets.** End users can sign in with our own JWT or with Telegram. A delegation lets our server sign for them.
- **x402 server** (`createX402Server`):
  - `upto` on Solana;
  - `authCapture` as the default on Base;
  - facilitator-managed `batch-settlement` (1.65.0);
  - ERC-8021 builder codes.
- **x402 discovery endpoints:**
  - `/v2/x402/discovery/search`: ranked by a quality score.
  - `/discovery/bundles`: curated workflow bundles.
  - `/discovery/merchant`: lookup by `payTo`.
  - `/discovery/mcp`.
  - `/v2/x402/validate`: checks whether an endpoint is ready to be discovered.

### coinbase/agentkit

[github.com/coinbase/agentkit](https://github.com/coinbase/agentkit)

v0.11.0, maintenance only since September 2026. Action providers worth knowing:

- `dtelecom`: voice sessions (WebRTC, speech-to-text and text-to-speech) paid over x402 (`create_agent_session`).
- `erc8004`: agent identity and reputation registry on Base, Ethereum and Polygon.
- `baseAccount`: `spend_from_base_account_permission`.
- x402: per-payment cap via `setSpendControls`.

---

## 2. Stablecoins

### Native B-20 tokens on Base

Source: [base/base](https://github.com/base/base) (`crates/common/genesis/src/feature.rs`, `b20_factory/logic/v1.rs`) and [base/base-std](https://github.com/base/base-std) (interfaces).

Live since the Beryl upgrade, 2026-06-25.

- **Factory** at `0xB20F…0000`. `createB20(variant Asset|Stablecoin, salt, params, initCalls[])` has no caller restriction [V].
- **Tokens** have roles, pause, a supply cap, `transferWithMemo`, `mintWithMemo`, `burnWithMemo`, `permit`, `batchMint`, UI-multiplier rebasing and `seize`.
- **Native policy registry** at `0x8453…0002`: allowlist, blocklist and composite policies, with slots for sender, receiver, executor and mint receiver.
- **Verified onchain:** the activation registry `0x8453…0001` returns `isActivated` = true for `b20_asset`, `b20_stablecoin` and `policy_registry` on mainnet and on Sepolia.
- B-20 has **no ERC-3009**, so x402 `exact` would need Permit2 [V].

### coinbase/custom-stablecoin

[github.com/coinbase/custom-stablecoin](https://github.com/coinbase/custom-stablecoin)

Cantina audits in March and August 2026. A platform can issue its own token with this.

- **Legacy path [V]:** a beacon-proxy ERC-20 with:
  - ERC-3009, with both v,r,s and bytes signatures, so smart wallets work;
  - ERC-2612;
  - mint rate limits per minter;
  - blocklist, pause and memo mints.
  - **[I]** Because of ERC-3009 it works with x402 `exact` and the commerce-payments ERC3009 collector as they are.
- **`deployB20` [V]:** calls the native B-20 factory instead.
- **Solana `mint-controller` program [V]:** a hot minter key with a rate limit and a recipient allowlist.
- **Legal:** issuing a token that represents dollars may be money transmission. Get legal review before any mainnet issue.

### coinbase/stable-swapper

[github.com/coinbase/stable-swapper](https://github.com/coinbase/stable-swapper)

A UUPS pool that swaps listed stablecoins 1:1.

- Fee in bps, reserves, an optional caller allowlist, and pause per token.
- `PriceFeed` reports 1.00 for CoinGecko [V].
- EVM tests and fork tests. The Solana version had a Cantina audit (August 2026). Deployment is outside the repository.
- **[I]** A pool pairing our credits token with USDC gives a contract that redeems credits for USDC at par.

---

## 3. Agents, wallets and accounts

### coinbase/agents: Coinbase's plugins for AI assistants

[github.com/coinbase/agents](https://github.com/coinbase/agents)

Created 2026-09, with about 80 PRs and daily commits. It is the source for Coinbase's plugins for Claude, Codex, ChatGPT and Cursor/Hermes. Three products:

- **Coinbase CLI**: `@coinbase/coinbase-cli`.
- **Coinbase MCP**: `agents.coinbase.com/mcp`. It signs in to a retail Coinbase account with OAuth.
  - `coinbase_x402_resources`, `coinbase_x402_fetch` and `coinbase_x402_pay` pay from the account's USDC balance, at most $5 per payment, and **only for a curated catalog**.
  - `coinbase_agent_controls_get` reads the user's spend limits.
- **Wallet MCP**: `wallet-mcp.coinbase.com`.

**Wallet MCP with your own key.** See `skills/wallet-mcp/scripts/agent-wallet.mjs`, app code near line 5824 [V].

1. Sign in with only a raw EVM key: `POST /byok/challenge {address}`, then `/byok/verify` with a signature over `keccak("cdp-siwe-login-v1" ‖ projectId ‖ keccak(msg))`.
2. The server sets the key up as a Coinbase Smart Wallet through EIP-7702: delegation proxy `0x7702cb55…176C`, implementations `0x000100ab…9E72` and `0x00000110…534d`. Coinbase pays for the setup.
3. The same MCP tools then work: send, swap, `send_calls`, Hyperliquid perps, Polymarket (contracts pinned near lines 1095–1114), `claim_free_basename`, funding links.

No Coinbase account is needed. Notes:

- Headless mode signs with no approval step, under a rolling 24-hour USD limit the user sets.
- `idempotencyKey` protects against replays for 24 hours.
- The policy refuses anything it cannot price.
- **[I]** It is unknown whether third parties may use this server API. The README marks "Local Agent Wallet" as Experimental.

**Third-party plugins.**

- A plugin is one Markdown file at `skills/wallet-mcp/plugins/<slug>.md`, added by PR.
- The spec is `skills/wallet-mcp/references/plugin-spec.md`. Required frontmatter: `title`, `description`, `tags`, `name`, `version`, `integration`, `chains`. Optional: `requires.shell`, `allowlist`, `externalMcp`, `cliPackage`, `auth`, `risk`.
- The body sections come in a fixed order. Conformance is checked by review, and authors self-check with the `/plugin-review` skill (`.claude/skills/plugin-review/`). (Checked 2026-12-20: the spec names the skill, but `.claude/skills/plugin-review/` is not in the public tree; review by hand against the spec's checklist.)
- Listed on 2026-12-18: aave, aerodrome, avantis, balancer, bankr, basenames, bitrefill, brickken, clawnch, flaunch, gmgn, hydrex, kyberswap, moonwell, morpho, o1-exchange, opensea, printr, uniswap, venice, virtuals, yo.
- Open plugin PRs at the time: #55–72 (Kosmo, Clanker, SafeToCall and others).
- Wallet MCP's x402 tools try schemes in this order: `exact`, `auth-capture`, `upto`, `batch-settlement` (SKILL.md near line 295).

### base/account-sdk: Base Account

[github.com/base/account-sdk](https://github.com/base/account-sdk)

v2.6.0, well tested.

- **Sub accounts** (`core/provider/interface.ts`):
  - `funding: 'spend-permissions'` covers any shortfall from the parent account automatically.
  - `toOwnerAccount` plugs in any signer, such as an agent key or a CDP wallet.
- **`pay()`** can ask for the payer's email, phone, physical address and onchain address (`payerInfo.requests` plus `callbackURL`).
- **Subscriptions:** `subscribe`, then `charge('max-remaining-charge')`, and `getOrCreateSubscriptionOwnerWallet`, which creates a CDP smart wallet as the spender.
- **Prolink** (`public-utilities/prolink`): protobuf-compressed links to `base.app/base-pay?p=…`. They carry `sendCalls`, a spend-permission signature, or an EIP-3009 signature, so they fit a QR code, an NFC tag or a chat message.
- **Unreleased:** `packages/account-cli` 0.1.0, an "agent-first CLI" with session modes operator, smart-wallet and external-eoa. Its README says a future MCP server will reuse it.

### coinbase/smart-wallet and base/eip-7702-proxy

- **[coinbase/smart-wallet](https://github.com/coinbase/smart-wallet).** Audited by Cantina, Certora and Code4rena. Factory v1.1 is `0xBA5ED110…5842`.
  - Owners can be addresses or raw P-256 (passkey) keys.
  - `executeWithoutChainIdValidation` (`CoinbaseSmartWallet.sol:281`) lets owner changes and upgrades be signed once and replayed on every chain.
- **[base/eip-7702-proxy](https://github.com/base/eip-7702-proxy).** Three Cantina audits. Mainnet `0x7702cb55…176C`.
  - `setImplementation(..., allowCrossChainReplay)` turns an existing EOA into a Coinbase Smart Wallet at the same address.

### coinbase/cb-mpc: threshold signing

[github.com/coinbase/cb-mpc](https://github.com/coinbase/cb-mpc)

v0.3.0, released 2026-12-16. Protocols are in `src/cbmpc/protocol`:

- ECDSA, two-party and multiparty (cb-DKLs is the default);
- EdDSA and Schnorr (BIP340);
- threshold DKG with general access structures;
- HD derivation inside MPC;
- publicly verifiable encryption for backups;
- TDH2 threshold decryption.

Notes:

- A user and an agent can run 2-of-2 (`api/ecdsa2pc.cpp`), but only in C++ or Go ([cb-mpc-go](https://github.com/coinbase/cb-mpc-go)). **No browser, WASM or mobile support.**
- **New README banner:** "in light of recent developments in AI-assisted cryptanalysis, 256-bit elliptic curve keys should not be used". It recommends P-521 and says there is no post-quantum support yet. This is relevant to our ML-DSA agent wallets.

---

## 4. Base chain features

Source: [base/base](https://github.com/base/base). Upgrade list in `crates/common/genesis/src/feature.rs`, mainnet dates in `crates/common/chains/src/config.rs`.

| Upgrade | Mainnet | What it adds |
|---|---|---|
| Beryl | 2026-06-25 | B-20 token precompiles and the policy registry (see [Stablecoins](#2-stablecoins)) |
| Cobalt | 2026-09-30 | Tx-context precompile (`0x8130…aa02`) and 2D nonce manager. They do nothing until Everest. |
| Denim | 2026-11-05 | 200 ms blocks, and a BaseTime predeploy with milliseconds. **Flashblocks are retired** ("Base no longer builds flashblocks"; base-flashblocks-demo is deprecated). |
| Everest | **not scheduled** (`everest_timestamp: None` on every network) | EIP-8130 native account abstraction transactions, EIP-8430 payer RPCs, gas-limit billing |

### Conditional transactions

`base_sendRawTransactionValidity(rawTx, {validity: [predicates], validity_signature})` [V].

- **Predicates:** a balance, a storage slot (with a mask), a block number or a nonce, compared with `< <= = != > >=`.
- **Behavior:** the builder holds the transaction until the predicates are true, and drops it when it expires.
- **Signatures:** predicates can carry an EIP-712 signature (domain "Base Transaction Validity").
- **Live on mainnet.base.org:** the method answers "Invalid params", whereas unknown methods are filtered.
- **Signature enforcement is rolling out (default `off`)**, so until it is `required`, someone could strip the predicates. Hardening PRs: #7021, #7026, #7027, and #7036, which fixes private validity transactions leaking into `txpool_content`.
- **Measured 2026-12-20** (base/base `main` at `f941c239d7c7`, latest release v1.7.0 of 2026-12-09, whose notes do not mention validity): `--validity-signature-mode` still defaults to `off` (`crates/builder/cli/src/args.rs`; `crates/execution/txpool-rpc/README.md` says protection needs `required` on every forwarding ingress node and builder). Mainnet and Sepolia both answer the method. On `sepolia.base.org` a submission with no signature, one signed by the wrong key, and one with r = s = 0 were all accepted, so Sepolia runs `off`. #7021 and #7036 are still open. Other limits from `validity.rs`: at most 64 predicates, a block-number upper bound is mandatory, and the window is at most 60 seconds (300 blocks at Sepolia's 200 ms). A `balance` predicate reads ETH; a USDC balance is a `storage` predicate on slot `keccak256(holder, 9)` with mask `2^255 - 1` (FiatTokenV2_2 keeps a blacklist flag in the top bit). One trap: after a window expires, resubmitting the **same** signed transaction with a new window is accepted at ingress but never held (tested twice on Sepolia); a new copy with a new hash under the same nonce works and landed in the same block as the money. Built on Base Sepolia in `examples/watch-agent` ("Buy when a condition holds"); mainnet waits for enforcement.

### EIP-8130: native account abstraction

[base/eip-8130](https://github.com/base/eip-8130) and [base/eip-8130-examples](https://github.com/base/eip-8130-examples). Unaudited and marked "not for production".

- **Keystore.** A `Keystore` contract holds each account's "actors": a key's authenticator, scope bits and expiry.
  - Scopes (`src/libraries/Scopes.sol`): OPERATOR, SELF_PAYER, SPONSOR_PAYER, POLICY, NONCE.
- **Any signature scheme.** The protocol checks signatures through `IAuthenticator.authenticate(hash, data)`, so any scheme deployed as a contract can sign native transactions.
- **`SessionPolicy`:** per-key USDC caps per period, plus target, selector and recipient allowlists. The README has a "$5 USDC/month" example.
- **Subscriptions at scale.** `PolicyManager.executeForMany` lets one provider pull subscription charges from many accounts in one call, skipping failures. The user opts in with one off-chain signature (`applySignedAccountChanges`).
- **Examples repo:**
  - HomeChainAuthenticator: keeps the master key on L1 or Base and proves it with MPT proofs.
  - Groth16, BLS and Schnorr authenticators.
  - `aggregation/HashSchemeAuthenticator`, described as a "cheap ML-DSA stand-in" with STARK aggregation.
- **Base Sepolia only** (`broadcast/Deploy.s.sol/84532`): Keystore `0x8130b291…00ac` (code verified), PolicyManager `0x81304…0ac1`, SessionPolicy `0x813058cc…5e55`. Nothing on mainnet.
- **Upcoming:** PR #114, "Minimal Keystore" (updated 2026-12-15), renames the scopes to ADMIN, OPERATOR, SPONSOR and POLICY, and adds a weighted M-of-N ThresholdAuthenticator with up to 48 owners. **The current ABI will change.**
- **2026-12-20, three.ws post-quantum signer:** an ML-DSA-44 `IAuthenticator` (`contracts/src/eip8130/MLDSA44Authenticator.sol`, see [pq-eip8130-authenticator.md](../pq-eip8130-authenticator.md)) registered as an actor on the live Base Sepolia Keystore and authenticated through `authenticateActor` and `validateSignature` on a fork; 1,235,719 gas per signature. The live Keystore is the `97b5203` build, not HEAD. Testnet only.
- **Vibenet** (base/skills): an EIP-8130 devnet (chain 84538453) with session keys, onchain policies, gas sponsorship (ERC-8168) and 200 ms blocks.

---

## 5. Identity and proof

- **[base/nitro-validator](https://github.com/base/nitro-validator).** Cantina audit, August 2026.
  - Verifies AWS Nitro enclave attestations onchain and exposes the PCRs, the enclave's public key, `user_data` and the nonce.
  - Since Fusaka it uses hinted P-384 checks. Caching the certificate chain the first time takes 5 transactions; after that, each attestation costs **about 13.8M gas**.
  - `P384Verifier.sol` is a general onchain P-384 signature verifier.
- **[base/op-enclave](https://github.com/base/op-enclave).** Last pushed February 2026. `SystemConfigGlobal.registerSigner` shows the pattern to copy: verify the attestation once, require an allowlisted PCR0, and register the enclave's key, so later checks are a cheap `ecrecover`.
  - **[I]** It pins an old nitro-validator (`977d4bd`) whose non-hinted path no longer fits Base's gas cap.
- **[base/base-verify-demo](https://github.com/base/base-verify-demo).** Base Verify is a Coinbase service at `verify.base.dev/v1` that needs a secret key and a publisher key.
  - It attests X (verified, followers), Instagram, TikTok, and Coinbase One (active or billed).
  - It returns a deterministic token per app and action, so one person can claim once.
  - `/onchain_verify_token` returns an EIP-712 token `{owner, target, action, uniqueHash, expiration, delegate}`. **[I]** `delegate` seems to let someone claim for the user.
  - Base Sepolia only: claim contract `0x1Bef…4f89`, registry `0x422c…620d`. The mainnet migration is pending.
- **[base/basenames](https://github.com/base/basenames).** Mainnet addresses are in the README.
  - `RegisterRequest` includes `owner`, `data[]` (resolver records set at registration) and `signature`, so a platform can register a name for an agent's wallet, with records and a signed reverse record, in one transaction.
  - `ReverseRegistrarV2.setNameForAddrWithSignature` sets reverse names across chains (ENSIP-19).
  - `Registry.setSubnodeRecord` makes free subnames.
- **[base/ERC-8092-demo](https://github.com/base/ERC-8092-demo).** "Associated accounts": signed links between two accounts, with validity windows and K1, ERC-1271 or ERC-6492 keys. Store on Base Sepolia `0x6f4D…2684`.
- **[base/bridge](https://github.com/base/bridge) and [base/sol2base](https://github.com/base/sol2base).** Four Cantina audits. Base mainnet Bridge `0x3eff766C…5188`.
  - Every Solana public key gets a **Twin** contract on Base (`base/src/Twin.sol`) that can Call, DelegateCall, Create or Create2 on its behalf.
  - `base_relayer::pay_for_relay` pays Base gas in SOL.
  - Twins cannot produce ERC-1271 or EIP-3009 signatures, so they cannot pay x402 `exact` directly.

---

## 6. Onboarding and onramp

Source: [coinbase/onramp-demo-application](https://github.com/coinbase/onramp-demo-application) and [coinbase/onramp-v2-mobile-demo](https://github.com/coinbase/onramp-v2-mobile-demo).

- **Guest Apple Pay.** `POST /platform/v2/onramp/orders` with `paymentMethod: GUEST_CHECKOUT_APPLE_PAY` lets someone without a Coinbase account buy. US phone numbers only.
  - We, the platform, supply `agreementAcceptedAt`, `phoneNumberVerifiedAt` and `clientIp` (private IPs are rejected). `domain` allows iframe embedding [V].
- **Sandbox from production.** A `partnerUserRef` that starts with `sandbox-` runs a production call in sandbox mode [V].
- **Returning buyers.** Orders return a reusable `userAuthToken`, so returning buyers skip verification; the demo keeps it 60 days per (user, network, address). `isQuote` gets a quote without placing an order [V].
- **Other endpoints:**
  - `/v2/onramp/limits` and `/v2/onramp/sessions`;
  - app-to-app `/v2/onramp/mobile/{sessions,challenges,attestation/*}`;
  - `/onramp/v1/buy|sell/{config,options}` and `/onramp/v1/sell/user/{ref}/transactions`;
  - token-balance endpoints for EVM and Solana.
- **Offramp.** It works by sending crypto to a `to_address` Coinbase returns, which any agent wallet can do [V].
- **Webhooks.** `onramp.transaction.{created,updated,success,completed}`, signed with Hook0 [V].
- **Live Apple Pay needs Onramp approval** from Coinbase.

---

## 7. Coinbase Business API

Rebuilt from Coinbase's own store plugins: [coinbase-business-woocommerce](https://github.com/coinbase/coinbase-business-woocommerce), [coinbase-business-magento](https://github.com/coinbase/coinbase-business-magento) and [coinbase-business-whmcs](https://github.com/coinbase/coinbase-business-whmcs). three.ws's client is `api/_lib/coinbase-business.js`. Guide: [docs/coinbase-business.md](../coinbase-business.md).

- **Base URL:** `https://business.coinbase.com`. The sandbox is the `/sandbox` path prefix and settles on Base Sepolia.
- **Auth:** a CDP API key signs an ES256 JWT with `iss=cdp`, `sub` and `kid` set to the key name, a nonce in the header, `nbf`, `exp` = now + 120 s, and `uri="METHOD business.coinbase.com/path"`.
- **Endpoints:** only `POST /api/v1/checkouts` and `GET /api/v1/checkouts/{id}`. The older Payment Links API was migrated in March 2026, and `payment_link.*` events map onto `checkout.*`.
- **Create fields:** `amount` (string), `currency: USDC`, `network: base`, `description` (max 500 characters), `metadata` (free-form), `successRedirectUrl`, `failRedirectUrl`, `expiresAt`.
- **Response fields:** `id`, `url`, `status` (ACTIVE, PROCESSING, COMPLETED, FAILED, EXPIRED), `address`, `expiresAt`, `transactionHash`, `settlement{totalAmount, feeAmount, netAmount, currency}`.
- **Webhooks:** `checkout.payment.{success,failed,expired}`.
  - Header `x-hook0-signature: t=…,h=<header names>,v1=…`. v1 is HMAC-SHA256 of `t.headerNames.headerValues.rawBody`; the legacy v0 is HMAC of `t.body`.
  - Reject anything older than 5 minutes.
- **No refund, partial-payment or cancel calls** in any plugin; Magento declares `can_refund=0`. Refund in the dashboard, or use the escrow's `refund` path for payments we run ourselves.
- **Agentic checkouts:** a checkout only has an `x402_url` if the merchant account is enabled for agentic checkouts. The sandbox never returns one.
- **Recurring charges** need Coinbase Payment Acceptance (about a month's review, coinbase.payments@coinbase.com), not Coinbase Business.

---

## 8. Deprecated or dormant

| Repository | Status | What to do |
|---|---|---|
| [coinbase/agentic-wallet-skills](https://github.com/coinbase/agentic-wallet-skills) and the `awal` wallet | Being shut down, with a 30-day withdrawal window | Use Wallet MCP |
| [coinbase/payments-mcp](https://github.com/coinbase/payments-mcp) | Only an installer, last commit 2025-10, being shut down | Use Wallet MCP |
| [coinbase/x402](https://github.com/coinbase/x402) | Stale | Use x402-foundation/x402 |
| [base/agent-apps-experimental](https://github.com/base/agent-apps-experimental) | Dormant since 2026-02 | Ignore (fishnet-auth "reverse CAPTCHA" only) |
| [base/base-flashblocks-demo](https://github.com/base/base-flashblocks-demo) | Deprecated: flashblocks retired | Ignore |
| [base/privacy](https://github.com/base/privacy) | Empty README | Watch |
| [base/nfc-relayer](https://github.com/base/nfc-relayer) | 2024 prototype: sponsored USDC transfers from NFC taps | Ideas only |

---

## 9. Unreleased and upcoming

Watch these. Each could change what we build.

- **Base `clearing` micropayments** reaching mainnet (URL reserved).
- **EIP-8130 / Everest** being scheduled. The Keystore ABI will change with PR #114.
- **Signature enforcement for conditional transactions** (`base_sendRawTransactionValidity`) moving from `off` to `required`.
- **x402:** card payments for auth-capture (#4667, #4634), per-agent spending policies (#4681), SSE (#4639), reputation (#1024).
- **coinbase/agents:** Kalshi prediction markets in Coinbase MCP (#76), x402 over SSE (#68). The ChatGPT US-only restriction was removed on 2026-12-17.
- **Base Account:** the `account-cli` and its planned MCP server.
- **Base Verify** moving to mainnet.
- **cb-mpc** adding P-521.
- **SpendRouter** being deployed.

**Checked 2026-12-20** (monthly check, order 570; previous baseline 2026-12-18). Nothing on the list reached mainnet. One item moved: two of the four validity hardening PRs merged.

1. **Base `clearing`:** unchanged. The mainnet URL in [`scheme_clearing_base.md`](https://github.com/x402-foundation/x402/blob/main/specs/schemes/clearing/scheme_clearing_base.md) still reads "Reserved (published at mainnet launch)" (last change to `specs/schemes/clearing/`: [dc60ffe5f6](https://github.com/x402-foundation/x402/commit/dc60ffe5f6), 2026-12-17). `micropayments.base.org` has no DNS record; `https://sepolia.micropayments.base.org/v1/deployment` answers with chain 84532 and the Base Sepolia USDC asset.
2. **Everest and Keystore PR #114:** unchanged. [`config.rs`](https://github.com/base/base/blob/main/crates/common/chains/src/config.rs) has `everest_timestamp: None` for mainnet, Sepolia, zeronet and devnet (Denim is scheduled on mainnet for `1_793_901_600`, 2026-11-05 18:00 UTC). [base/eip-8130#114](https://github.com/base/eip-8130/pull/114) "Minimal Keystore" is open, last updated 2026-12-15, head `ad9c1697`.
3. **Signature enforcement for conditional transactions:** still not on. The builder flag `--validity-signature-mode` defaults to `ValiditySignatureMode::Off` in [`crates/builder/cli/src/args.rs`](https://github.com/base/base/blob/main/crates/builder/cli/src/args.rs); latest release [v1.7.0](https://github.com/base/base/releases/tag/v1.7.0) (2026-12-09). **Changed:** [#7027](https://github.com/base/base/pull/7027) merged 2026-12-18 and [#7026](https://github.com/base/base/pull/7026) merged 2026-12-19; [#7021](https://github.com/base/base/pull/7021) and [#7036](https://github.com/base/base/pull/7036) (private validity transactions leaking into `txpool_content`) are still open. Source shows the default only; what the Base sequencer runs is not public.
4. **x402 cards and spending policies:** unchanged. [#4667](https://github.com/x402-foundation/x402/pull/4667), [#4634](https://github.com/x402-foundation/x402/pull/4634) and [#4681](https://github.com/x402-foundation/x402/pull/4681) are open (all updated 2026-12-19 or 2026-12-20), as are #4639 (SSE) and #1024 (reputation). `npm view @x402/core version`: 2.34.0, published 2026-12-10.
5. **Base Verify:** unchanged. [base/base-verify-demo](https://github.com/base/base-verify-demo) (last push 2026-07-30) still points its claim and registry contracts at Base Sepolia (`NEXT_PUBLIC_CLAIM_CHAIN_ID="84532"` in `env.example`, with a comment that the mainnet migration is pending).
6. **SpendRouter:** unchanged. The [spend-permissions README](https://github.com/coinbase/spend-permissions/blob/main/README.md) still lists `SpendRouter`: TBD; the repository was last pushed 2026-03-24.
7. **Wallet MCP plugin PRs:** unchanged. No plugin PR was merged or refused after 2026-12-18 (the newest PR, #84, is a skill sync). 22 files in `skills/wallet-mcp/plugins/`; of the last 100 PRs whose title mentions a plugin, 9 merged, 26 open, 1 closed. The closed one, #27, was closed by its own author on 2026-12-12 with no review, so it says nothing about what Coinbase refuses.
8. **Also re-checked:** `@coinbase/cdp-sdk` is 1.65.0 (published 2026-12-16), unchanged. Mandates and Payment Sessions are still only in the generated OpenAPI client: the 1.65.0 package has no wrapper outside `openapi-client`. The `plugin-review` skill is still not in the public coinbase/agents tree (HEAD [06b441d95f](https://github.com/coinbase/agents/commit/06b441d95f), 2026-12-18), although `plugin-spec.md` tells authors to run it.

---

## 10. Address book

Full addresses below come from the source repository's README or from deployment files we read. Shortened ones must be copied from the linked repository. Base mainnet unless noted.

| Contract | Address | Source |
|---|---|---|
| AuthCaptureEscrow v1.1 | `0xf96815976523E00e65Be8f34cA5e64b4f41EB19c` (code checked on a fork 2026-12-18) | commerce-payments README |
| ERC3009PaymentCollector v1.1 | `0x8612dfdc421f80336cd14E8EF9cb1E765dB5ab88` (code checked) | same |
| Permit2PaymentCollector v1.1 | `0xD69831Aed5bfe262067ec4c751f4F830EcdD446e` | same |
| PreApprovalPaymentCollector v1.1 | `0xF1F9C408C787B2bC6CAEB91e5BbEc434a5c8d2Ea` | same |
| SpendPermissionPaymentCollector v1.1 | `0xB508c1C0a13849693DC175307667653C5977a408` | same |
| OperatorRefundCollector v1.1 | `0x7a03443724d14798c4AB4622F1DAAcA761Fea486` (code checked) | same |
| AuthCaptureEscrow v1.0 (Flywheel cashback uses this) | `0xBdEA0D1bcC5966192B070Fdf62aB4EF5b4420cff` | same |
| ERC3009PaymentCollector v1.0 | `0x0E3dF9510de65469C4518D7843919c0b8C7A7757` | same |
| USDC, Base | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` (EIP-712 name "USD Coin", version "2") | Circle |
| USDC, Base Sepolia | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (EIP-712 name "USDC", version "2") | Circle |
| SpendPermissionManager | `0xf852…67Ad` | spend-permissions |
| MagicSpend | `0x011A…aB92` | MagicSpend |
| PolicyManager (account-policies) | `0xFdE7…e15B` | account-policies |
| Flywheel | `0x0000…179F` | flywheel |
| Builder codes registry | `0x0000…8E80` | builder-codes |
| EIP-7702 proxy | `0x7702cb55…176C` | eip-7702-proxy |
| Smart Wallet factory v1.1 | `0xBA5ED110…5842` | smart-wallet |
| B-20 factory (precompile) | `0xB20F…0000` | base/base, base-std |
| Activation registry / policy registry | `0x8453…0001` / `0x8453…0002` | base/base |
| Base Bridge | `0x3eff766C…5188` | base/bridge |
| x402 ExactPermit2 / UptoPermit2 / BatchSettlement | `0x402085c2…0001` / `0x4020A4f3…0002` / `0x4020074e…0003` | x402-foundation/x402 |
| EIP-8130 Keystore (Base Sepolia) | `0x8130b291…00ac` | eip-8130 broadcast/84532 |

---

## 11. How this was researched

- **When and how.** On 2026-12-18, three readers each took one group of repositories, shallow-cloned them, and read the code with grep and sed. Nothing was installed or run.
- **Onchain checks.** Read-only `eth_getCode` and `eth_call` against mainnet.base.org and sepolia.base.org.
- **Agent Tab test.** Run separately on an anvil fork of Base mainnet (block 71,940,049) with fresh keys; see `scripts/agent-tab-fork-test.mjs`.
- **Scope.** Every active, non-fork repository in the coinbase and base orgs was listed by last push. The ones that matter for three.ws are above.
- **Re-checking.** To repeat this, start from `gh api 'orgs/coinbase/repos?sort=pushed'` and `gh api 'orgs/base/repos?sort=pushed'`. Look hardest at repositories with few stars and recent pushes.
