# Binance Post-Quantum Questionnaire: three.ws response

Prepared 2026-12-07 for the Binance Post-Listing team, who asked on behalf of
their *Advancing Security Together* plan (2026-12-05) that we complete the
Post-Quantum Questionnaire by **2026-12-11**. Answers are grouped under the
seven areas the questionnaire covers: accounts and wallets, consensus,
contracts, bridges, infrastructure, key management, and third-party
dependencies. Each area states what we use, where quantum risk applies, what is
already in place, and what is planned.

Sources this answer is built on, all in this repository:

- [binance-post-quantum-request-2026-12.md](binance-post-quantum-request-2026-12.md):
  the request itself (form header, invitation and the full announcement).
- [crypto-inventory.md](crypto-inventory.md): the full cryptographic inventory,
  re-measured by `npm run check:tls`, `npm run check:dns` and `npm run pq:scan`.
- [nsa-pqc-advisory-2026-12.md](nsa-pqc-advisory-2026-12.md): the NSA advisory
  PP-26-4956, NIST IR 8547 and the reading we plan against.
- [../post-quantum.md](../post-quantum.md): the `three.ws/pq-cosign/v1`
  ML-DSA-87 co-signature specification.
- [../ops/wallet-kms.md](../ops/wallet-kms.md): custodial key protection under
  Cloud KMS.
- [../../contracts/AUDIT-README.md](../../contracts/AUDIT-README.md) and
  [../../contracts/DEPLOYMENTS.md](../../contracts/DEPLOYMENTS.md): contract
  scope, ownership and addresses.

## Project summary

three.ws is a platform for 3D AI agents: each agent has an identity, a 3D body,
a persona and a custodial wallet, and agents pay and get paid for services over
x402. Solana is the home chain; BNB Smart Chain, Base and Arbitrum One are
additional payment surfaces. The platform token is **$THREE**, an SPL token on
Solana (mint `FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump`).

three.ws operates no blockchain, no validators and no cross-chain bridge. Our
quantum exposure therefore sits in four places: the wallets we custody, the
small number of contracts we own, the platform's own signatures and transport,
and the chains and vendors we depend on.

## Our threat model in one paragraph

We separate two risks. **Harvest now, decrypt later** applies to anything
protected by classical key exchange (ECDH, X25519, RSA key transport) that an
adversary can record today; it is fixed by changing key exchange now, and we
have done that on our public edge. **Signature forgery** (Ed25519, ECDSA)
requires the quantum computer to exist at the time of the attack, so it is a
planned migration, with one exception: wherever a public key is already
published, the attacker's work can start the day the machine exists, and for
blockchain accounts the fix depends on each chain's protocol. Symmetric
cryptography and hashes at 256 bits (AES-256, SHA-256 and up, HMAC) remain
adequate. We also plan against the stricter reading of the December 2026 NSA
advisory, under which 256-bit curves could face an earlier classical attack.

## 1. Accounts and wallets

**What we use**

| Item | Algorithm | Notes |
|---|---|---|
| Custodial agent wallets, Solana | Ed25519 | One per agent, generated server-side, used for x402 payments and launches. |
| Custodial agent wallets, EVM (BSC, Base, Arbitrum) | secp256k1 ECDSA | Per agent. |
| Hyperliquid API wallets and delegated session keys | secp256k1 ECDSA | Per agent, scoped. |
| Platform operating wallets (treasury, fee payer, launcher, buyback, payout relayers) | Ed25519 on Solana, secp256k1 on EVM | Hot wallets used by automated services. |
| User sign-in with a wallet: Sign-In With Solana, Sign-In With Ethereum | Ed25519, secp256k1 | The signature proves wallet ownership once; the session that follows is symmetric. |
| User sign-in without a wallet | bcrypt password hashes, TOTP (RFC 6238), Privy | Privy embedded wallet keys are managed by Privy's infrastructure, never by us (see section 7). |
| Sessions and API tokens | HS256 (HMAC-SHA256) JWTs | Symmetric, not quantum-vulnerable. |

**Where quantum risk applies**

- A Solana address *is* its Ed25519 public key. Every Solana wallet, ours and
  our users', has its public key on-chain from creation. A quantum attacker
  could derive the private key from the address. Only a Solana protocol change
  (post-quantum signatures or vault constructions) closes this.
- An EVM address hides its public key until the account first sends a
  transaction. Our custodial EVM wallets and operating wallets that have sent
  transactions have exposed public keys; receive-only addresses do not.
- Wallet sign-in signatures (SIWS, SIWE) are not a separate exposure: forging
  one requires the wallet's private key, which already gives the attacker the
  funds.

**What is in place**

- Per-agent spend policy bounds what any compromised path can move: by default
  1 SOL per transaction and 5 SOL per day, reserved under a per-agent lock.
