# Cryptographic inventory and post-quantum position

Last measured: 2026-12-05. Re-measure the edge with `npm run check:tls`, DNS with `npm run check:dns`, and the source tree with `npm run pq:scan`.

This is step 1 ("inventory where cryptography is currently used") of the NSA
cybersecurity advisory *Immediate Actions to Push Toward Post-Quantum*
(PP-26-4956, December 2026) applied to three.ws. three.ws is not a National
Security System, so CNSA 2.0 is the reference point, not a binding requirement.
What matters for us is the advisory's threat model:

- **Harvest now, decrypt later.** Anything protected by classical key
  establishment (ECDH, X25519, RSA key transport) and recorded today can be
  decrypted once a cryptographically relevant quantum computer exists. This is
  the urgent class: it is fixed by changing key exchange *now*.
- **Signatures** (Ed25519, ECDSA, RSA) can only be forged by an attacker who
  already has that computer. They are not exposed retroactively, so they are a
  planned migration, not an emergency.
- **Symmetric crypto and hashes** at 256 bits (AES-256, SHA-256 and up, HMAC)
  stay safe; Grover's algorithm halves their effective strength, which leaves
  128 bits.

The model above assumes a quantum attacker. Some cryptographers read the
advisory as pointing to a classical attack on 256-bit curves (P-256, X25519,
Ed25519), which would make the signature rows near-term rather than planned.
Sources, readings and the gap list under that stricter reading:
[nsa-pqc-advisory-2026-12.md](nsa-pqc-advisory-2026-12.md).

The partner-facing summary of this inventory, written for the Binance
Post-Quantum Questionnaire (December 2026):
[binance-post-quantum-questionnaire-2026-12.md](binance-post-quantum-questionnaire-2026-12.md).

Machine-readable form of this inventory (CycloneDX 1.6 CBOM, 60 cryptographic
assets, built from the code and live probes on 2026-12-10):
[cbom-2026-12.cdx.json](cbom-2026-12.cdx.json).

## 1. Transport (TLS)

| Surface | Key exchange | Ciphers | Status |
|---|---|---|---|
| Public edge: `three.ws`, `www.three.ws`, agent custom domains (Google global external LB, `three-ws-https-proxy`) | **X25519MLKEM768** hybrid (ML-KEM-768 + X25519) on TLS 1.3, served by Google Front End; X25519 / P-256 / P-384 classical fallback | TLS 1.3 AES-256-GCM. TLS 1.2 ECDHE + AES-GCM / ChaCha20 | Post-quantum key exchange is live. Legacy protocols removed on 2026-12-05: `scripts/gcp/tls-policy.sh` attached policy `three-ws-tls` (RESTRICTED, TLS 1.2 minimum) to the proxy (then in project `three-ws`; since 2026-12-07 the proxy serves from `aerial-vehicle-466722-p5`, where `npm run check:tls` passed again on 2026-12-08), and `npm run check:tls` passes for both hosts (TLS 1.0, 1.1 and CBC-only offers refused; TLS 1.3 lands on X25519MLKEM768). Before that the proxy had no policy and served Google's COMPATIBLE default. Runbook: [gcp-production.md](../ops/gcp-production.md#tls-policy). |
| Outbound from Cloud Run (Neon, Upstash, R2, OpenAI, Anthropic, Solana RPC, every `fetch`) | Node 24 with OpenSSL 3.5.9 offers **X25519MLKEM768** first by default | Provider's choice | Post-quantum wherever the provider supports it (verified against OpenAI, Anthropic and our own edge). No code change needed; keep the `node:24-slim` base image current. |
| Outbound from Node side services and containers | ML-KEM needs Node's bundled OpenSSL 3.5: **Node 22.20+, 24.5+ and 25+**. Node 20, 23, 22.19 and older, and 24.4 and older bundle OpenSSL 3.0 and offer classical groups only. Official `node:` images link their own OpenSSL, so the Debian or Alpine release underneath does not matter. | Provider's choice | Measured 2026-12-04. The last four Node 20 containers (`robinhood/hood-launcher`, `services/liquidation-collector`, `services/pump-claims`, `services/pump-graduations`) moved to Node 24 that day; each picks it up on its next deploy. Playwright images from v1.60 bundle Node 24 with OpenSSL 3.5 (their Ubuntu OpenSSL 3.0 is used only by apt and curl). `check:rules` refuses a commit that moves a container back. |
| Outbound from GPU workers (27 images under `workers/` on CUDA `ubuntu22.04` / `ubuntu24.04` bases, counted 2026-12-05) | Python's `ssl` links the system OpenSSL 3.0, so classical X25519 / P-256 only | Provider's choice | **Classical.** Someone who records these sessions and later breaks X25519 can read job inputs, generated assets and any bearer token a worker presents. The assets end up public anyway; the tokens are the real exposure. Not changed: they include the self-hosted TRELLIS lane (`workers/model-trellis`), which is protected ([forge-protected-lanes.md](../ops/forge-protected-lanes.md)), and the fix is a base image whose OpenSSL is 3.5 or newer, which needs each lane re-measured after the swap. Inbound to these workers terminates on Google's front end, which is post-quantum. |
| Leaf certificate | RSA-2048, SHA-256, Google Trust Services (Google-managed) | - | A signature, so not harvestable. Google-managed certs do not let us pick the key type; the move to ML-DSA certificates comes with Google's CA. Watch, no action. The public scorecard at ismywebsitepostquantum.vercel.app rates three.ws 90/100 (A) on 2026-12-10: traffic 60/60 (X25519MLKEM768), certificates 30/40 only because of this RSA-2048 leaf. Reaching 40/40 would need a self-managed RSA-3072 or P-384 certificate with our own ACME renewal. Google Trust Services' ECDSA issuer is the P-256 `WE1`, so a P-384 leaf would have to come from Let's Encrypt (P-384 `E7`/`E8`). It is declined for now: P-384 falls to Shor just as RSA-2048 does, and a certificate signature cannot be recorded now and broken later. |

