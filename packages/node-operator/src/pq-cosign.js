// Post-quantum co-signatures for three.ws attestations.
//
// Every platform attestation (agent manifests, 3D provenance credentials, run
// receipts, hire attestations, x402 preflights, inference receipts, x402
// offer-and-receipt receipts, vanity proof-of-grind certificates and
// verifiable-grind receipts) is signed with a classical key (ed25519, or
// secp256k1 for the x402 receipts). Node operators sign their own work receipts
// and registrations the same way with their own ML-DSA-87 key. That key is classical: an attacker who can solve the
// discrete log on Curve25519, by a quantum computer or by a classical
// advance of the kind the December 2026 NSA advisory (PP-26-4956) warns of, can
// forge it. A co-signature with ML-DSA-87 (FIPS 204, the CNSA 2.0 signature)
// keeps the attestation unforgeable as long as either scheme holds.
//
// Construction (`three.ws/pq-cosign/v1`):
//
//   message' = UTF-8("three.ws/pq-cosign/v1\n" + purpose + "\n" + issuer + "\n") || message
//   pq       = { v: 1, alg: "ML-DSA-87", kid, sig: base64url(ML-DSA-87.sign(sk, message')) }
//
//   • `message` is the EXACT byte string the ed25519 signature covers, so the two
//     signatures attest to one statement and neither can be paired with another.
//   • `purpose` names the attestation type, so a co-signature over a run receipt
//     can never be replayed as a manifest co-signature even if the inner bytes
//     collided.
//   • `issuer` is the ed25519 public key (base58) the envelope names, so the
//     co-signature cannot be lifted onto an envelope that claims another signer.
//   • `kid` is "mldsa87:" + the first 32 hex chars of sha256(publicKey). The
//     public key is NOT carried in the envelope (it is 2,592 bytes); verifiers
//     resolve the kid against a pinned key list. A kid alone is never trusted:
//     an unknown kid fails verification.
//
// Verification policy, applied by `evaluatePqCosign`:
//
//   • Present and valid under a trusted key  → ok.
//   • Present but invalid, malformed, or under an unknown key → FAIL, always.
//     A broken co-signature is never silently ignored.
//   • Absent → ok unless the caller requires it. Requiring it is the only
//     defence against a downgrade (an attacker who forges ed25519 simply omits
//     the co-signature), so production verifiers turn it on once every live
//     signer co-signs: PQ_COSIGN_REQUIRED=1 on the server, `{ require: true }`
//     in offline verifiers.
//
// Isomorphic on purpose: verification uses @noble/post-quantum (pure JS, ~5 ms
// for ML-DSA-87), so the server, the browser verify pages and the SDKs share
// one implementation. Signing lives server-side in api/_lib/pq-attester.js.

import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';

export const PQ_COSIGN_VERSION = 'three.ws/pq-cosign/v1';
export const PQ_COSIGN_ALG = 'ML-DSA-87';
export const PQ_PUBLIC_KEY_BYTES = 2592;
export const PQ_SIGNATURE_BYTES = 4627;
export const PQ_SEED_BYTES = 32;

/** Every attestation type that may carry a co-signature. Unknown purposes are refused. */
export const PQ_PURPOSES = Object.freeze([
	'agent-manifest',
	'provenance-3d',
	'run-receipt',
	'hire-attestation',
	'x402-preflight',
	'inference-response',
	'inference-receipt',
	'vanity-certificate',
	'vanity-receipt',
	'x402-receipt',
	'node-register',
	'node-result',
]);

/**
 * The purposes an inference node operator signs with its OWN ML-DSA-87 key
 * (packages/node-operator). The platform key never signs these: the platform
 * pins the operator's key at registration and verifies against that.
 */
export const PQ_OPERATOR_PURPOSES = Object.freeze(['node-register', 'node-result']);

const enc = new TextEncoder();

function hex(bytes) {
	let out = '';
	for (const b of bytes) out += b.toString(16).padStart(2, '0');
	return out;
}

