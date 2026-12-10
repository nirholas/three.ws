/**
 * The operator's post-quantum key: ML-DSA-87 (FIPS 204), used to co-sign what
 * the ed25519 identity signs (three.ws/pq-cosign/v1, see ./pq-cosign.js).
 *
 * Why it exists. A node's work receipts and its registration are signed with
 * ed25519, which a quantum computer breaks. A receipt that outlives the
 * classical key it was signed with can then be forged after the fact, so each
 * receipt also carries an ML-DSA-87 co-signature over the same bytes.
 *
 * Two purposes are used, both with the node's base58 ed25519 public key as the
 * issuer:
 *
 *   node-register  proof of possession, signed over the registration statement
 *                  (threews-node-register-pq:{node}:{registeredAt}:{kid})
 *   node-result    detached co-signature over the receipt's `payload` string
 *
 * The key is generated once and stored in a sibling of the identity file
 * (node-identity.pq.json, mode 0600), keyed to the node's ed25519 public key.
 * The platform pins the first key a node registers (trust on first use) and
 * has no rotation yet, so back this file up with the identity file.
 */

import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import {
	PQ_COSIGN_ALG,
	PQ_SEED_BYTES,
	fromBase64url,
	pqCosignMessage,
	pqKeyId,
	toBase64url,
} from './pq-cosign.js';

const enc = new TextEncoder();

/** The exact statement the registration proof and the ed25519 vouch both sign. */
export function registrationStatement(nodePublicKey, registeredAt, kid) {
	return `threews-node-register-pq:${nodePublicKey}:${registeredAt}:${kid}`;
}

/**
 * An ML-DSA-87 signer from a 32-byte seed (a fresh random one when omitted).
 * @param {Uint8Array} [seed]
 */
export function createPqIdentity(seed) {
	const bytes = seed === undefined ? randomBytes(PQ_SEED_BYTES) : Uint8Array.from(seed);
	if (bytes.length !== PQ_SEED_BYTES) {
		throw new Error(`an ML-DSA-87 seed is ${PQ_SEED_BYTES} bytes, got ${bytes.length}`);
	}
	const { publicKey, secretKey } = ml_dsa87.keygen(bytes);
	const kid = pqKeyId(publicKey);
	return {
		alg: PQ_COSIGN_ALG,
		kid,
		publicKey,
		publicKeyB64u: toBase64url(publicKey),
		seed: bytes,
		/** Co-sign `message` for `purpose` as `issuer`; returns the {v, alg, kid, sig} envelope. */
		cosign({ purpose, issuer, message }) {
			const sig = ml_dsa87.sign(pqCosignMessage({ purpose, issuer, message }), secretKey);
			return { v: 1, alg: PQ_COSIGN_ALG, kid, sig: toBase64url(sig) };
		},
	};
}

/** Where the seed lives: a sibling of the identity file, `node-identity.json` -> `node-identity.pq.json`. */
export function pqIdentityPath(identityPath) {
	return identityPath.replace(/\.json$/i, '') + '.pq.json';
}

function parseSeed(text, label) {
	let seed;
	try {
		seed = fromBase64url(String(text).trim());
	} catch {
		throw new Error(`${label} is not valid base64url`);
	}
	if (seed.length !== PQ_SEED_BYTES) {
		throw new Error(`${label} must decode to ${PQ_SEED_BYTES} bytes, got ${seed.length}`);
	}
	return seed;
}

/**
 * Resolve this node's ML-DSA-87 key: OPERATOR_PQ_SEED if set, otherwise the
 * persisted seed for this ed25519 identity, otherwise generate and persist one.
 * A malformed seed throws: silently minting another key would orphan the one
 * the platform has already pinned.
 *
 * @returns {{ pq: ReturnType<typeof createPqIdentity>, source: 'env'|'file'|'generated' }}
 */
export function resolvePqIdentity({ nodePublicKey, identityPath, envSeed }) {
	if (envSeed) return { pq: createPqIdentity(parseSeed(envSeed, 'OPERATOR_PQ_SEED')), source: 'env' };
	if (!identityPath) return { pq: createPqIdentity(), source: 'generated' };

	const file = pqIdentityPath(identityPath);
	if (existsSync(file)) {
		let saved;
		try {
			saved = JSON.parse(readFileSync(file, 'utf8'));
		} catch (err) {
			throw new Error(`${file} is not valid JSON (${err.message}); fix or remove it to generate a new pq key`);
		}
		if (saved?.publicKey === nodePublicKey) {
			return { pq: createPqIdentity(parseSeed(saved.pqSeedB64u, `pq seed in ${file}`)), source: 'file' };
		}
	}
	const pq = createPqIdentity();
	writeFileSync(
		file,
		JSON.stringify({ publicKey: nodePublicKey, kid: pq.kid, pqSeedB64u: toBase64url(pq.seed) }, null, 2),
		{ mode: 0o600 },
	);
	chmodSync(file, 0o600);
	return { pq, source: 'generated' };
}

/**
 * The `pq` object of a registration request: the ML-DSA-87 public key, a proof
 * the operator holds it (a node-register co-signature), and the node's ed25519
 * signature vouching for it. The vouch is what stops a captured registration
 * being replayed with someone else's key swapped in.
 */
export function pqRegistration(identity, pq, registeredAt) {
	const statement = registrationStatement(identity.publicKey, registeredAt, pq.kid);
	return {
		publicKey: pq.publicKeyB64u,
		proof: pq.cosign({ purpose: 'node-register', issuer: identity.publicKey, message: enc.encode(statement) }),
		signature: identity.signText(statement),
	};
}