| Devbox editor: code-server behind Caddy on `code.<ip-dashes>.sslip.io` (VM `devbox`, project `three-ws`) | **X25519MLKEM768** on TLS 1.3 (Caddy 2.11.9, Go crypto/tls default) | TLS 1.3 AES-GCM / ChaCha20 | Was classical X25519 only until 2026-12-03: Ubuntu 24.04's `caddy` package is 2.6.2, which predates ML-KEM. Upgraded to the official Caddy apt repo (`/etc/apt/sources.list.d/caddy-stable.list`). This session carries the terminal, env files and keys, so it is the most harvest-worthy channel we own. |

CNSA 2.0 names ML-KEM-1024 (`SecP384r1MLKEM1024`). Google Front End does not
offer it yet (probe refused it on 2026-12-03, the same as `www.google.com`);
ML-KEM-768 hybrid is the strongest group any public endpoint we depend on serves.

Check the devbox editor's group from the VM (Node 24 reports the negotiated group):

```sh
node -e 'const t=require("tls"),h=require("fs").readFileSync("/etc/devbox-host","utf8").trim(),s=t.connect({host:h,port:443,servername:h},()=>{console.log(s.getEphemeralKeyInfo().name);s.end()})'
```

### SSH

Production has no SSH surface: Cloud Run takes no shell logins. The devbox is
the only SSH server we run.

| Surface | Key exchange | Host / user keys | Status |
|---|---|---|---|
| Devbox `sshd` (OpenSSH 9.6p1, Ubuntu 24.04) | **sntrup761x25519-sha512** hybrid (Streamlined NTRU Prime + X25519), OpenSSH's default; classical curve25519 / ECDH / DH fallbacks still offered | Host key Ed25519; logins use the RSA key `gcloud compute ssh` generates | Post-quantum key exchange for every modern client (verified 2026-12-03 with `ssh -v localhost exit`). `mlkem768x25519-sha256` needs OpenSSH 9.9 and `ssh-mldsa44-ed25519` keys need 10.6; neither ships in an Ubuntu LTS yet. Classical fallbacks stay on so browser SSH and older clients can still reach the box; dropping them is a one-line `KexAlgorithms` change once every client is known to speak sntrup761. Signatures are not harvestable, so the Ed25519/RSA keys move to ML-DSA when the distro ships 10.6. |

