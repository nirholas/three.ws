# Post-quantum signatures: the ML-DSA-87 co-signature on every attestation

three.ws signs each statement it makes about the world with ed25519. That covers agent manifests, 3D provenance credentials, run receipts, hire attestations, inference receipts and x402 preflights. Ed25519 is a classical signature. Its security rests on the discrete log problem on Curve25519, which a large enough quantum computer solves. Signatures cannot be harvested and broken later the way encrypted traffic can, but attestations are evidence that outlives the key. Once ed25519 falls, anyone could forge a receipt, credential or manifest dated today, and a verifier could not tell it from a real one. NSA advisory PP-26-4956 (December 2026) asks operators to start moving signatures to post-quantum schemes now for exactly that reason: only records signed with a post-quantum scheme before that day stay distinguishable from forgeries.

Every attestation the platform issues therefore carries a second signature: **ML-DSA-87** (FIPS 204, the CNSA 2.0 signature algorithm), made over the same bytes as the ed25519 signature. An attestation stays unforgeable as long as either scheme holds. This page specifies that co-signature exactly, so you can verify it without trusting three.ws code.

The scheme is called `three.ws/pq-cosign/v1`.

## The construction

The co-signature signs the exact byte string the ed25519 signature covers. Before signing, that string is prefixed with a header that names the scheme, the attestation type and the ed25519 signer:

```
message' = UTF-8("three.ws/pq-cosign/v1\n" + purpose + "\n" + issuer + "\n") || message
sig      = ML-DSA-87.Sign(sk, message')        (FIPS 204, pure mode, empty context)
```

- `message` is the exact byte string ed25519 signs for that attestation (see the table below). The two signatures attest to one statement, and neither can be paired with a different one.
- `purpose` names the attestation type. A co-signature over a run receipt can never be replayed as a manifest co-signature, even if the inner bytes collided.
- `issuer` is the ed25519 public key (base58) the attestation names as its signer. A co-signature cannot be moved onto an attestation that claims another signer.

The result is stored as a `pq` object:

```json
{
  "v": 1,
  "alg": "ML-DSA-87",
  "kid": "mldsa87:3f9a0c...",
  "sig": "<base64url, 4627 bytes decoded>"
}
```

