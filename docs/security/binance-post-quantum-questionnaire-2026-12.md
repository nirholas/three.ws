# Binance Post-Quantum Questionnaire: three.ws response

Our answer to the Binance Alpha / Post-Listing team's *Alpha Post-Quantum
Readiness & Risk Awareness Questionnaire*, sent under their *Advancing Security
Together* plan of 2026-12-05 and due **2026-12-11**. The request itself is saved
in [binance-post-quantum-request-2026-12.md](binance-post-quantum-request-2026-12.md).

| | |
|---|---|
| Project | three.ws |
| Token | $THREE, SPL token on Solana, mint `FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump` |
| Home chain | Solana |
| Other chains | BNB Smart Chain, Base, Arbitrum One (our payment contracts); agent wallets also act on other EVM venues such as Robinhood Chain and Hyperliquid |
| Security contact | security@three.ws |
| Prepared | 2026-12-07 |
| Facts last verified | 2026-12-09 (see [How each fact was verified](#how-each-fact-was-verified)) |

Answers follow the seven areas the questionnaire covers. Each area states what
we use, where quantum risk applies, what is already in place, and what is
planned.

## At a glance

One answer per area, short enough to paste into a form field. Details follow.

| Area | Answer |
|---|---|
| Accounts and wallets | Custodial agent wallets and our operating wallets use Ed25519 (Solana) and secp256k1 (EVM), which are quantum-vulnerable. On Solana, every address is its public key, so only a Solana protocol upgrade closes this. Spend caps limit the damage, and owners can rotate a key to a fresh one today. User sessions are HMAC-signed and passwords use bcrypt, both quantum-safe. |
| Consensus | Not applicable: three.ws runs no blockchain, validators or sequencers. We depend on the consensus of Solana, BNB Smart Chain, Base and Arbitrum. |
| Contracts | No Solana program of ours is deployed. $THREE's mint and freeze authorities are revoked, so no admin key exists. On EVM, one live contract (`ThreeWSPayments`, on BNB Smart Chain, Base and Arbitrum) is owned by an account whose public key is on-chain. We plan to move it to a fresh multisig. |
| Bridges | Not applicable: we operate and integrate no bridge. We accept Binance-Peg USDC on BNB Smart Chain, whose migration is Binance's. |
| Infrastructure | Our public website and API already use hybrid post-quantum key exchange (X25519 combined with ML-KEM-768) on TLS 1.3, and so do outbound calls from our Node services. Install scripts are signed with ML-DSA-87, and every platform attestation carries a required ML-DSA-87 co-signature. Stored data is protected with AES-256-GCM. Commit-time checks block any change that weakens this. Outbound calls from our GPU workers still use classical key exchange. |
| Key management | Secrets live in Google Secret Manager. Custodial keys are encrypted with AES-256-GCM. Since 2026-12-08 the production API also holds a Cloud KMS HSM key for them; on 2026-12-09 every existing custodial key it can open (2,178 values) was re-sealed under it. We do not use MPC or threshold signing. User wallets are never held by us. |
| Third-party dependencies | Google Cloud, Solana and EVM chains and their RPC providers (Helius, Alchemy), USDC issuers, Privy, Coinbase's x402 facilitator for Base, pump.fun, Hyperliquid and Robinhood Chain venues our agents call, and open-source cryptography libraries including `@noble/post-quantum`. |

## What an attacker could record today

The form stresses that "recorded data doesn't" wait for the machine: anything
encrypted today and stored publicly can be decrypted later. Our position:

- **Nothing we put on a ledger is encrypted.** We use no confidential-transfer
  or private-transaction feature on any chain. The memos we attach to
  transactions are plaintext by design, so recording them reveals nothing
  that is not already public.
- **Traffic to three.ws** negotiates hybrid ML-KEM key exchange on TLS 1.3,
  so a recording of it stays confidential as long as ML-KEM holds. Clients
  that cannot do TLS 1.3 fall back to TLS 1.2 with classical X25519, and those
  sessions are exposed. Measured 2026-12-08.
- **GPU worker traffic** (3D generation jobs to and from our workers) uses
  classical X25519. What a recording would eventually expose is mostly assets
  that become public anyway, plus the bearer tokens the workers present.
- **Paid 3D model vault.** Purchased models are stored as AES-256-GCM
  ciphertext on a publicly readable storage provider. Each content key is
  wrapped to the buyer's secp256k1 wallet key. Anyone who can later derive a
  buyer's key from the chain could unwrap that buyer's models. The exposure is
  paid 3D content, not funds or credentials.
- **Sealed wallet drops and key export** (X25519 and P-256 envelopes) carry
  wallet keys whose public halves are already on-chain. Wrapping them with a
  post-quantum scheme would not raise their protection above the wallet's own,
  so we left them as they are, deliberately and on record.

## Threat model

We separate two risks:

- **Harvest now, decrypt later.** This hits anything protected by classical
  key exchange (ECDH, X25519, RSA key transport) that can be recorded today.
  The fix is to change key exchange now, and we have done that on our public
  edge.
- **Signature forgery** (Ed25519, ECDSA). This needs the quantum computer to
  exist at the time of the attack, so it calls for a planned migration rather
  than an emergency fix. The deadline is set by keys whose public half is
  already published: every Solana address, and every EVM account that has sent
  a transaction. An attacker needs nothing more from us to attack those keys,
  so they must be retired or moved before such a machine exists.

Symmetric cryptography and hashes at 256 bits (AES-256, SHA-256 and up, HMAC)
remain adequate. We also plan against a stricter reading of the December 2026
NSA advisory, under which 256-bit elliptic curves could face an earlier
classical attack. Background:
[nsa-pqc-advisory-2026-12.md](nsa-pqc-advisory-2026-12.md).

## 1. Accounts and wallets

**What we use**

| Item | Algorithm | Notes |
|---|---|---|
| Custodial agent wallets, Solana | Ed25519 | One per agent, generated server-side, used for x402 payments and launches. |
| Custodial agent wallets, EVM | secp256k1 ECDSA | One key per agent, used on every EVM chain the agent acts on. |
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
  transaction. Our custodial and operating EVM wallets that have sent
  transactions have exposed public keys; receive-only addresses do not.
- Wallet sign-in signatures (SIWS, SIWE) add no separate exposure: forging one
  requires the wallet's private key, which already gives the attacker the
  funds.

**What is in place**

- A per-agent spend policy bounds what any compromised path can move: by
  default 1 SOL per transaction and 5 SOL per day, reserved under a per-agent
  lock.
- Owners can rotate an agent's wallet after exporting it (rotate-after-export):
  the platform generates a fresh key and sweeps the balance to it, so a key
  that has been seen is retired.
- The wallet key export file is AES-256-GCM under PBKDF2-SHA256 with 600,000
  iterations, which is quantum-safe at rest.

**Planned**

- Adopt Solana's post-quantum account mechanism when one is standardized, and
  move custodial agent wallets to it in batches. Rotate-after-export is the
  mechanism the batch move will reuse.
- On EVM, follow the practice Binance describes for its cold wallets: hold idle
  balances only at addresses whose public key has never appeared on-chain, and
  sweep revenue to such an address rather than to a wallet that signs
  routinely.
- Announce any wallet migration only through three.ws's official channels. A
  migration will never ask a user to send funds, share a recovery phrase or
  hand over a private key, the same commitment Binance makes to its users.

## 2. Consensus

three.ws runs no blockchain and no consensus. We operate no validators, no
sequencers and no oracles that other parties rely on for finality.

We depend on the consensus of the chains we settle on (Solana, BNB Smart Chain,
Base and Arbitrum One) and of the venues our agents trade and launch on
(Hyperliquid, Robinhood Chain). Their validator and sequencer signatures are
each chain's to migrate. We track their post-quantum work and will adopt protocol
upgrades as they ship.

## 3. Contracts

**Solana**

- **$THREE** is a standard SPL token (Token Program). Its mint authority and
  freeze authority are both revoked: no key exists that could mint supply or
  freeze holders, quantum or otherwise.
- We have **no deployed Solana program**. Four programs exist in source with
  reserved program ids (`skill_license`, `agent_invocation`, `knock_escrow`,
  `event_markets_stake`); each id was checked against devnet and mainnet-beta
  and returns no account
  ([SOLANA_DEPLOYMENTS.md](../../contracts/SOLANA_DEPLOYMENTS.md)).
  Once deployed they will be upgradeable by a deploy authority whose custody is
  specified in
  [skill-license/DEPLOYMENT.md](../../contracts/skill-license/DEPLOYMENT.md),
  and that authority will be a key whose public half has not been used
  elsewhere.
- Launches and fee sharing for $THREE run on pump.fun's programs, which we call
  but do not administer.

**EVM** (addresses and provenance in
[DEPLOYMENTS.md](../../contracts/DEPLOYMENTS.md))

| Contract | Chains | Admin model | Quantum note |
|---|---|---|---|
| `ThreeWSPayments`: x402 pay-per-call USDC receiver | BNB Smart Chain (`0x00000000381f09742a30a5a49975514AeC1B72Cc`), Base, Arbitrum One | Single `owner` with `withdraw`, `setPrice` and `transferOwnership`. Not upgradeable. Holds real USDC; on BNB Smart Chain it is the live receiver for Binance-Peg USDC payments. | The owner on all three chains is the deployer EOA `0x4022de2D36C334E73C7a108805Cea11C0564f402`, which has sent transactions on each chain, so its secp256k1 public key is on-chain. Our most direct contract-level exposure. |
| `ThreeWSFactory`: CREATE2 deployer | Same three chains | No owner, no admin, no state beyond events. | None: there is no privileged key to take. |

Nothing on EVM is upgradeable (invariant `X-1` in
[AUDIT-README.md](../../contracts/AUDIT-README.md)). There is no proxy admin key
to steal, and a cryptographic change is a redeploy plus a migration rather than
an in-place upgrade.

Not deployed (source and tests only): `AgentPayments`, `GreenfieldVault`,
`WorldMoves`, two Uniswap v4 hooks, and the Robinhood Portfolios vault
contracts. The ERC-8004 identity and reputation
registries we integrate with are the canonical community deployments, not
contracts we administer.

**Planned**

- Transfer ownership of `ThreeWSPayments` on all three chains to a fresh owner
  whose public key has never appeared on-chain, preferably a multisig whose
  signer keys are also fresh. Retire the deployer EOA from routine use, and
  send revenue withdrawals to an unspent address.
- Move the owner again to a post-quantum account once BNB Smart Chain, Base and
  Arbitrum support one.

## 4. Bridges

three.ws operates no bridge and does not move user funds across chains. Each
chain's payments settle on that chain.

Bridged assets we accept:

- **Binance-Peg USDC on BNB Smart Chain**, received by `ThreeWSPayments`. Its
  backing and its migration are Binance's.
- Native USDC on Solana, Base and Arbitrum, issued by Circle.

`GreenfieldVault`, a pay-to-unlock marketplace over a BNB Greenfield
cross-chain permission grant, exists in source and has only been proven on a
local fork. It is not deployed.

## 5. Infrastructure

**Transport**

| Surface | Status |
|---|---|
| Public edge (`three.ws`, `www.three.ws`, agent custom domains) on Google's global load balancer | TLS 1.3 negotiates **X25519MLKEM768** (hybrid ML-KEM-768 + X25519) with AES-256-GCM. TLS 1.2 remains for older clients, with classical X25519 key exchange. TLS 1.0, TLS 1.1 and CBC suites are refused under SSL policy `three-ws-tls` (TLS 1.2 minimum, AEAD only). Measured 2026-12-08. |
| Outbound calls from our API containers | Node 24 with OpenSSL 3.5 offers X25519MLKEM768 first on every TLS connection. Verified against our own edge, OpenAI and Anthropic; other providers get it where they support it. A commit-time check refuses any change that moves a container to a runtime without ML-KEM. |
| Outbound calls from GPU workers (3D generation) | **Classical** X25519 or P-256, because their Python TLS links the system OpenSSL 3.0. The fix is a base image with OpenSSL 3.5 or newer, rolled out one worker at a time with each re-measured. |
| Leaf TLS certificate | RSA-2048, Google-managed. A signature, so it cannot be harvested; the move to ML-DSA certificates follows Google's CA. |
| Developer SSH (one devbox; production has no SSH surface) | sntrup761x25519 hybrid key exchange. |
| DNS | DNSSEC with ECDSA P-256 (algorithm 13). Moves when DNSSEC post-quantum algorithms and registry support exist. |

**Data at rest**

AES-256-GCM throughout: custodial wallet keys, provider API keys, OAuth tokens,
webhook secrets. Key derivation uses HKDF-SHA256. Passwords use bcrypt. All
quantum-safe at current parameters.

**Platform signatures**

| What | Status |
|---|---|
| Hosted CLI install scripts | Signed twice, with Ed25519 and **ML-DSA-87** (FIPS 204), plus SHA-256 checksums. The live signature on `https://three.ws/cli/install.sh` verifies against the published key `https://three.ws/cli/signing-key-mldsa87.pem` (checked 2026-12-08). |
| Platform attestations (run receipts, hire attestations, inference receipts, 3D provenance credentials, agent manifests, x402 preflights, vanity grind receipts) | Ed25519 today. An ML-DSA-87 co-signature over the same bytes (`three.ws/pq-cosign/v1`, specified at `https://three.ws/docs/post-quantum`) is implemented and tested. Its public key is published at `https://three.ws/.well-known/three-ws-pq-keys`. **Since 2026-12-08 production co-signs every new attestation** with key `mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea`, which that document lists as the signing key. The seed behind the first published key was stored in a Google Cloud project that lost billing on 2026-12-07 and was never used to sign; the document lists it as retired. On 2026-12-08 we also back-filled the co-signature onto 11,997 stored records (run receipts, agent manifests and 3D provenance credentials), checking each against the published key before writing it. **Since 2026-12-09 the co-signature is mandatory** (`"required": true`): our verifiers reject any attestation the platform holds that lacks a valid ML-DSA-87 co-signature. Before switching it on, a check of every stored record the service can read found none that would fail. Vanity receipts and certificates are held only by their buyers, so ones issued before co-signing began cannot be back-filled; for those a co-signature is checked when present. Provenance records held only in our primary object store, which refused our storage credential from 2026-11-14, were out of the first back-fill's reach. The credential was restored on 2026-12-09 and the back-fill rerun the same day co-signed a further 4,090 provenance records, so all 20,734 stored provenance records now carry the co-signature and a full check finds nothing outstanding on any surface. |
| Persona OIDC tokens | ES256 (P-256). Next step under consideration: ES384 in the interim, then ML-DSA once relying parties' JOSE libraries accept it. |
| x402 offer receipts and did:web documents | EdDSA (Ed25519). Same path as the attestations. |

**Detection and regression prevention**

- `npm run check:tls` probes the live edge and fails on any legacy protocol, any
  CBC suite, or a TLS 1.3 handshake that does not land on X25519MLKEM768. It
  runs on every production monitoring sweep.
- A pre-commit and pre-push check refuses any change that weakens post-quantum
  protection: legacy TLS versions, key exchange pinned to classical groups,
  AES-128 or broken ciphers, new classical key establishment, or a runtime
  without ML-KEM. A deliberate exception must carry a written reason and a row
  in the inventory.
- `npm run pq:scan` scans the whole source tree and prints a verdict per
  repository.
- The full inventory is
  [crypto-inventory.md](crypto-inventory.md).

## 6. Key management

| Layer | How keys are held |
|---|---|
| Service secrets (operating wallet keys, signing keys, the wallet encryption key) | Google Secret Manager, injected into Cloud Run as secret references, never as plain environment values. |
| Custodial wallet keys in the database | Each sealed with AES-256-GCM under a data key derived (HKDF-SHA256) from a service secret. Wrapping each data key with a **Cloud KMS HSM key** (symmetric, 90-day automatic rotation, 120-day destroy hold, data-access audit logging on, decrypt rights limited to named identities) is built and shipped in code. That key (`secret-box`) was created in the production project on 2026-12-08, replacing one made on 2026-12-02 in a Google Cloud project that lost billing on 2026-12-07; no custodial record was ever sealed under the earlier key, so nothing is lost. The production API has held it since 2026-12-08, and on 2026-12-09 every existing agent wallet, master wallet and connected-home credential it can open was re-sealed under it: 2,178 values (1,463 agent Solana keys, 694 agent EVM keys, 14 master wallet keys, 7 home tokens), each opened again under the HSM key alone and checked against its wallet's address before the row was written, with no failure. Our payment-rail wallets (14,208) stay on the service key on purpose: they already carry a second copy under a Cloud KMS key, and their key-history table is append-only, so re-sealing them would leave a service-key copy in the history and still be open to a leaked database plus a leaked environment; that needs a history redesign first. New keys are sealed under the service key until we switch new writes to the HSM, which is rare now that accounts opened since 2026-12-02 cannot get a platform-held wallet. For a key sealed under the HSM, a secret opens only through an IAM-checked, audit-logged call to a key that never leaves Google's HSMs, so a leaked database together with a leaked environment opens nothing. |
| Payment-rail wallets | Each key is stored twice: sealed under the service key, and wrapped by a separate Cloud KMS key (software protection) in the production project. On 2026-12-08 every KMS copy (14,208 wallets) was rebuilt under the production project's key from its verified primary, because the earlier key sat in the project that lost billing, and a full audit the same day opened all 14,208 copies to their addresses. A daily job re-proves the copies checked longest ago (2,000 per table a day), so every copy is re-proven at least once a week. |
| Premium vanity-address inventory | Unsold vanity keys are wrapped by a Cloud KMS key (software protection) only. 404 unsold keys were wrapped under the key in the project that lost billing, so they cannot be opened or sold until that project's billing is restored. The sale flow opens a key before it takes payment, so no buyer is charged for one, and the storefront stops listing them with the next deploy. No customer funds are involved: these are unsold, unfunded addresses. |
| Signing model | Single-key signing per wallet. We use no MPC or threshold signatures. |
| User-held keys | Never stored by us. Wallet sign-in uses the user's own wallet; Privy embedded wallet keys are managed by Privy. |
| Code and release signing | Ed25519 and ML-DSA-87 keys sign the CLI scripts and are held outside the repository. The ML-DSA-87 attestation seed is in Secret Manager. Public keys are pinned in the repository and published on three.ws. |

Quantum position: the sealing layer is symmetric (AES-256-GCM, with 256-bit
data keys that the HSM will wrap) and is quantum-safe. The exposure is the
asymmetric wallet keys inside it, covered in section 1.

**Planned**

- Give the production HSM key to the remaining service that reads wallet
  secrets (on its next rollout), seal all new writes under it
  (`WALLET_KMS_WRITES=all`), and redesign the payment-rail key history so
  those wallets can move to the HSM without leaving a service-key copy
  behind. Existing agent, master and home keys moved on 2026-12-09.
- Keep only a minimum working balance in hot operating wallets, and hold
  reserves at addresses whose public keys have not been exposed.

## 7. Third-party dependencies

| Dependency | What we rely on it for | Post-quantum position |
|---|---|---|
| Google Cloud (Cloud Run, global load balancer, Cloud KMS, Secret Manager) | Hosting, TLS termination, key custody | The edge serves hybrid ML-KEM today. KMS and Secret Manager protect secrets with symmetric 256-bit keys, which are quantum-safe. Certificates follow Google's CA roadmap. |
| Solana | Home chain, $THREE, custodial wallets, x402 settlement | Ed25519 accounts; the protocol-level migration belongs to the Solana community. Our largest long-term exposure, as it is for every Solana project. |
| BNB Smart Chain, Base, Arbitrum One | Additional payment surfaces | secp256k1 accounts; each chain's roadmap. |
| Hyperliquid; Robinhood Chain | Agent trading through scoped API wallets; paired-coin launches through a launchpad contract we call but do not administer | secp256k1 accounts; each venue's roadmap. |
| Helius and Alchemy | Solana and EVM RPC | Reached from Node 24, which offers ML-KEM. An RPC provider sees signed transactions, which are public once broadcast; it never sees a key. |
| Circle USDC; Binance-Peg USDC | Settlement assets | Issuer-controlled; each issuer owns its key management and migration. |
| Privy | Email and social sign-in, embedded wallets | Embedded wallet keys sit in Privy's key management; we will ask Privy for its post-quantum plan. |
| Coinbase x402 facilitator | Settles Base x402 payments | Vendor-operated. The payment authorization itself is a secp256k1 signature by the payer. Solana x402 payments settle through our own facilitator. |
| pump.fun programs | $THREE and agent token launches, fee sharing | Solana programs we call but do not administer. |
| Neon (Postgres), Upstash (Redis), Cloudflare R2 (object storage) | Data stores | Reached from Node 24, which offers ML-KEM. Sensitive data they hold is sealed with AES-256-GCM first. |
| OpenAI, Anthropic and other model providers | Agent reasoning | Verified to negotiate X25519MLKEM768 with our outbound client. |
| Libraries: `@noble/post-quantum` 0.7.1 (ML-DSA-87), `@noble/curves`, `@noble/hashes`, `@solana/web3.js`, `@solana/kit`, `viem`, `ethers`, `jose`, `bcryptjs`, `@x402/*` | Cryptographic primitives and chain clients | Open source and pinned in `package-lock.json`. The post-quantum primitives come from `@noble/post-quantum`; the commit-time check keeps new code off classical key establishment. |

## Known gaps, stated plainly

1. `ThreeWSPayments` on BNB Smart Chain, Base and Arbitrum is owned by a
   deployer EOA whose public key is on-chain. Planned fix: transfer ownership
   to a fresh multisig.
2. Every Solana wallet's public key is its address. We cannot fix this alone;
   we will migrate as soon as Solana offers a post-quantum account.
3. Existing agent, master and home keys were re-sealed under the Cloud KMS
   HSM key on 2026-12-09, but payment-rail wallets stay on the service key
   (with a second copy under Cloud KMS) until their key history is
   redesigned, and new writes go to the HSM only when an owner asks.
4. Production co-signs new attestations with ML-DSA-87 since 2026-12-08,
   11,997 stored records were back-filled the same day, and the co-signature
   has been required since 2026-12-09. The provenance records that only our
   primary object store held were back-filled on 2026-12-09 once its
   credential was restored. The remaining gap is records the platform does
   not hold: vanity receipts and certificates issued to buyers before
   co-signing began carry Ed25519 only.
5. Outbound TLS from the GPU workers is classical, as is the TLS 1.2 fallback
   on the public edge.
6. Some signatures we control are still classical: Persona OIDC (ES256), x402
   receipts and did:web (EdDSA), DNSSEC (P-256). The paid 3D model vault wraps
   content keys to buyers' secp256k1 wallet keys and inherits the wallet
   exposure.

## Roadmap

| Workstream | Status | Target |
|---|---|---|
| Hybrid ML-KEM key exchange on the public edge | Done (2026-12-05) | - |
| ML-KEM on all Node services' outbound TLS | Done (2026-12-04) | - |
| ML-DSA-87 signatures on hosted CLI scripts | Done (2026-12-03) | - |
| Commit-time checks and source scanner for post-quantum regressions | Done | - |
| ML-DSA-87 co-signature on platform attestations in production | Co-signed and 11,997 stored records back-filled 2026-12-08; required since 2026-12-09; remaining 4,090 provenance records back-filled 2026-12-09, nothing outstanding | Done (2026-12-09) |
| Cloud KMS HSM sealing of all custodial keys | HSM key live on the production API since 2026-12-08; 2,178 existing agent, master and home keys re-sealed 2026-12-09; payment-rail wallets and new writes follow | Q1 2027 |
| Rotate `ThreeWSPayments` ownership to fresh, unexposed keys | Planned | Q1 2027 |
| GPU worker base images with ML-KEM-capable OpenSSL | Planned | Q1 2027 |
| Interim P-384 for Persona OIDC and DNSSEC | Evaluating | 2027 |
| Post-quantum wallet accounts on Solana and the EVM chains | Depends on each protocol | When available |

## Where Binance's program could help

- **Migration pilot for custodial agent wallets.** three.ws holds one custodial
  wallet per agent, on Solana and on EVM chains. Moving that population to new
  keys (fresh addresses now, post-quantum accounts later) is the kind of live
  key migration the program's pilots exist to test, and the tooling we build
  for it can be released as open source.
- **BNB Smart Chain roadmap.** Guidance on BNB Smart Chain's post-quantum
  account plans, so that `ThreeWSPayments` ownership on BNB Smart Chain can move
  straight to a post-quantum account when one exists.
- **Binance-Peg USDC.** Notice of any change to the Binance-Peg USDC contract or
  its custody that a receiving contract needs to handle.

## How each fact was verified

| Fact | How | Date |
|---|---|---|
| Edge TLS: X25519MLKEM768 on TLS 1.3, TLS 1.2 floor, no CBC | `npm run check:tls` against `three.ws` and `www.three.ws` (both PASS) | 2026-12-08 |
| `ThreeWSPayments` owner and its exposed public key | `owner()` read on each chain returns `0x4022de2D36C334E73C7a108805Cea11C0564f402`; that account's nonce is 8 on BNB Smart Chain, 8 on Base and 7 on Arbitrum | 2026-12-08 |
| $THREE authorities | `getAccountInfo` on the mint: `mintAuthority` and `freezeAuthority` are null | 2026-12-08 |
| No Solana program deployed | Each reserved program id returns no account on devnet or mainnet-beta ([SOLANA_DEPLOYMENTS.md](../../contracts/SOLANA_DEPLOYMENTS.md)) | 2026-11-06 |
| ML-DSA-87 CLI signature | Downloaded `install.sh`, its `.sig.mldsa87` and the published key from three.ws; verified with Node 24 (`crypto.verify`, ml-dsa-87); a one-byte change fails | 2026-12-08 |
| Attestation co-signature live and required | `npm run pq:attest-key -- require --apply` first re-verified every stored record the service can read under a required co-signature (nothing outstanding), then set `PQ_COSIGN_REQUIRED=1` on the production API; `/.well-known/three-ws-pq-keys` on the serving revision names `mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea` as the signing key and reports `"required": true` | 2026-12-09 |
| Attestation back-fill | `npm run pq:backfill -- --prod-env --apply` co-signed 5,079 run receipts, 8 agent manifests and 6,910 provenance credentials, verifying each under the committed key list before writing; a second dry run afterwards finds nothing outstanding among the records it can reach | 2026-12-08 |
| Attestation back-fill, primary object store | After the storage credential was restored, the same command co-signed 4,090 further provenance records; `npm run pq:backfill -- --prod-env --check` afterwards reports every surface at 0 outstanding (20,734 provenance records already co-signed, 1 superseded manifest skipped) | 2026-12-09 |
| HSM key on the production API | The production API service carries `WALLET_KMS_KEY` naming HSM key `wallet-custody/secret-box` in the production project (created 2026-12-08, 90-day rotation, 120-day destroy hold, KMS data-access audit logs on) in opt-in write mode; its runtime identity holds encrypt and decrypt on that key | 2026-12-08 |
| HSM seal and open, end to end | A throwaway Solana keypair was sealed under the production HSM key with the service's own sealing code (`kms1:` envelope), opened again through Cloud KMS to the same address, and signed a message that verified; the wallet health check seals and opens a canary through the key in production; `GET /api/agents/:id/solana/key-protection` reports `available: true, mode: opt-in`; a SQL count shows the newest agent wallet, created 2026-12-09, still sealed `v2:` under the service key, as opt-in mode intends | 2026-12-09 |
| Custodial re-seal | `scripts/reseal-custodial-wallets.mjs --apply --hold-mismatched`, one table at a time, re-sealed 2,178 values under the production HSM key: each new envelope was opened under the HSM key alone and its secret checked against the stored wallet address before a compare-and-swap write, with a KMS-sealed backup row per value; 0 failed. A second dry run afterwards reports nothing left to re-seal outside the payment-rail tables, and the production runtime's custody panel (`GET /api/ops/payment-outcomes`) opens the same wallets it opened before | 2026-12-09 |
| Payment-rail wallet copies | A SQL count by key name shows all 14,208 KMS copies under the production project's key and none under the earlier one; each was rebuilt only after its primary decrypted to the wallet's address, and `npm run x402:wallet-custody -- --prod-env --limit 20000` then opened every copy to its address (14,208 ok, 0 failed) | 2026-12-08 |
| Attestation seed | Secret Manager `pq-attest-seed` version 1 in the production project, created 2026-12-08, public key `mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea` pinned in `data/pq-attest-keys.json`; `npm run pq:attest-key -- status` reports the next step | 2026-12-08 |
| Secrets held as references | Every key-bearing variable on the production API service is a Secret Manager reference | 2026-12-07 |

Supporting documents in this repository:
[crypto-inventory.md](crypto-inventory.md),
[nsa-pqc-advisory-2026-12.md](nsa-pqc-advisory-2026-12.md),
[../post-quantum.md](../post-quantum.md),
[../ops/wallet-kms.md](../ops/wallet-kms.md),
[../ops/gcp-project-migration.md](../ops/gcp-project-migration.md),
[../../contracts/SOLANA_DEPLOYMENTS.md](../../contracts/SOLANA_DEPLOYMENTS.md),
[../../contracts/AUDIT-README.md](../../contracts/AUDIT-README.md),
[../../contracts/DEPLOYMENTS.md](../../contracts/DEPLOYMENTS.md).

## Contact

Security contact: security@three.ws. Disclosure policy:
[../security.md](../security.md).