## 2. Data at rest

| What | Construction | Where | Status |
|---|---|---|---|
| Custodial agent wallet keys | AES-256-GCM data key, wrapped by Cloud KMS (HSM) when `WALLET_KMS_KEY` is set; otherwise AES-256-GCM under an HKDF-SHA256 key from `WALLET_ENCRYPTION_KEY` | `api/_lib/secret-box.js`, `api/_lib/kms-envelope.js`, [wallet-kms.md](../ops/wallet-kms.md) | Quantum-safe (symmetric 256-bit). `three-ws-api` has carried `WALLET_KMS_KEY` (HSM key `wallet-custody/secret-box` in `aerial-vehicle-466722-p5`) in opt-in write mode since 2026-12-08. `scripts/reseal-custodial-wallets.mjs --apply --hold-mismatched` moved every existing agent, master and Home value production can open under it on 2026-12-09 (2,178: 1,463 agent Solana, 694 agent EVM, 14 master, 7 Home tokens; 0 failed). The x402 ring and fresh wallets (14,208) stay on the env key on purpose, because the append-only `x402_wallet_key_history` would keep an env-key copy of each; new writes stay on the env key until `WALLET_KMS_WRITES=all` ([wallet-kms.md](../ops/wallet-kms.md) step 5). x402 rail wallets keep a second copy under the software key `x402-wallet-custody/wallet-backup`, rebuilt under the `aerial-vehicle-466722-p5` key from verified primaries on 2026-12-08. |
| Provider API keys, GitHub / VRoid tokens, webhook secrets, companion data | AES-256-GCM, HKDF-SHA256 key derivation | `api/_lib/provider-keys.js`, `github-token.js`, `vroid/token-crypto.js`, `webhook-auth.js`, `companion/crypto.js` | Quantum-safe. |
| Wallet key export file | AES-256-GCM under PBKDF2-SHA256 (600,000 iterations) from a passphrase typed in the page | `src/wallet/export.js` | Quantum-safe. |
| `encrypted-ipfs` agent memory | AES-256-GCM with a caller-supplied key (`src/memory/crypto.js`, `src/memory/index.js`) | No client flow encrypts or pins a bundle yet, so nothing is exposed. The wallet-signature key derivation (HKDF over the signature of `agent-3d:memory:v1:<agentId>`) was removed on 2026-12-03: the signature is deterministic, so whoever later recovers the wallet key from its on-chain public key could rebuild the AES key and read every bundle on public IPFS. `<agent-3d>` boots an `encrypted-ipfs` agent with `local` memory (it never holds the owner's key; before the fix it failed to boot). When the flow is built: a random per-bundle key wrapped for the owner with ML-KEM-768 or a passphrase, `v2` prefix. |
| Passwords | bcrypt | `api/auth` | Quantum-safe. |
| Static admin keys | scrypt, 16-byte random salt, 32-byte output (`scrypt$<salt>$<hash>`) | `api/_lib/admin-key-hash.js` | Quantum-safe. |

## 3. Sessions, tokens and webhooks

| What | Algorithm | Status |
|---|---|---|
| Session and API JWTs | HS256 (HMAC-SHA256) | Symmetric, quantum-safe. |
| Persona OIDC tokens | ES256 (P-256) when `PERSONA_JWKS_PRIVATE_KEY_PEM` is set | Signature. Migrate to ML-DSA when relying parties' JOSE libraries accept it. |
| x402 offer receipts, did:web | Receipts and offers are EIP-712 over secp256k1 by default (`OFFER_RECEIPT_FORMAT=eip712`), or a JWS (EdDSA, ES256, ES384, ES512) with `OFFER_RECEIPT_FORMAT=jws`. The did:web document (`api/x402/did.js`) lists the classical key | Classical signatures stay on the wire, and the platform co-signs the receipts it **stores** with **ML-DSA-87** under purpose `x402-receipt` (`src/shared/x402-receipt-pq.js`, `api/_lib/x402/offer-receipt-pq.js`), served by `/api/x402/my-receipts` and checked by `/api/x402/verify-receipt`. The 4,627-byte signature (about 6.2 KB as base64url) does not fit the `X-PAYMENT-RESPONSE` header the production load balancer would pass, so the buyer's wire receipt stays classical-only and the purpose is checked-when-present (`notRequiredFor`). Offers live at most 300 s in the 402 body and are never stored, so they stay classical-only. The ML-DSA-87 keys, active and retired, are published in the did:web document as `JsonWebKey2020` methods (`kty: AKP`, `alg: ML-DSA-87`) with a `ThreeWsPqCosign` service pointing at `/.well-known/three-ws-pq-keys`; `npm run pq:backfill` co-signs stored receipts through the advisory `x402-receipts` surface (outstanding rows there do not fail `--check`). Live once the next deploy ships and the backfill runs. |
| GCP service-account JWT assertions | RS256 (Google's requirement) | Google-controlled. |
| Google sign-in ID tokens (`api/_lib/identities.js`) | RS256, verified against Google's JWKS | Google-controlled. |
| Privy access tokens (`api/_lib/auth.js`, only when `PRIVY_APP_ID` is set) | The algorithm of Privy's JWKS key (ES256), verified with `jose` | Vendor-controlled. |
| APNs provider tokens | ES256 (Apple's requirement) | Apple-controlled. |
| TOTP (MFA) | HMAC-SHA1 (RFC 6238 default; authenticator apps expect it) | HMAC-SHA1 is not broken as a MAC; interoperability requirement. |
| Twilio voice webhooks | HMAC-SHA1 (Twilio's scheme) | Vendor-controlled. |
| Outbound webhooks | HMAC-SHA256 | Quantum-safe. |
| SAML assertions | IdP's signature (RSA-SHA256 typical) | IdP-controlled. |

## 4. Wallets and chains (not ours to change)

| What | Algorithm | Exposure |
|---|---|---|
| Solana wallets, SIWS sign-in (`api/_lib/siws.js`) | Ed25519 | **The largest long-term exposure, and chain-level.** A Solana address is the public key, so a quantum attacker could derive any wallet's private key from its address. Only a Solana protocol change fixes this. Track Solana's post-quantum work (Winternitz vaults, signature-scheme proposals). |
| BIP-39 mnemonic to seed (`src/solana/vanity/mnemonic.js`) | PBKDF2-HMAC-SHA512, 2048 iterations (fixed by BIP-39) | Hash-based; not a quantum target. The iteration count is the standard's, so it cannot be raised without breaking wallet compatibility. |
| EVM wallets, SIWE sign-in | secp256k1 ECDSA | Same, once an address has sent a transaction (its public key is then on-chain). |
| Private-key export seal (`api/_lib/custody/export-seal.js`) | ECDH P-256 + HKDF-SHA256 + AES-256-GCM, inside the post-quantum TLS session | Deliberately **not** upgraded: it carries a Solana or EVM key whose public half is already on-chain, so post-quantum wrapping would not protect it from a quantum attacker. |
| Vanity wallet sealed delivery (`src/solana/vanity/sealed-envelope.js`, `solana-agent-sdk/src/vanity/sealed.ts`) | X25519 + HKDF-SHA256 + AES-256-GCM | Same reasoning as the export seal. |
| Sealed wallet drops (`src/solana/vanity/drop-protocol.js`, `api/_lib/sealed-drop-store.js`) | The vanity sealed envelope, to the recipient's X25519 key or to a throwaway claim key carried in the link | Same reasoning: the sealed payload is a wallet secret whose address is public. |
| Paid 3D vault key wrap (`api/vault/unlock.js`, `src/vault.js`, wire format `specs/vault-manifest.md`) | AES-256-GCM per object; the content key is wrapped to the buyer's EVM wallet key with secp256k1 ECIES (ECDH + HKDF-SHA256 + AES-256-GCM) | **Classical, and the one row here whose payload is not a wallet key.** The ciphertext and the wrapped keys sit on a public storage provider, so a quantum attacker who derives a buyer's key from the chain can unwrap that buyer's models. Wrapping to an ML-KEM key would not help while access is defined by the wallet key: it needs buyers to hold an ML-KEM key, which wallets do not offer. The exposure is paid 3D models, not money or credentials. |

Every classical key-establishment line in these rows carries a `pq-allow:` comment pointing here, so the commit guard and `npm run pq:scan` treat them as decided rather than as regressions.

## 5. Software distribution and integrity

| What | Algorithm | Status |
|---|---|---|
| Hosted CLI scripts (`public/cli/*.sh`) | Two independent detached signatures, Ed25519 (`.sig`) and **ML-DSA-87** (`.sig.mldsa87`, FIPS 204), plus SHA-256 checksums (`scripts/sign-cli-scripts.mjs`) | CNSA 2.0 software-signing algorithm in place since 2026-12-03. `npm run check:cli-scripts` requires both signatures while `public/cli/signing-key-mldsa87.pem` is committed. Verified with Node and with the OpenSSL 3.5.10 CLI. The ML-DSA-87 private key belongs in Secret Manager as `THREE_WS_CLI_SIGNING_KEY_MLDSA87`, beside the Ed25519 one. |
| Platform attestations: run receipts, hire attestations, inference receipts, 3D provenance credentials, agent manifests, x402 preflights, vanity verifiable-grind receipts, proof-of-grind certificates (since 2026-12-04) and stored x402 receipts (`x402-receipt`, since 2026-12-10) | Ed25519, plus an **ML-DSA-87** co-signature over the same bytes (`three.ws/pq-cosign/v1`: `src/shared/pq-cosign.js`, `api/_lib/pq-attester.js`) | Code in place since 2026-12-03. The first key, `mldsa87:bc2f71734de2e61d0097889b2091ba5e` (created 2026-12-05), was stranded in project `three-ws` when its billing ended on 2026-12-07 and never signed anything; it is retired. Its replacement, `mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea`, is Secret Manager `pq-attest-seed` version 1 in `aerial-vehicle-466722-p5` (created 2026-12-08) and pinned in the key list. Since 2026-12-08 the live server publishes it as the signing key and `three-ws-api` reads its seed, so every new attestation is co-signed. `npm run pq:backfill -- --prod-env --apply` co-signed 11,997 stored records the same day (5,079 run receipts, 8 manifests, 6,910 provenance credentials). `PQ_COSIGN_REQUIRED=1` has been on `three-ws-api` since 2026-12-09 (set by `npm run pq:attest-key -- require --apply` after it found nothing outstanding), so the live key list reports `required: true` and verifiers reject a platform-held attestation without a valid co-signature; buyer-held vanity receipts and certificates stay checked-when-present (`notRequiredFor`, scoped in 55484a3372), as do x402 receipts, whose wire copy the buyer already holds. The key list also publishes `purposes` (every platform purpose) and `operatorPurposes` (`node-register`, `node-result`, which are signed by operators' own keys, never by this one). Provenance objects held only in R2, which refused every credential from 2026-11-14, were out of that first back-fill's reach; after the R2 token was replaced on 2026-12-09 the rerun co-signed 4,090 more, and `npm run pq:backfill -- --prod-env --check` now reports 0 outstanding on every surface (20,734 provenance records co-signed). Public keys pinned in `data/pq-attest-keys.json` and served at `/.well-known/three-ws-pq-keys`. Spec: [post-quantum.md](../post-quantum.md). |
| Node-operator work receipts and registration (`packages/node-operator/src/signing.js`, `src/pq-identity.js`) | Ed25519 (tweetnacl), one key per operator node, held on the operator's own machine, plus an **ML-DSA-87** key the operator package generates itself (`node-identity.pq.json` beside the identity file, mode 0600, or `OPERATOR_PQ_SEED`) | Co-signed by the node, not the platform (the platform attester cannot vouch for work it did not do). Purposes `node-register` (proof of possession, with an ed25519 vouch for the key) and `node-result` (detached co-signature over the receipt payload), issuer the node's base58 key. The platform pins a node's first ML-DSA-87 key (`inference_nodes.pq_kid`, `pq_public_key`) and from then on **requires** a valid co-signature under that key on every receipt (`api/_lib/inference-nodes.js`, `api/nodes/register.js`, `api/nodes/jobs/[id]/result.js`); nodes with no registered key verify as before. Trust on first use, no rotation yet (`409 pq_key_mismatch`). Takes effect per node as operators upgrade and re-register after the next deploy. |
| Desktop app (`apps/desktop`) | Windows Authenticode, Apple notarization, electron-updater SHA-512 artifact hashes | Signature algorithms are set by the platform vendors. |
| Third-party script pins | Subresource Integrity hashes (`npm run check:sri-pins`) | Hash-based, quantum-safe. |

## 6. Non-security hashes (listed so nobody "fixes" them)

MD5 is used only for the `Content-MD5` upload checksum GCS and S3 require
(`firehose-archive.js`, `db-archive.js`). SHA-1 is used only for cache keys,
de-duplication and git blob ids. None of these protect anything.

## 7. DNS and mail authentication

| What | Algorithm or control | Status |
|---|---|---|
| DNSSEC for `three.ws` (Namecheap-signed, DS at `.ws`) | ECDSA P-256 with SHA-256 (algorithm 13), DS digest SHA-256 | Signed and validated (KSK tag 62777). A signature scheme, so not harvestable; the post-quantum move waits on DNSSEC algorithm standards and registry support. Moving DNS hosts must remove the DS first ([dns-security.md](../ops/dns-security.md#dnssec)). |
| CAA | Allows `pki.goog`, `letsencrypt.org`, `ssl.com`, with iodef to security@three.ws | Plan committed in [dns-plans/three.ws.hardening.json](../ops/dns-plans/three.ws.hardening.json), not yet applied. Limits which CAs can issue for three.ws, so a mis-issued certificate cannot be used to read post-quantum TLS traffic. |
| Team mail DKIM (Private Email, `default` selector) | RSA-2048 with SHA-256 | In place. |
| App mail DKIM (Resend, `resend._domainkey`) | RSA-2048 with SHA-256 | Not yet published, so app mail is not DMARC-aligned; records come from `scripts/resend-dns-plan.mjs`. |
| SPF and DMARC | Policy records, no cryptography | SPF and DMARC at `p=none` are in the same plan; DMARC enforcement is staged ([dns-security.md](../ops/dns-security.md#dmarc-stages)). |

## Detection

- `npm run check:tls` probes the live edge and fails on any legacy protocol, any
  CBC suite, or a TLS 1.3 handshake that does not land on X25519MLKEM768.
- The deep production sweep (`npm run triage:gcp:deep`) runs the same probe on
  every pass, so a regression (a new proxy without the policy, a different
  terminator in front of a host) shows up as an `env-action` finding.
- `npm run check:dns` reads DNSSEC, CAA and mail authentication from live DNS
  through a validating resolver and fails on a broken DNSSEC chain, a CAA set
  that would refuse a renewal, or an SPF or DMARC record receivers would
  reject. It also runs as the `dns` probe in the deep sweep.
- `npm run pq:attest-key -- status` compares the committed key list, Secret
  Manager, the Cloud Run binding and the live `/.well-known/three-ws-pq-keys`
  document, and names the next rollout step. `npm run pq:backfill -- --prod-env
  --check` exits 1 while any stored attestation would fail with a co-signature
  required.
- `npm run check:rules` (pre-commit and pre-push) refuses an added line that
  weakens post-quantum protection: legacy TLS versions, key exchange pinned to
  classical groups, a container moved to a runtime without ML-KEM (Node below
  22.20 or 24.5, Go below 1.24), AES-128 or a broken cipher, or new classical
  key establishment (ECDH, X25519, NaCl box, RSA encryption, PGP). Tests, the
  scanner and the TLS probe are exempt. A deliberate exception carries
  `pq-allow: <reason>` on the line or the line above and gets a row in this
  inventory; a bare marker with no reason does not count.
- `npm run pq:scan` scans the whole tree with the same rules plus the signature,
  weak-MAC and chain classes, and prints a verdict per repository. Hits marked
  `pq-allow` are listed as `allowed` and never set the verdict.