`kid` is `mldsa87:` followed by the first 32 hex characters of `sha256(publicKey)`. The public key itself (2,592 bytes) is not carried in the attestation. Verifiers resolve the kid against a key list they have pinned (see [Getting the keys](#getting-the-keys)). A kid on its own is never trusted: a kid that is not in your pinned list fails.

All base64url values are unpadded (RFC 4648 section 5).

## What each attestation signs

| Attestation | `purpose` | `issuer` | `message` (the bytes ed25519 signs) | Where `pq` lives |
| --- | --- | --- | --- | --- |
| Run receipt ([run receipts](run-receipts.md)) | `run-receipt` | envelope `signer` | `"three-run-receipt/v1\n"` followed by the canonical receipt JSON | envelope `pq` |
| Hire attestation | `hire-attestation` | payload `signed_by` | the payload as JSON with keys sorted recursively | the attestation's `pq` |
| Inference receipt ([spec](https://github.com/nirholas/three.ws/blob/main/specs/inference-receipts.md)) | `inference-receipt` | receipt `signer` | `"three-inference-receipt/v1\n"` followed by the canonical receipt without `signature` and `pq` | `receipt.pq` |
| Inference response | `inference-response` | `responseSigner` | `"three-inference-response/v1\n"` followed by the canonical metered job | `responsePq` |
| 3D provenance credential ([spec](https://github.com/nirholas/three.ws/blob/main/specs/PROVENANCE_3D.md)) | `provenance-3d` | envelope `issuer` | the canonical credential JSON | `pq` beside the credential |
| Agent manifest | `agent-manifest` | envelope `issuer` | UTF-8 `"threews.agent.manifest.v1:" + digest` | envelope `pq` |
| x402 preflight ([spec](https://github.com/nirholas/three.ws/blob/main/specs/x402-preflight.md)) | `x402-preflight` | envelope `issuer` | UTF-8 `"threews.x402.preflight.v1:" + digest` | envelope `pq` |
| Vanity verifiable-grind receipt (`three-vanity/v1`) | `vanity-receipt` | receipt `servicePublicKey` | `"three-vanity/receipt/v1"` followed by the canonical signed core (`SIGNED_FIELDS` only) | `receipt.pq` |
| Vanity proof-of-grind certificate (`three-pog/v1`) | `vanity-certificate` | certificate `servicePublicKey` | the certificate tag followed by the canonical signed core (`SIGNED_FIELDS` only) | `certificate.pq` |
| Stored x402 receipt (Offer & Receipt extension) | `x402-receipt` | `did:web:<host of the receipt's resourceUrl>` | the receipt `{ format, payload?, signature }` as JSON with keys sorted recursively, `pq` removed (the classical signature is inside the bytes) | `receipt.pq` on the stored copy |

Two purposes are signed by operators' own ML-DSA-87 keys, not the platform's, and are listed in the next table.

| Operator attestation | `purpose` | `issuer` | `message` | Where `pq` lives |
| --- | --- | --- | --- | --- |
| Node registration (proof of possession) | `node-register` | the node's base58 ed25519 key | UTF-8 `threews-node-register-pq:{node}:{registeredAt}:{kid}` | `pq.proof` in the register request |
| Node work receipt | `node-result` | the node's base58 ed25519 key | UTF-8 bytes of `receipt.payload` | `receipt.pq` |

Canonical JSON in this table means object keys sorted recursively, no whitespace, as each surface's own spec defines it. The verifier for each surface rebuilds `message` exactly as it does for ed25519 and hands the same bytes to the co-signature check.

Notes on specific surfaces:

- **Provenance credentials.** `credentialHash`, and the on-chain anchor that commits to it, cover the credential only. The co-signature sits beside the credential, so adding one never changes the hash or the anchor.
- **Agent manifests and preflights.** `pq` is outside the `digest`, so adding it never changes what the ed25519 signature attests to.
- **Vanity receipts and certificates.** `pq` is outside `SIGNED_FIELDS`, so verifiers that predate it still pass. `/.well-known/three-vanity.json` repeats the key list under `pqCosign`, and [/vanity/verify](https://three.ws/vanity/verify) and `@three-ws/solana-agent` (`fetchPqPolicy()`) check it. Receipts and certificates live with the buyer, so the ones issued before the key was bound cannot be backfilled. The server never keeps a receipt (its `serverSeed` is key-equivalent) and keeps only public metadata for a certificate, so there is no copy to co-sign and no complete list of digests to grandfather. They are therefore outside the requirement: `/.well-known/three-vanity.json` always publishes `pqCosign.required: false`, the key document lists them under `notRequiredFor`, and the gallery, the verify page and the SDK check a co-signature when one is present and report its absence otherwise. A buyer who wants the stronger guarantee can pass `{ require: true }` to the SDK for a receipt issued after the key was bound.
- **x402 receipts.** The wire receipt in `X-PAYMENT-RESPONSE` stays classical: a 4,627-byte signature is about 6.2 KB as base64url, too large to carry reliably in an HTTP header. The platform co-signs the copy it stores, which `/api/x402/my-receipts` serves and `/api/x402/verify-receipt` checks (`{ receipt }` in the body; the response reports `receiptPq`). A buyer's own wire receipt can therefore never gain a co-signature, so `x402-receipt` is in `notRequiredFor`: a `pq` that is present must verify, a missing one is reported and never fatal. The message covers the classical signature, so the co-signature attests to the exact (payload, signature) pair. Both classical formats work (EIP-712 over secp256k1, the default, and JWS). Offers are valid for at most 300 seconds, travel in the 402 body and are never stored, so they stay classical-only. The `did:web` document at `/.well-known/did.json` carries the ML-DSA-87 keys: every trusted key (active and retired) as a `JsonWebKey2020` verification method with `publicKeyJwk` `{ kty: "AKP", alg: "ML-DSA-87", kid, pub }`, only active keys in `assertionMethod`, none in `authentication`, and a `ThreeWsPqCosign` service pointing at `/.well-known/three-ws-pq-keys`.
- **Node operators.** The operator package holds its own ML-DSA-87 key (`node-identity.pq.json` beside the identity file, or `OPERATOR_PQ_SEED`) and the platform never signs for it. The key is registered with the node (`POST /api/nodes/register`, `pq: { publicKey, proof, signature }`: the proof is a `node-register` co-signature, and the node's ed25519 key signs the same statement so a captured registration cannot be replayed with another key). The platform pins a node's first key and then requires a `node-result` co-signature under exactly that key on every receipt that node submits (`401 bad_receipt` otherwise), so the platform's published key list, retired keys included, plays no part. Nodes that never registered a key verify as before. It is trust on first use with no rotation yet: a different key is `409 pq_key_mismatch`, and a node that loses its seed needs a new identity. Spec: [specs/inference-nodes.md](https://github.com/nirholas/three.ws/blob/main/specs/inference-nodes.md).
- **Inference responses.** `responsePq` is inside the receipt core the receipt-level signatures cover. It is checked when present and is never required, because the receipt-level `pq` already binds the response.

## Verification rules

A verifier applies these rules in order. The reason codes are the ones three.ws verifiers return.

1. **No `pq` field.** Passes with reason `pq_absent`, unless the verifier requires a co-signature, in which case it fails with `pq_required`.
2. **`v` is not `1`, or `alg` is not `ML-DSA-87`.** Fails: `pq_unsupported`.
3. **`kid` is not in the pinned key list.** Fails: `pq_key_unknown`.
4. **`sig` is not base64url, or does not decode to exactly 4,627 bytes.** Fails: `pq_malformed`.
5. **ML-DSA-87 verification of `sig` over `message'` under the key fails.** Fails: `pq_signature_invalid`.
6. Otherwise the co-signature is valid: `ok`.

A co-signature that is present but broken always fails, whether or not one is required. It is never silently ignored.

**Why requiring matters.** Someone who can forge ed25519 simply leaves the co-signature off. The only defence against that downgrade is to require a co-signature. The live key document reports whether three.ws requires one as `required`. Offline verifiers should require one too: `{ require: true }` in the JS verifiers.

**Retired keys still verify.** When the signing key rotates, the old key stays in the list with `status: "retired"`. Everything it ever signed keeps verifying. A key list entry whose `kid` does not match `sha256` of its own public key, whose public key is not 2,592 bytes, or whose status is anything other than `active` or `retired`, is dropped. A tampered list therefore cannot alias one key under another id.

## Getting the keys

There are two sources, and you should prefer the first.

1. **The pinned kids.** A kid is the hash of its public key, so pinning the kid pins the key, and you never have to trust what the server says at verify time:

   | `kid` | Status |
   | --- | --- |
   | `mldsa87:33800b0d7b2eae480ef7f28c0aaf2bea` | active |
   | `mldsa87:bc2f71734de2e61d0097889b2091ba5e` | retired |

2. **The live document.** `https://three.ws/.well-known/three-ws-pq-keys` serves the public keys themselves, plus the server's current state:

```json
{
  "scheme": "three.ws/pq-cosign/v1",
  "alg": "ML-DSA-87",
  "spec": "https://three.ws/docs/post-quantum",
  "required": true,
  "notRequiredFor": ["vanity-receipt", "vanity-certificate", "x402-receipt"],
  "purposes": ["run-receipt", "hire-attestation", "...", "x402-receipt"],
  "operatorPurposes": ["node-register", "node-result"],
  "keys": [
    {
      "kid": "mldsa87:3f9a0c...",
      "alg": "ML-DSA-87",
      "status": "active",
      "publicKey": "<base64url, 2592 bytes decoded>",
      "signing": true
    }
  ]
}
```

- `signing: true`, when present, marks the key the serving revision signs new attestations with.
- `required` says whether the server's own verifiers require a co-signature.
- `notRequiredFor` lists the purposes `required` never covers: buyer-held vanity receipts and certificates, and x402 receipts (see below). A co-signature on one of them that is present must still verify.
- `purposes` lists every purpose the platform key signs. `operatorPurposes` lists the two that operators sign with their own keys (`node-register`, `node-result`), which this key list never verifies.
- The response is cached for five minutes.

If the live document ever lists a kid that is not in the table above, treat that as a reason to stop trusting new co-signatures until this page lists it too.

## Verifying a co-signature yourself

This uses only [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum) and `@noble/hashes`, pure-JS libraries that run in Node and the browser. The `message` you pass in is whatever your ed25519 check already verified.

```js
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';

const b64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

// keysDoc: the live document, with `keys` filtered to the kids you pinned
export function verifyPq(pq, { purpose, issuer, message, keysDoc, require = true }) {
	if (!pq) return require ? 'pq_required' : 'pq_absent';
	if (pq.v !== 1 || pq.alg !== 'ML-DSA-87') return 'pq_unsupported';
	const key = keysDoc.keys.find((k) => k.kid === pq.kid && k.alg === 'ML-DSA-87' && ['active', 'retired'].includes(k.status));
	if (!key) return 'pq_key_unknown';
	// Never trust a kid on its word: it must be the hash of the key it labels.
	const publicKey = b64u(key.publicKey);
	if (publicKey.length !== 2592 || key.kid !== `mldsa87:${hex(sha256(publicKey)).slice(0, 32)}`) return 'pq_key_unknown';
	let sig;
	try {
		sig = b64u(pq.sig);
	} catch {
		return 'pq_malformed';
	}
	if (sig.length !== 4627) return 'pq_malformed';
	const head = new TextEncoder().encode(`three.ws/pq-cosign/v1\n${purpose}\n${issuer}\n`);
	const signed = new Uint8Array(head.length + message.length);
	signed.set(head, 0);
	signed.set(message, head.length);
	return ml_dsa87.verify(sig, signed, publicKey) ? 'ok' : 'pq_signature_invalid';
}
```

For a run receipt, for example:

```js
const message = new TextEncoder().encode('three-run-receipt/v1\n' + canonicalJson(envelope.receipt));
verifyPq(envelope.pq, { purpose: 'run-receipt', issuer: envelope.signer, message, keysDoc });
```

Verify ed25519 first, under the issuer you trust. The co-signature binds `issuer` but does not tell you whether that issuer is one you should believe.

## Key rotation

A new key is published as `active` before anything is signed with it, and the previous key becomes `retired`. Retired keys stay listed forever, so everything they signed keeps verifying.

## What this does not cover

- **Wallet and chain signatures.** Solana transactions and agent wallets sign with ed25519 because the chain requires it. Moving those is a protocol-level change on Solana itself, outside what an application can co-sign.
- **TLS, DNS and session tokens.** Covered separately. The public edge already negotiates hybrid ML-KEM-768 key exchange, and session tokens are HMAC-SHA256, a symmetric construction that stays safe.
- **x402 offers and the wire receipt.** They follow a cross-vendor format verified by other implementations, so a three.ws-only field would not be checked by anyone else, and the size would not fit in a header. Only the stored copy of a receipt is co-signed (see the x402 receipts note above).
- **Node operators who never register a key.** Their receipts stay ed25519-only until they upgrade the client.
