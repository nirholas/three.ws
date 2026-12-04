// Vanity attestations co-signed with ML-DSA-87 (three.ws/pq-cosign/v1).
//
// A verifiable-grind receipt and a proof-of-grind certificate are the buyer's
// only evidence that a vanity key was ground fresh and never kept. Both were
// signed with Ed25519 alone, so anyone who breaks the curve could mint a
// "provably fair" receipt for a key they logged. The properties a buyer relies on:
//   * a co-signed receipt / certificate verifies under the published key
//   * the co-signature never changes the Ed25519 bytes (old verifiers still pass)
//   * a co-signature lifted onto another attestation, or under an unknown key,
//     always fails once a policy is supplied
//   * a stripped co-signature fails only where one is required (the downgrade)
//   * without a policy the check is reported but never counted toward `valid`

import { describe, it, expect } from 'vitest';
import bs58 from 'bs58';
import { ed25519 } from '@noble/curves/ed25519.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import {
	PROTOCOL_VERSION,
	commitToSeed,
	deriveMasterSeed,
	grindDeterministic,
	signReceipt,
	verifyReceiptSignature,
	verifyVanityReceipt,
	RECEIPT_PQ_PURPOSE,
} from '../src/solana/vanity/verifiable-grind.js';
import {
	buildCertificateCore,
	signCertificate,
	verifyCertificateSignature,
	verifyProofOfGrind,
	CERT_PQ_PURPOSE,
} from '../src/solana/vanity/proof-of-grind.js';
import { expectedAttempts, DIFFICULTY_MODEL } from '../src/solana/vanity/validation.js';
import { pqSignerFromSeed } from '../api/_lib/pq-attester.js';
import { verifyVanityReceipt as sdkVerify } from '../solana-agent-sdk/src/vanity/verify.ts';
import { toBase64url, PQ_COSIGN_ALG, PQ_PURPOSES } from '../src/shared/pq-cosign.js';

const SERVER_SEED = Uint8Array.from({ length: 32 }, (_, i) => i);
const CLIENT_SEED = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);
const REQUEST_NONCE = Uint8Array.from({ length: 16 }, (_, i) => i * 3);
const SIGNING_SEED = Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 1) & 0xff);
const SERVICE_KEY = bs58.encode(ed25519.getPublicKey(SIGNING_SEED));
const PQ = pqSignerFromSeed(new Uint8Array(32).fill(21));
const STRANGER = pqSignerFromSeed(new Uint8Array(32).fill(22));
const KEYS = [{ alg: PQ_COSIGN_ALG, kid: PQ.kid, publicKey: toBase64url(PQ.publicKey) }];

function receiptCore(prefix = 'a') {
	const masterSeed = deriveMasterSeed({ serverSeed: SERVER_SEED, clientSeed: CLIENT_SEED, requestNonce: REQUEST_NONCE });
	const result = grindDeterministic({ masterSeed, prefix, suffix: '', ignoreCase: false, maxAttempts: 500000 });
	return {
		protocol: PROTOCOL_VERSION,
		commitment: commitToSeed(SERVER_SEED),
		serverSeed: bytesToHex(SERVER_SEED),
		clientSeed: bytesToHex(CLIENT_SEED),
		requestNonce: bytesToHex(REQUEST_NONCE),
		pattern: { prefix, suffix: '', ignoreCase: false },
		address: result.address,
		winningIndex: result.index,
		attempts: result.attempts,
		durationMs: 7,
		difficulty: { expectedAttempts: Math.round(expectedAttempts(prefix, '', false)), model: DIFFICULTY_MODEL },
		network: 'solana',
		ts: '2026-12-04T00:00:00.000Z',
	};
}

function certCore(address) {
	return buildCertificateCore({
		address,
		pattern: { prefix: address.slice(0, 2), suffix: null, ignoreCase: false },
		format: 'keypair',
		attempts: 1234,
		delivery: { sealed: false },
		nonce: '00112233445566778899aabbccddeeff',
		issuedAt: '2026-12-04T00:00:00.000Z',
		keyId: 'test-key',
	});
}

const check = (result, id) => result.checks.find((c) => c.id === id);

describe('pq-cosign purposes', () => {
	it('registers the two vanity purposes', () => {
		expect(PQ_PURPOSES).toContain(RECEIPT_PQ_PURPOSE);
		expect(PQ_PURPOSES).toContain(CERT_PQ_PURPOSE);
	});
});