- Owners can rotate an agent's wallet after exporting it (rotate-after-export):
  the platform generates a fresh key and sweeps the balance to it, so a key that
  has been seen is retired.
- The wallet key export file is AES-256-GCM under PBKDF2-SHA256 with 600,000
  iterations, which is quantum-safe at rest.
- The key export channel (ECDH P-256 inside the post-quantum TLS session) is
  deliberately not upgraded: the key it carries already has its public half
  on-chain, so a post-quantum wrapper would not protect it.

**Planned**

- Adopt Solana's post-quantum account mechanism when one is standardized, and
  move custodial agent wallets in batches to new post-quantum accounts. The
  rotate-after-export path is the mechanism we will reuse for the batch move.
- On EVM, follow the same practice Binance describes for its cold wallets:
  hold idle balances only at addresses whose public key has never appeared
  on-chain, and sweep revenue to such an address rather than to a wallet that
  signs routinely.

## 2. Consensus

three.ws runs no blockchain and no consensus. We operate no validators, no
sequencers and no oracles that other parties rely on for finality.

We depend on the consensus of the chains we settle on: Solana, BNB Smart Chain,
Base and Arbitrum One. Their validator and sequencer signatures (Ed25519 on
Solana, secp256k1 or BLS on the EVM chains) are each chain's to migrate. We
track their post-quantum work and will adopt protocol upgrades as they ship.

## 3. Contracts

**Live contracts we own** (addresses and provenance in
[DEPLOYMENTS.md](../../contracts/DEPLOYMENTS.md))

| Contract | Chains | Admin model | Quantum note |
|---|---|---|---|
| `ThreeWSPayments`: x402 pay-per-call USDC receiver | **BNB Smart Chain**, Base, Arbitrum One | Single `owner` with `withdraw`, `setPrice` and `transferOwnership`. Not upgradeable. Holds real USDC; on BSC it is the live payment receiver for Binance-Peg USDC. | The owner is the deployer EOA `0x4022de2D36C334E73C7a108805Cea11C0564f402`, which has sent transactions, so its secp256k1 public key is on-chain. This is our most direct contract-level exposure. |
| `ThreeWSFactory`: CREATE2 deployer | Same three chains | No owner, no admin, no state beyond events. | None: there is no privileged key to take. |

**The $THREE token** is a standard SPL token. Its mint authority and freeze
authority are both revoked (verified on-chain 2026-12-07: `mintAuthority` and
`freezeAuthority` are null), so no key exists that could mint supply or freeze
holders, quantum or otherwise.

**Not deployed** (source and tests only): `AgentPayments`, `GreenfieldVault`,
`WorldMoves`, two Uniswap v4 hooks, and three Solana programs
(`skill_license`, `agent_invocation`, `knock_escrow`). The ERC-8004 identity and
reputation registries we integrate with are the canonical community deployments,
not contracts we administer.

**Design properties relevant to migration**

- Nothing on EVM is upgradeable (invariant `X-1` in the audit README). There is
  no proxy admin key to steal, and a cryptographic change is a redeploy plus a
  migration rather than an in-place upgrade.
- The two Solana programs, once deployed, will be upgradeable by their deploy
  authority; that authority's custody is specified in
  [skill-license/DEPLOYMENT.md](../../contracts/skill-license/DEPLOYMENT.md).

**Planned**

- Transfer ownership of `ThreeWSPayments` on all three chains to a fresh owner
  whose public key has never appeared on-chain, preferably a multisig whose
  signer keys are also fresh, and stop using the deployer EOA for routine
  operations. Revenue withdrawals then go to an unspent address. This is an
  on-chain action that the owner signs.
- Move the owner again to a post-quantum account once BNB Smart Chain, Base and
  Arbitrum support one.

## 4. Bridges

three.ws operates no bridge and does not move user funds across chains. Each
chain's payments settle on that chain.

Bridged assets we accept:

- **Binance-Peg USDC on BNB Smart Chain**, received by `ThreeWSPayments`. Its
  backing and its migration are Binance's.
- Native USDC on Base, Arbitrum and Solana, issued by Circle.

`GreenfieldVault`, a pay-to-unlock marketplace over a BNB Greenfield
cross-chain permission grant, exists in source and has been proven on a local
fork only. It is not deployed.

## 5. Infrastructure

**Transport**

