/**
 * Post-quantum co-signature verification for three.ws vanity receipts
 * (`three.ws/pq-cosign/v1`, ML-DSA-87 / FIPS 204).
 *
 * The service signs every receipt with Ed25519. Once its ML-DSA-87 attester is
 * live it also co-signs the exact same bytes, so a receipt stays unforgeable
 * even if Ed25519 is broken (by a quantum computer or a classical advance). This
 * is a verify-only port of the platform's `src/shared/pq-cosign.js`; the bytes
 * and the policy must stay identical to it.
 *
 *   message' = UTF-8("three.ws/pq-cosign/v1\n" + purpose + "\n" + issuer + "\n") || message
 *   pq       = { v: 1, alg: "ML-DSA-87", kid, sig: base64url(signature) }
 *
 * Policy: present and valid under a published key passes; present but invalid,
 * malformed or under an unknown key always fails; absent fails only when the
 * caller requires a co-signature (the downgrade defence).
 */

import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const PQ_COSIGN_VERSION = "three.ws/pq-cosign/v1";
export const PQ_COSIGN_ALG = "ML-DSA-87";
const PQ_PUBLIC_KEY_BYTES = 2592;
const PQ_SIGNATURE_BYTES = 4627;

/** The co-signature a receipt carries in its `pq` field. */
export interface PqCosignature {
  v: number;
  alg: string;
  kid: string;
  sig: string;
}

/** One published ML-DSA-87 key, as /.well-known/three-ws-pq-keys lists it. */
export interface PqPublishedKey {
  alg: string;
  kid?: string;
  publicKey: string | Uint8Array;
  status?: string;
}

/** Which co-signing keys to trust, and whether a co-signature is mandatory. */
export interface PqPolicy {
  keys: PqPublishedKey[];
  require?: boolean;
}

export interface PqEvaluation {
  ok: boolean;
  present: boolean;
  verified: boolean;
  reason: string;
  kid: string | null;
}

const enc = new TextEncoder();

function fromBase64url(str: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(str)) throw new Error("not base64url");
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Key id for an ML-DSA-87 public key: "mldsa87:" + 32 hex chars of its sha256. */
export function pqKeyId(publicKey: Uint8Array): string {
  return `mldsa87:${bytesToHex(sha256(publicKey)).slice(0, 32)}`;
}

function cosignMessage(purpose: string, issuer: string, message: Uint8Array): Uint8Array {
  if (!issuer || /[\n\r]/.test(issuer)) throw new Error("issuer must be a single-line string");
  const head = enc.encode(`${PQ_COSIGN_VERSION}\n${purpose}\n${issuer}\n`);
  const out = new Uint8Array(head.length + message.length);
  out.set(head, 0);
  out.set(message, head.length);
  return out;
}

/** Drop entries whose kid does not match their key, so a tampered list cannot alias keys. */
function normalizeKeys(keys: PqPublishedKey[]): { kid: string; publicKey: Uint8Array }[] {
  const out: { kid: string; publicKey: Uint8Array }[] = [];
  for (const entry of Array.isArray(keys) ? keys : []) {
    if (!entry || entry.alg !== PQ_COSIGN_ALG) continue;
    try {
      const pk = typeof entry.publicKey === "string" ? fromBase64url(entry.publicKey) : entry.publicKey;
      if (!(pk instanceof Uint8Array) || pk.length !== PQ_PUBLIC_KEY_BYTES) continue;
      const kid = pqKeyId(pk);
      if (entry.kid && entry.kid !== kid) continue;
      if (entry.status && entry.status !== "active" && entry.status !== "retired") continue;
      out.push({ kid, publicKey: pk });
    } catch {
      continue;
    }
  }
  return out;
}

/** Apply the verification policy to a (possibly absent) co-signature. Never throws. */
export function evaluatePqCosign(
  pq: PqCosignature | null | undefined,
  statement: { purpose: string; issuer: string; message: Uint8Array },
  policy: PqPolicy,
): PqEvaluation {
  if (pq === undefined || pq === null) {
    return policy.require
      ? { ok: false, present: false, verified: false, reason: "pq_required", kid: null }
      : { ok: true, present: false, verified: false, reason: "pq_absent", kid: null };
  }
  const kid = typeof pq.kid === "string" ? pq.kid : null;
  const fail = (reason: string): PqEvaluation => ({ ok: false, present: true, verified: false, reason, kid });
  if (typeof pq !== "object" || pq.v !== 1 || pq.alg !== PQ_COSIGN_ALG) return fail("pq_unsupported");
  const key = normalizeKeys(policy.keys).find((k) => k.kid === kid);
  if (!key) return fail("pq_key_unknown");
  let sig: Uint8Array;
  let msg: Uint8Array;
  try {
    sig = fromBase64url(pq.sig);
    if (sig.length !== PQ_SIGNATURE_BYTES) return fail("pq_malformed");
    msg = cosignMessage(statement.purpose, statement.issuer, statement.message);
  } catch {
    return fail("pq_malformed");
  }
  let ok = false;
  try {
    ok = ml_dsa87.verify(sig, msg, key.publicKey);
  } catch {
    ok = false;
  }
  return ok ? { ok: true, present: true, verified: true, reason: "ok", kid } : fail("pq_signature_invalid");
}
