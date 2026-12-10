// The platform's post-quantum attestation identity: an ML-DSA-87 key that
// co-signs every ed25519 attestation the server issues (src/shared/pq-cosign.js
// documents the construction and the verification policy).
//
// Key material: PQ_ATTEST_SEED, a 32-byte FIPS 204 seed (base64url) held in
// Secret Manager and mounted on the Cloud Run service. The public key is
// committed to data/pq-attest-keys.json and served at
// /.well-known/three-ws-pq-keys, so third parties can pin it from git rather
// than trusting whatever the server happens to say at verify time.
//
// Signing uses node:crypto (native ML-DSA via OpenSSL 3.5, ~2 ms per
// signature) so a per-response co-signature on the inference proxy costs
// nothing noticeable; verification goes through the isomorphic noble path so
// the browser and the server agree byte for byte.

import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { env } from './env.js';
import {
	PQ_COSIGN_ALG,
	PQ_SEED_BYTES,
	fromBase64url,
	normalizePqKeys,
	pqCosignMessage,
	pqKeyId,
	toBase64url,
	evaluatePqCosign,
	PQ_PURPOSES,
	PQ_OPERATOR_PURPOSES,
} from '../../src/shared/pq-cosign.js';

// A filesystem path, not a `new URL(...)`: under a jsdom test environment the
// global URL is jsdom's, which readFileSync rejects as "not of scheme file".
const PUBLISHED = JSON.parse(
	readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../data/pq-attest-keys.json'), 'utf8'),
);

let cached; // undefined = not loaded; null = no key configured; object = signer
let cachedSeedText;
let warnedMissing = false;
let warnedUnpublished = false;

/** Derive the full keypair from a 32-byte seed (deterministic, FIPS 204 ML-DSA.KeyGen_internal). */
export function keypairFromSeed(seed) {
	if (!(seed instanceof Uint8Array) || seed.length !== PQ_SEED_BYTES) {
		throw new Error(`PQ_ATTEST_SEED must decode to exactly ${PQ_SEED_BYTES} bytes`);
	}
	const { publicKey } = ml_dsa87.keygen(seed);
	const privateKey = crypto.createPrivateKey({
		key: { kty: 'AKP', alg: PQ_COSIGN_ALG, priv: toBase64url(seed), pub: toBase64url(publicKey) },
		format: 'jwk',
	});
	return { publicKey, privateKey, kid: pqKeyId(publicKey) };
}

/** A signer object for an explicit seed. Exported for scripts and tests. */
export function pqSignerFromSeed(seed) {
	const { publicKey, privateKey, kid } = keypairFromSeed(seed);
	return {
		alg: PQ_COSIGN_ALG,
		kid,
		publicKey,
		/** Co-sign the exact bytes the ed25519 signature covers. */
		cosign({ purpose, issuer, message }) {
			const sig = crypto.sign(null, pqCosignMessage({ purpose, issuer, message }), privateKey);
			return { v: 1, alg: PQ_COSIGN_ALG, kid, sig: toBase64url(new Uint8Array(sig)) };
		},
	};
}

/**
 * The configured platform co-signer, or null when PQ_ATTEST_SEED is unset.
 * A seed that is set but malformed throws: a misconfigured key must be loud,
 * not a silent fall back to classical-only signatures.
 */
export function loadPqAttester() {
	const text = env.PQ_ATTEST_SEED;
	if (cached !== undefined && text === cachedSeedText) return cached;
	cachedSeedText = text;
	if (!text) {
		if (!warnedMissing) {
			warnedMissing = true;
			console.warn('[pq-attester] PQ_ATTEST_SEED is not set; attestations are signed with ed25519 only');
		}
		cached = null;
		return cached;
	}
	let seed;
	try {
		seed = fromBase64url(String(text).trim());
	} catch {
		throw new Error('PQ_ATTEST_SEED is not valid base64url');
	}
	cached = pqSignerFromSeed(seed);
	if (!normalizePqKeys(PUBLISHED).some((k) => k.kid === cached.kid) && !warnedUnpublished) {
		warnedUnpublished = true;
		console.error(
			`[pq-attester] the live ML-DSA-87 key ${cached.kid} is not listed in data/pq-attest-keys.json; ` +
				'third-party verifiers pinned to the published list will reject its co-signatures',
		);
	}
	return cached;
}

