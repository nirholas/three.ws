# Cryptographic inventory and post-quantum position

Last measured: 2026-12-03. Re-measure the edge with `npm run check:tls`.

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

## 1. Transport (TLS)

| Surface | Key exchange | Ciphers | Status |
|---|---|---|---|
| Public edge: `three.ws`, `www.three.ws`, agent custom domains (Google global external LB, `three-ws-https-proxy`) | **X25519MLKEM768** hybrid (ML-KEM-768 + X25519) on TLS 1.3, served by Google Front End; X25519 / P-256 / P-384 classical fallback | TLS 1.3 AES-256-GCM. TLS 1.2 ECDHE + AES-GCM / ChaCha20 | Post-quantum key exchange is live. TLS 1.0 / 1.1 and TLS 1.2 CBC suites were still accepted on 2026-12-03 because no SSL policy was attached; fixed by `scripts/gcp/tls-policy.sh` (policy `three-ws-tls`, RESTRICTED, TLS 1.2 minimum). Runbook: [gcp-production.md](../ops/gcp-production.md#tls-policy). |
| Outbound from Cloud Run (Neon, Upstash, R2, OpenAI, Anthropic, Solana RPC, every `fetch`) | Node 24 with OpenSSL 3.5.9 offers **X25519MLKEM768** first by default | Provider's choice | Post-quantum wherever the provider supports it (verified against OpenAI, Anthropic and our own edge). No code change needed; keep the `node:24-slim` base image current. |
| Leaf certificate | RSA-2048, SHA-256, Google Trust Services (Google-managed) | - | A signature, so not harvestable. Google-managed certs do not let us pick the key type; the move to ML-DSA certificates comes with Google's CA. Watch, no action. |

CNSA 2.0 names ML-KEM-1024 (`SecP384r1MLKEM1024`). Google Front End does not
offer it yet (probe refused it on 2026-12-03, the same as `www.google.com`);
ML-KEM-768 hybrid is the strongest group any public endpoint we depend on serves.

## 2. Data at rest

| What | Construction | Where | Status |
|---|---|---|---|
| Custodial agent wallet keys | AES-256-GCM data key, wrapped by Cloud KMS (HSM) when `WALLET_KMS_KEY` is set; otherwise AES-256-GCM under an HKDF-SHA256 key from `WALLET_ENCRYPTION_KEY` | `api/_lib/secret-box.js`, `api/_lib/kms-envelope.js`, [wallet-kms.md](../ops/wallet-kms.md) | Quantum-safe (symmetric 256-bit). |
| Provider API keys, GitHub / VRoid tokens, webhook secrets, companion data | AES-256-GCM, HKDF-SHA256 key derivation | `api/_lib/provider-keys.js`, `github-token.js`, `vroid/token-crypto.js`, `webhook-auth.js`, `companion/crypto.js` | Quantum-safe. |
| Wallet key export file | AES-256-GCM under PBKDF2-SHA256 (600,000 iterations) from a passphrase typed in the page | `src/wallet/export.js` | Quantum-safe. |
| `encrypted-ipfs` agent memory | AES-256-GCM under an HKDF-SHA256 key derived from the owner wallet's signature over a fixed message (`agent-3d:memory:v1:<agentId>`) | `src/memory/crypto.js`, `src/memory/index.js` | **Not quantum-safe by construction, and the ciphertext would sit on public IPFS forever.** The signature is deterministic, so anyone who later derives the wallet's private key from its on-chain public key can recompute the AES key and decrypt every pinned bundle. Not exploitable today because nothing derives that key: `deriveEncryptionKey` has no caller and `<agent-3d>` never passes `deriveKey`. Before anyone wires this mode, replace the derivation with a random per-bundle key wrapped by ML-KEM-768 (or a passphrase), bump the prefix to `v2`. |
| Passwords | bcrypt | `api/auth` | Quantum-safe. |

## 3. Sessions, tokens and webhooks

| What | Algorithm | Status |
|---|---|---|
| Session and API JWTs | HS256 (HMAC-SHA256) | Symmetric, quantum-safe. |
| Persona OIDC tokens | ES256 (P-256) when `PERSONA_JWKS_PRIVATE_KEY_PEM` is set | Signature. Migrate to ML-DSA when relying parties' JOSE libraries accept it. |
| x402 offer receipts, did:web | EdDSA (Ed25519) default, ES256K optional | Signature; same plan. |
| GCP service-account JWT assertions | RS256 (Google's requirement) | Google-controlled. |
| APNs provider tokens | ES256 (Apple's requirement) | Apple-controlled. |
| TOTP (MFA) | HMAC-SHA1 (RFC 6238 default; authenticator apps expect it) | HMAC-SHA1 is not broken as a MAC; interoperability requirement. |
| Twilio voice webhooks | HMAC-SHA1 (Twilio's scheme) | Vendor-controlled. |
| Outbound webhooks | HMAC-SHA256 | Quantum-safe. |
| SAML assertions | IdP's signature (RSA-SHA256 typical) | IdP-controlled. |

## 4. Wallets and chains (not ours to change)

| What | Algorithm | Exposure |
|---|---|---|
| Solana wallets, SIWS sign-in (`api/_lib/siws.js`) | Ed25519 | **The largest long-term exposure, and chain-level.** A Solana address is the public key, so a quantum attacker could derive any wallet's private key from its address. Only a Solana protocol change fixes this. Track Solana's post-quantum work (Winternitz vaults, signature-scheme proposals). |
| EVM wallets, SIWE sign-in | secp256k1 ECDSA | Same, once an address has sent a transaction (its public key is then on-chain). |
| Private-key export seal (`api/_lib/custody/export-seal.js`) | ECDH P-256 + HKDF-SHA256 + AES-256-GCM, inside the post-quantum TLS session | Deliberately **not** upgraded: it carries a Solana or EVM key whose public half is already on-chain, so post-quantum wrapping would not protect it from a quantum attacker. |
| Vanity wallet sealed delivery (`src/solana/vanity/sealed-envelope.js`) | X25519 + HKDF-SHA256 + AES-256-GCM | Same reasoning as the export seal. |

## 5. Software distribution and integrity

| What | Algorithm | Status |
|---|---|---|
| Hosted CLI scripts (`public/cli/*.sh`) | Detached Ed25519 signatures + SHA-256 checksums (`scripts/sign-cli-scripts.mjs`) | Signature; move to ML-DSA-87 or LMS (CNSA 2.0 for software signing) once `node:crypto` exposes them in our runtime. |
| Desktop app (`apps/desktop`) | Windows Authenticode, Apple notarization, electron-updater SHA-512 artifact hashes | Signature algorithms are set by the platform vendors. |
| Third-party script pins | Subresource Integrity hashes (`npm run check:sri-pins`) | Hash-based, quantum-safe. |

## 6. Non-security hashes (listed so nobody "fixes" them)

MD5 is used only for the `Content-MD5` upload checksum GCS and S3 require
(`firehose-archive.js`, `db-archive.js`). SHA-1 is used only for cache keys,
de-duplication and git blob ids. None of these protect anything.

## Detection

- `npm run check:tls` probes the live edge and fails on any legacy protocol, any
  CBC suite, or a TLS 1.3 handshake that does not land on X25519MLKEM768.
- The deep production sweep (`npm run triage:gcp:deep`) runs the same probe on
  every pass, so a regression (a new proxy without the policy, a different
  terminator in front of a host) shows up as an `env-action` finding.