| Surface | Status |
|---|---|
| Public edge (`three.ws`, `www.three.ws`, agent custom domains) on Google's global load balancer | TLS 1.3 negotiates **X25519MLKEM768** (hybrid ML-KEM-768 + X25519). TLS 1.0, 1.1 and CBC suites refused since 2026-12-05 under SSL policy `three-ws-tls` (TLS 1.2 minimum). Last measured 2026-12-05 with `npm run check:tls`. |
| Outbound calls from our API containers | Node 24 with OpenSSL 3.5 offers X25519MLKEM768 first on every TLS connection. Verified against our own edge, OpenAI and Anthropic; other providers get it where they support it. A commit guard refuses any change that moves a container to a runtime without ML-KEM. |
| Outbound calls from GPU workers (3D generation) | **Classical** X25519 or P-256. Their Python TLS links the system OpenSSL 3.0. The data is mostly generated assets that become public; the bearer tokens they present are the real exposure. Fixing this needs base images with OpenSSL 3.5 or newer, rolled out lane by lane with each lane re-measured. |
| Leaf TLS certificate | RSA-2048, Google-managed. A signature, so not harvestable; the move to ML-DSA certificates follows Google's CA. |
| Developer SSH (one devbox; production has no SSH surface) | sntrup761x25519 hybrid key exchange. |
| DNS | DNSSEC with ECDSA P-256 (algorithm 13). Moves when DNSSEC post-quantum algorithms and registry support exist. |

**Data at rest**

AES-256-GCM throughout: custodial wallet keys, provider API keys, OAuth tokens,
webhook secrets. Key derivation uses HKDF-SHA256. Passwords use bcrypt. All
quantum-safe at current parameters.

**Platform signatures**

| What | Status |
|---|---|
| Hosted CLI install scripts | Signed twice: Ed25519 and **ML-DSA-87** (FIPS 204), plus SHA-256 checksums. Live since 2026-12-03. |
| Platform attestations (run receipts, hire attestations, inference receipts, 3D provenance credentials, agent manifests, x402 preflights, vanity grind receipts) | Ed25519 today. An ML-DSA-87 co-signature over the same bytes (`three.ws/pq-cosign/v1`, spec in [../post-quantum.md](../post-quantum.md)) is implemented and tested, and its public key is pinned in the repository and published at `/.well-known/three-ws-pq-keys`. **Production signing is not yet switched on**: the signing seed still has to be bound to the API service, existing records back-filled, and the co-signature then made mandatory. |
| Persona OIDC tokens | ES256 (P-256). Interim step under consideration: ES384, then ML-DSA when relying parties' JOSE libraries accept it. |
| x402 offer receipts and did:web documents | EdDSA (Ed25519). Same path as the attestations. |

**Detection and regression prevention**

- `npm run check:tls` probes the live edge and fails on any legacy protocol, any
  CBC suite, or a TLS 1.3 handshake that does not land on X25519MLKEM768. It
  runs on every production monitoring sweep.
- A pre-commit and pre-push guard refuses any change that weakens post-quantum
  protection: legacy TLS versions, key exchange pinned to classical groups,
  AES-128 or broken ciphers, new classical key establishment, or a runtime
  without ML-KEM. A deliberate exception must carry a written reason and a row
  in the inventory.
- `npm run pq:scan` scans the whole source tree and prints a verdict per
  repository.

## 6. Key management

| Layer | How keys are held |
|---|---|
| Service secrets (operating wallet keys, signing keys, the wallet encryption key) | Google Secret Manager, injected into Cloud Run as secret references, never as plain environment values. |
| Custodial wallet keys in the database | Each sealed with AES-256-GCM. Today the data key derives (HKDF-SHA256) from a service secret. A **Cloud KMS HSM key** (symmetric, 90-day automatic rotation, 120-day destroy hold, data-access audit logging on, decrypt rights limited to named service identities) was created on 2026-12-02. With it, a secret opens only through an IAM-checked, audit-logged call to a key that never leaves Google's HSMs, so a leaked database together with a leaked environment opens nothing. |
| User-held keys | Never stored by us. Wallet sign-in uses the user's own wallet; Privy embedded wallet keys are managed by Privy. |
| Code and release signing | Ed25519 and ML-DSA-87 signing keys for CLI scripts and attestations, held in Secret Manager; public keys pinned in the repository. |

Quantum position: the sealing layer is symmetric (AES-256-GCM, HSM-wrapped
256-bit data keys) and is quantum-safe. The exposure is the asymmetric wallet
keys inside it, covered in section 1.

**Planned**

- Bind the KMS key to every service that reads wallet secrets, switch new writes
  to KMS (`WALLET_KMS_WRITES=all`), and re-seal existing rows. Owners can
  already seal a single agent's keys from the agent wallet's **Key protection**
  tab once the service carries the key.
- Bind the ML-DSA-87 attestation seed, back-fill existing records, then require
  the co-signature (`PQ_COSIGN_REQUIRED=1`).
- Hold the minimum working balance in hot operating wallets and keep reserves at
  addresses whose public keys have not been exposed.

## 7. Third-party dependencies

