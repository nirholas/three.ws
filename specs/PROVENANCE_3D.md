# Verifiable 3D Provenance — signed content credentials for AI-generated 3D

**Version `threews.provenance.3d.v2`** · Open specification · License: CC0 / public domain

> Pure core: `api/_lib/provenance-3d.js`. Automatic free issuance: `api/_lib/auto-provenance.js`. Free verify: `GET /api/provenance` and the `verify_provenance` MCP tool. Paid anchor: `anchor_provenance` MCP tool. Guide: [`docs/provenance.md`](https://github.com/nirholas/three.ws/blob/main/docs/provenance.md).

## The problem

As AI-generated 3D floods the web, **authenticity** becomes the scarce thing. A content credential answers: who created this model, from what prompt, by which model, when, and its full lineage, and proves the bytes weren't altered since. This is C2PA-style provenance for 3D: anti-deepfake by construction. Every GLB the platform generates or sells gets one of these credentials automatically, for free, with no action required; verification is public and free too. A credential can optionally also be anchored on Solana so anyone can confirm the hash independently on-chain.

The **default and verify paths both carry zero payment, wallet, or coin surface**, so they drop into crypto-free app stores. Only the **anchor** (the on-chain write) is a paid/Claude-track action.

## The credential

A credential is a JSON object over the GLB's content hash. Fields are fixed so the signed bytes are stable:

```jsonc
{
  "version": "threews.provenance.3d.v2",  // required
  "glbSha256": "<64-hex sha256 of the GLB bytes>", // required — the content hash
  "createdAt": "2026-07-08T00:00:00.000Z", // required — ISO-8601
  "assetId": "…",     // optional — platform asset id
  "creator": "…",     // optional — account or wallet
  "prompt": "…",      // optional — the generating prompt
  "model": "TRELLIS", // optional — the generation model
  "provider": "nvidia", // optional — the generation provider
  "lineage": ["<hash-or-id>", …], // optional: parent chain (ties to Spatial MCP lineage / prompt 09)
  "simReadiness": {   // optional, v2: the signed physics grade for these exact bytes
    "grader": "threews.sim.readiness.v1",
    "verdict": "simulation_ready",
    "blockers": [],
    "volumeM3": 0.00298,
    "longestAxisMeters": 0.3197,
    "inertiaUnitDensity": [ … 9 numbers … ],
    "convexityRatio": 0.898
  }
}
```

`simReadiness` carries only those seven keys, exactly as [`SIM_READINESS.md`](SIM_READINESS.md#in-the-content-credential) defines them; anything else handed to the builder is dropped rather than signed, because the canonical bytes are a contract another implementation has to be able to reproduce. The full grade report stays out: the canonical bytes must be small and stable, and every signed field is one a future grader version could contradict. An asset that could not be graded omits the field entirely rather than signing a null.

### Envelope (stored + verified)

The credential is stored and transmitted inside a signed envelope:

```jsonc
{
  "credential":    { … the object above … },
  "signature":     "<base58 ed25519 signature over the canonical credential>",
  "issuer":        "<base58 ed25519 public key of the three.ws issuer>",
  "pq": { "v": 1, "alg": "ML-DSA-87", "kid": "mldsa87:<32 hex>", "sig": "<base64url>" },  // post-quantum co-signature
  "credentialHash":"<sha256 hex of the canonical credential>",  // the anchored value
  "anchor": { "signature": "<solana tx sig>", "cluster": "devnet" }  // present once anchored
}
```

`pq` is an ML-DSA-87 (FIPS 204) co-signature over the same canonical credential
bytes, bound to purpose `provenance-3d` and to `issuer`, under the
`three.ws/pq-cosign/v1` construction (docs/security/post-quantum.md). It is not
part of the credential body, so `credentialHash` and the on-chain anchor are
unchanged by it, and credentials issued before it existed keep their hash.

### Canonicalization

The signed bytes are the credential serialized with **recursively sorted keys** (`canonicalize` in the pure core), so signing and verifying produce identical bytes regardless of key order. The signature is ed25519 over those bytes; `credentialHash` is the sha256 of those bytes.

## Automatic issuance (free, on by default)

Every GLB that leaves the platform gets a credential without anyone calling `anchor_provenance` or `verify_provenance` first. Signing is local (ed25519 against `ATTEST_AGENT_SECRET_KEY`) and storage is R2; there is no on-chain write and no spend, so this runs automatically with no gate to clear.

Issuance core: `autoCredentialForBytes({ buffer, assetId, creator, prompt, model, provider, lineage })` in `api/_lib/auto-provenance.js`. It is fire-and-forget everywhere it is called: a signing or storage failure never blocks or slows the asset it's credentialing.

Wired at two chokepoints that between them cover every GLB the platform hands out:

1. **Forge generation:** `materializeCreation` in `api/_lib/forge-store.js`, the single completion path every generation lane funnels through (free NIM, Forge Pro, rigged avatars, self-host TRELLIS/Hunyuan, async GCP workers, NVIDIA NIM). A credential is issued the moment a creation's bytes are final, before the response reaches the caller.
2. **Paid asset downloads:** `GET /api/x402/asset-download`, via `ensureAssetCredential`. The first download of a `paid_assets` row hashes the GLB, issues the credential, and caches the hash on the row (`paid_assets.glb_sha256`) so a repeat buyer's re-download never re-hashes the file. The response carries `glbSha256` and `verifyUrl` once the credential exists.

Idempotency: a credential is keyed by content hash (`provenance/<glbSha256>.json`), and issuance checks for an existing object first. A credential is evidence; evidence that already exists is never reissued, auto or not.

**Owner opt-out:** set `PROVENANCE_AUTO_DISABLE=true` to turn off automatic issuance platform-wide. Nothing else changes: `verify_provenance`, `GET /api/provenance`, and the paid `anchor_provenance` upgrade all keep working exactly as before, they simply stop receiving new automatic entries. There is no per-asset or per-user opt-out; this is an owner-level switch only.

Tests: `tests/auto-provenance.test.js` (signing, storage, idempotency, disabled flag, missing key, store-failure resilience, URL-fetch variant).

## Anchoring (paid, Claude/web3 track)

`anchor_provenance(glb_url, …)`:
1. Fetches the GLB (SSRF-guarded) and computes `glbSha256`.
2. Builds the credential and signs it with the three.ws issuer key (`ATTEST_AGENT_SECRET_KEY`, ed25519).
3. Writes `credentialHash` into a **Solana SPL Memo** transaction (`{ k, h, glb }`) signed by the issuer — the on-chain anchor.
4. Stores the full envelope in R2 at `provenance/<glbSha256>.json`.
5. Returns the anchor tx + `explorerUrl`.

Real hashing, real signature, real on-chain write. A missing issuer key or unfunded issuer wallet returns a coded error — never a fabricated transaction.

## Verifying (free, both tracks)

`verify_provenance(glb_url | hash)` and `GET /api/provenance?src=<glbUrl>`:
1. Recompute the GLB content hash (or accept a known hash).
2. Load the stored envelope for that hash.
3. **Verdict** (`decideVerdict` in the pure core):
   - `verified`: the signature verifies against the issuer, the post-quantum co-signature (if present, or if the verifier requires one) verifies under a pinned three.ws key, **and** the served bytes match the signed `glbSha256`.
   - `tampered`: a credential exists but the signature fails, the co-signature is present and fails (or is absent while required), **or** the bytes don't match the signed hash.
   - `unknown` — no credential is on record.
4. If anchored, best-effort confirm the tx on-chain (a down RPC never turns `verified` into an error) and include the anchor + explorer link.

The response exposes only the documented public fields — no session/job ids, no wallet-of-caller, no payment fields.

## Verify badge

The three.ws viewer (`/viewer?src=…`) calls `GET /api/provenance` and shows a designed badge: **✓ Verified · three.ws** (links to the anchor), **⚠ Tampered**, or **Unverified**.

## Conformance & tamper model

- Changing **one byte** of the GLB changes `glbSha256` → `tampered`.
- Changing **any credential field** after signing breaks the signature → `tampered`.
- A credential signed by a key other than the advertised issuer → `tampered` (signature fails against the issuer).
- A co-signature lifted from another credential, or made by an unpinned ML-DSA key → `tampered`.
- A credential with its co-signature stripped → `tampered` once the verifier requires co-signatures (`PQ_COSIGN_REQUIRED=1`), which is the defence against an attacker who can forge ed25519.

These are unit-tested in `tests/provenance-3d.test.js`.

## Versioning

`version` is the contract. Additive fields ship a new version string; verifiers select behavior by it. CC0 — reimplement and extend freely.

**v2 adds exactly one optional field, `simReadiness`, and changes nothing else.** A verifier selects behavior by the version rather than by sniffing which fields happen to be present: only v2 may carry a signed grade, so a v1 record never yields one no matter what a caller reads into it.

**A v1 credential verifies unchanged, permanently.** The signature is over the credential's own canonical bytes, so a record signed before v2 existed still verifies byte for byte, and stays tamper-evident. A credential is evidence; re-issuing evidence is not an option, and `tests/provenance-3d.test.js` holds that obligation as a test.

A version an implementation does not implement is reported as `unknown` with the version named, never guessed at. That is a limit of the verifier, not a defect in the credential: stating a verdict over a schema you do not implement is how a verifier starts lying.