export function toBase64url(bytes) {
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
	}
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64url(str) {
	if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('not base64url');
	const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
	const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

function asBytes(message) {
	if (message instanceof Uint8Array) return message;
	if (typeof message === 'string') return enc.encode(message);
	throw new TypeError('pq-cosign: message must be a Uint8Array or string');
}

function assertPurpose(purpose) {
	if (!PQ_PURPOSES.includes(purpose)) throw new Error(`pq-cosign: unknown purpose "${purpose}"`);
}

function assertIssuer(issuer) {
	if (typeof issuer !== 'string' || !issuer || /[\n\r]/.test(issuer)) {
		throw new Error('pq-cosign: issuer must be a non-empty single-line string');
	}
}

/** Key id for an ML-DSA-87 public key: "mldsa87:" + 32 hex chars of its sha256. */
export function pqKeyId(publicKey) {
	if (!(publicKey instanceof Uint8Array) || publicKey.length !== PQ_PUBLIC_KEY_BYTES) {
		throw new Error(`pq-cosign: an ML-DSA-87 public key is ${PQ_PUBLIC_KEY_BYTES} bytes`);
	}
	return `mldsa87:${hex(sha256(publicKey)).slice(0, 32)}`;
}

/** The exact bytes ML-DSA-87 signs for a co-signature. */
export function pqCosignMessage({ purpose, issuer, message }) {
	assertPurpose(purpose);
	assertIssuer(issuer);
	const head = enc.encode(`${PQ_COSIGN_VERSION}\n${purpose}\n${issuer}\n`);
	const body = asBytes(message);
	const out = new Uint8Array(head.length + body.length);
	out.set(head, 0);
	out.set(body, head.length);
	return out;
}

/**
 * Normalize a published key list (data/pq-attest-keys.json, the
 * /.well-known/three-ws-pq-keys response, or an SDK pin) into
 * `[{ kid, publicKey: Uint8Array, status }]`. Entries whose kid does not match
 * their key are dropped, so a tampered list cannot alias one key under another id.
 */
export function normalizePqKeys(input) {
	const list = Array.isArray(input) ? input : Array.isArray(input?.keys) ? input.keys : [];
	const out = [];
	for (const entry of list) {
		if (!entry || entry.alg !== PQ_COSIGN_ALG) continue;
		let pk = entry.publicKey;
		try {
			if (typeof pk === 'string') pk = fromBase64url(pk);
			if (!(pk instanceof Uint8Array) || pk.length !== PQ_PUBLIC_KEY_BYTES) continue;
			const kid = pqKeyId(pk);
			if (entry.kid && entry.kid !== kid) continue;
			if (entry.status && entry.status !== 'active' && entry.status !== 'retired') continue;
			out.push({ kid, alg: PQ_COSIGN_ALG, publicKey: pk, status: entry.status || 'active' });
		} catch {
			continue;
		}
	}
	return out;
}

/**
 * Verify one co-signature. Never throws.
 * @returns {{ ok: boolean, reason: string, kid: string|null }}
 */
export function verifyPqCosign(pq, { purpose, issuer, message, keys }) {
	const kid = typeof pq?.kid === 'string' ? pq.kid : null;
	if (!pq || typeof pq !== 'object') return { ok: false, reason: 'pq_missing', kid };
	if (pq.v !== 1 || pq.alg !== PQ_COSIGN_ALG) return { ok: false, reason: 'pq_unsupported', kid };
	const key = normalizePqKeys(keys).find((k) => k.kid === kid);
	if (!key) return { ok: false, reason: 'pq_key_unknown', kid };
	let sig;
	let msg;
	try {
		sig = fromBase64url(pq.sig);
		if (sig.length !== PQ_SIGNATURE_BYTES) return { ok: false, reason: 'pq_malformed', kid };
		msg = pqCosignMessage({ purpose, issuer, message });
	} catch {
		return { ok: false, reason: 'pq_malformed', kid };
	}
	let ok = false;
	try {
		ok = ml_dsa87.verify(sig, msg, key.publicKey);
	} catch {
		ok = false;
	}
	return { ok, reason: ok ? 'ok' : 'pq_signature_invalid', kid };
}

/**
 * Apply the verification policy to an envelope's (possibly absent) co-signature.
 *
 * @param {object|undefined|null} pq       the envelope's `pq` field
 * @param {{ purpose:string, issuer:string, message:Uint8Array|string }} statement
 * @param {{ keys?: unknown, require?: boolean }} [policy]
 * @returns {{ ok: boolean, present: boolean, verified: boolean, reason: string, kid: string|null }}
 */
export function evaluatePqCosign(pq, statement, { keys = [], require = false } = {}) {
	if (pq === undefined || pq === null) {
		return require
			? { ok: false, present: false, verified: false, reason: 'pq_required', kid: null }
			: { ok: true, present: false, verified: false, reason: 'pq_absent', kid: null };
	}
	const r = verifyPqCosign(pq, { ...statement, keys });
	return { ok: r.ok, present: true, verified: r.ok, reason: r.reason, kid: r.kid };
}