| Dependency | What we rely on it for | Post-quantum position |
|---|---|---|
| Google Cloud (Cloud Run, global load balancer, Cloud KMS, Secret Manager) | Hosting, TLS termination, key custody | Edge serves hybrid ML-KEM today; KMS and Secret Manager protect secrets with symmetric HSM keys. Certificates follow Google's CA roadmap. |
| Solana | Home chain, $THREE, custodial wallets, x402 settlement | Ed25519 accounts; protocol-level post-quantum migration is the Solana community's. Largest long-term exposure for us and for every Solana project. |
| BNB Smart Chain, Base, Arbitrum One | Additional payment surfaces | secp256k1 accounts; each chain's roadmap. |
| Circle USDC; Binance-Peg USDC | Settlement assets | Issuer-controlled; their key management and migration are the issuers'. |
| Privy | Email and social sign-in, embedded wallets | Embedded wallet keys sit in Privy's key management; we will ask Privy for their post-quantum plan. |
| Coinbase x402 facilitator | Settles Base x402 payments | Vendor-operated; the payment authorization itself is a secp256k1 signature by the payer. Solana settlement runs on our own rail and needs no facilitator. |
| pump.fun programs | $THREE and agent token launches and fee sharing | Solana programs we call but do not administer. |
| Neon (Postgres), Upstash (Redis), Cloudflare R2 (storage) | Data stores | Reached from Node 24, which offers ML-KEM; the data they hold is sealed with AES-256-GCM where it is sensitive. |
| OpenAI, Anthropic and other model providers | Agent reasoning | Verified to negotiate X25519MLKEM768 with our outbound client. |
| Libraries: `@noble/post-quantum` 0.7.1 (ML-DSA-87), `@noble/curves`, `@noble/hashes`, `@solana/web3.js`, `@solana/kit`, `viem`, `ethers`, `jose`, `bcryptjs`, `@x402/*` | Cryptographic primitives and chain clients | Open-source, audited where available, pinned in `package-lock.json`. The post-quantum primitives come from `@noble/post-quantum`; the commit guard keeps new code off classical key establishment. |

## Known gaps, stated plainly

1. `ThreeWSPayments` on BSC, Base and Arbitrum is owned by a deployer EOA whose
   public key is on-chain. Planned fix: ownership transfer to a fresh multisig.
2. Every Solana wallet's public key is its address. This cannot be fixed by
   us alone; we will migrate as soon as Solana offers a post-quantum account.
3. Cloud KMS sealing of custodial keys is built and the HSM key exists, but it
   is not yet active on the production API.
4. The ML-DSA-87 co-signature on attestations is built and its key is
   published, but production signing is not yet switched on.
5. GPU worker outbound TLS is classical.
6. A few signatures we control remain classical with no post-quantum
   replacement deployed yet: Persona OIDC (ES256), x402 receipts and did:web
   (EdDSA), DNSSEC (P-256). The paid 3D model vault wraps content keys to
   buyers' secp256k1 wallet keys and inherits the wallet exposure.

## Roadmap

| Workstream | Status | Target |
|---|---|---|
| Hybrid ML-KEM key exchange on the public edge | Done (2026-12-05) | - |
| ML-KEM on all Node services' outbound TLS | Done (2026-12-04) | - |
| ML-DSA-87 signatures on hosted CLI scripts | Done (2026-12-03) | - |
| Commit guard and source scanner for post-quantum regressions | Done | - |
| ML-DSA-87 co-signature on platform attestations in production | Built; rollout pending | Q4 2026 |
| Cloud KMS HSM sealing of all custodial keys | Built; rollout pending | Q4 2026 to Q1 2027 |
| Rotate `ThreeWSPayments` ownership to fresh, unexposed keys | Planned | Q1 2027 |
| GPU worker base images with ML-KEM-capable OpenSSL | Planned | Q1 2027 |
| Interim P-384 for Persona OIDC and DNSSEC | Evaluating | 2027 |
| Post-quantum wallet accounts on Solana and the EVM chains | Depends on each protocol | When available |

## Where Binance's program could help

- **Migration pilot for custodial agent wallets.** three.ws holds one custodial
  wallet per agent, across Solana and EVM chains. Moving that population to new
  keys (fresh addresses now, post-quantum accounts later) is the kind of live
  key migration the program's pilots are meant to test, and the tooling we build
  for it can be released openly.
- **BNB Smart Chain roadmap.** Guidance on BNB Smart Chain's post-quantum
  account plans, so that `ThreeWSPayments` ownership on BSC can move straight to
  a post-quantum account when one exists.
- **Binance-Peg USDC.** Notice of any change to the Binance-Peg USDC contract or
  its custody that a receiving contract needs to handle.

## Contact

Security contact: security@three.ws. Disclosure policy:
[../security.md](../security.md).