describe('verifiable-grind receipt co-signature', () => {
	const plain = signReceipt({ core: receiptCore(), signingSeed: SIGNING_SEED });
	const cosigned = signReceipt({ core: receiptCore(), signingSeed: SIGNING_SEED, pq: PQ });

	it('attaches an ML-DSA-87 co-signature without touching the Ed25519 signature', () => {
		expect(cosigned.pq).toMatchObject({ v: 1, alg: 'ML-DSA-87', kid: PQ.kid });
		expect(cosigned.signature).toBe(plain.signature);
		expect(verifyReceiptSignature(cosigned, SERVICE_KEY)).toBe(true);
	});

	it('verifies under the published key', () => {
		const r = verifyVanityReceipt(cosigned, { servicePublicKey: SERVICE_KEY, pq: { keys: KEYS } });
		expect(check(r, 'pqCosign').pass).toBe(true);
		expect(r.valid).toBe(true);
	});

	it('fails a co-signature under a key that is not published', () => {
		const forged = signReceipt({ core: receiptCore(), signingSeed: SIGNING_SEED, pq: STRANGER });
		const r = verifyVanityReceipt(forged, { servicePublicKey: SERVICE_KEY, pq: { keys: KEYS } });
		expect(check(r, 'pqCosign').pass).toBe(false);
		expect(check(r, 'pqCosign').detail).toContain('pq_key_unknown');
		expect(r.valid).toBe(false);
	});

	it('fails a co-signature lifted from another receipt', () => {
		const other = signReceipt({ core: { ...receiptCore(), durationMs: 8 }, signingSeed: SIGNING_SEED, pq: PQ });
		const spliced = { ...cosigned, pq: other.pq };
		const r = verifyVanityReceipt(spliced, { servicePublicKey: SERVICE_KEY, pq: { keys: KEYS } });
		expect(check(r, 'signature').pass).toBe(true);
		expect(check(r, 'pqCosign').detail).toContain('pq_signature_invalid');
		expect(r.valid).toBe(false);
	});

	it('fails a stripped co-signature only when one is required', () => {
		const optional = verifyVanityReceipt(plain, { servicePublicKey: SERVICE_KEY, pq: { keys: KEYS } });
		expect(check(optional, 'pqCosign')).toBeUndefined();
		expect(optional.valid).toBe(true);
		const required = verifyVanityReceipt(plain, { servicePublicKey: SERVICE_KEY, pq: { keys: KEYS, require: true } });
		expect(check(required, 'pqCosign').pass).toBe(false);
		expect(required.valid).toBe(false);
	});

	it('reports but does not count an unverifiable co-signature when no policy is given', () => {
		const r = verifyVanityReceipt(cosigned, { servicePublicKey: SERVICE_KEY });
		expect(check(r, 'pqCosign').pass).toBe(false);
		expect(check(r, 'pqCosign').detail).toContain('three-ws-pq-keys');
		expect(r.valid).toBe(true);
	});
});

describe('proof-of-grind certificate co-signature', () => {
	const address = bs58.encode(ed25519.getPublicKey(new Uint8Array(32).fill(5)));
	const plain = signCertificate({ core: certCore(address), signingSeed: SIGNING_SEED, keyId: 'test-key' });
	const cosigned = signCertificate({ core: certCore(address), signingSeed: SIGNING_SEED, keyId: 'test-key', pq: PQ });
	const opts = { servicePublicKey: SERVICE_KEY, now: Date.parse('2026-12-04T00:01:00.000Z') };

	it('attaches an ML-DSA-87 co-signature without touching the Ed25519 signature', () => {
		expect(cosigned.pq.kid).toBe(PQ.kid);
		expect(cosigned.signature).toBe(plain.signature);
		expect(verifyCertificateSignature(cosigned, SERVICE_KEY)).toBe(true);
	});

	it('verifies under the published key and fails under an unknown one', () => {
		const good = verifyProofOfGrind(cosigned, { ...opts, pq: { keys: KEYS } });
		expect(check(good, 'pqCosign').pass).toBe(true);
		const forged = signCertificate({ core: certCore(address), signingSeed: SIGNING_SEED, keyId: 'test-key', pq: STRANGER });
		const bad = verifyProofOfGrind(forged, { ...opts, pq: { keys: KEYS } });
		expect(check(bad, 'pqCosign').pass).toBe(false);
		expect(bad.valid).toBe(false);
	});

	it('cannot replay a receipt co-signature as a certificate co-signature', () => {
		const receipt = signReceipt({ core: receiptCore(), signingSeed: SIGNING_SEED, pq: PQ });
		const r = verifyProofOfGrind({ ...cosigned, pq: receipt.pq }, { ...opts, pq: { keys: KEYS } });
		expect(check(r, 'pqCosign').pass).toBe(false);
		expect(r.valid).toBe(false);
	});

	it('fails a stripped co-signature only when one is required', () => {
		expect(check(verifyProofOfGrind(plain, { ...opts, pq: { keys: KEYS } }), 'pqCosign')).toBeUndefined();
		const r = verifyProofOfGrind(plain, { ...opts, pq: { keys: KEYS, require: true } });
		expect(check(r, 'pqCosign').detail).toContain('downgrade');
		expect(r.valid).toBe(false);
	});
});

describe('@three-ws/solana-agent SDK parity', () => {
	const cosigned = signReceipt({ core: receiptCore(), signingSeed: SIGNING_SEED, pq: PQ });
	const plain = signReceipt({ core: receiptCore(), signingSeed: SIGNING_SEED });

	it('verifies a server co-signature byte for byte', () => {
		const r = sdkVerify(cosigned, { servicePublicKey: SERVICE_KEY, pq: { keys: KEYS } });
		expect(check(r, 'pqCosign').pass).toBe(true);
		expect(r.valid).toBe(true);
	});

	it('rejects an unknown key and a stripped co-signature when required', () => {
		const forged = signReceipt({ core: receiptCore(), signingSeed: SIGNING_SEED, pq: STRANGER });
		expect(sdkVerify(forged, { servicePublicKey: SERVICE_KEY, pq: { keys: KEYS } }).valid).toBe(false);
		expect(sdkVerify(plain, { servicePublicKey: SERVICE_KEY, pq: { keys: KEYS, require: true } }).valid).toBe(false);
		expect(sdkVerify(plain, { servicePublicKey: SERVICE_KEY, pq: { keys: KEYS } }).valid).toBe(true);
	});

	it('reports but does not count a co-signature it was given no keys for', () => {
		const r = sdkVerify(cosigned, { servicePublicKey: SERVICE_KEY });
		expect(check(r, 'pqCosign').pass).toBe(false);
		expect(r.valid).toBe(true);
	});
});