/**
 * Co-sign when a key is configured; otherwise undefined, which callers spread
 * straight into the envelope so an unsigned build emits no `pq` field at all.
 */
export function maybeCosign(statement) {
	const signer = loadPqAttester();
	return signer ? signer.cosign(statement) : undefined;
}

/** Every key this server trusts: the published list plus its own live key. */
export function trustedPqKeys() {
	const keys = normalizePqKeys(PUBLISHED);
	let live = null;
	try {
		live = loadPqAttester();
	} catch {
		live = null;
	}
	if (live && !keys.some((k) => k.kid === live.kid)) {
		keys.push({ kid: live.kid, alg: PQ_COSIGN_ALG, publicKey: live.publicKey, status: 'active' });
	}
	return keys;
}

/**
 * Purposes whose attestations live only with the buyer. The server never keeps
 * a vanity receipt (its serverSeed is key-equivalent) and keeps only public
 * metadata for a certificate, so the ones issued before the co-signing key was
 * bound can never be backfilled. PQ_COSIGN_REQUIRED therefore covers every
 * attestation the platform holds, and these stay "checked when present": a
 * co-signature that is there must verify, a missing one is reported, not fatal.
 */
export const BUYER_HELD_PQ_PURPOSES = Object.freeze(['vanity-receipt', 'vanity-certificate', 'x402-receipt']);

/**
 * The verification policy server-side verifiers pass to the pure cores.
 * `buyerHeld` is for the BUYER_HELD_PQ_PURPOSES surfaces.
 */
export function pqVerifyPolicy({ buyerHeld = false } = {}) {
	return { keys: trustedPqKeys(), require: buyerHeld ? false : env.PQ_COSIGN_REQUIRED };
}

/** Evaluate an envelope's co-signature under the server policy. */
export function evaluateServerPq(pq, statement) {
	return evaluatePqCosign(pq, statement, pqVerifyPolicy());
}

/**
 * The public document served at /.well-known/three-ws-pq-keys. The key this
 * revision signs with carries `signing: true`, so an operator can confirm a
 * rebind took effect from outside (`npm run pq:attest-key -- bind`). A
 * malformed seed marks nothing and still serves the published list.
 */
export function publishedPqKeysDocument() {
	let live = null;
	try {
		live = loadPqAttester();
	} catch {
		live = null;
	}
	const keys = trustedPqKeys().map((k) => ({
		kid: k.kid,
		alg: PQ_COSIGN_ALG,
		status: k.status,
		publicKey: toBase64url(k.publicKey),
		...(live && k.kid === live.kid ? { signing: true } : {}),
	}));
	return {
		scheme: 'three.ws/pq-cosign/v1',
		alg: PQ_COSIGN_ALG,
		spec: 'https://three.ws/docs/post-quantum',
		required: env.PQ_COSIGN_REQUIRED,
		notRequiredFor: [...BUYER_HELD_PQ_PURPOSES],
		// Every purpose the platform key co-signs, and the ones that only a
		// node operator's own key signs (see packages/node-operator).
		purposes: PQ_PURPOSES.filter((p) => !PQ_OPERATOR_PURPOSES.includes(p)),
		operatorPurposes: [...PQ_OPERATOR_PURPOSES],
		keys,
	};
}

/** Test hook: forget the cached signer so a changed env is re-read. */
export function _resetPqAttesterForTests() {
	cached = undefined;
	cachedSeedText = undefined;
	warnedMissing = false;
	warnedUnpublished = false;
}
