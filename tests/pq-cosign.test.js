import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import {
	PQ_COSIGN_ALG,
	evaluatePqCosign,
	normalizePqKeys,
	pqCosignMessage,
	pqKeyId,
	toBase64url,
	verifyPqCosign,
} from '../src/shared/pq-cosign.js';
import {
	pqSignerFromSeed,
	loadPqAttester,
	maybeCosign,
	publishedPqKeysDocument,
	trustedPqKeys,
	pqVerifyPolicy,
	BUYER_HELD_PQ_PURPOSES,
	_resetPqAttesterForTests,
} from '../api/_lib/pq-attester.js';

const seed = new Uint8Array(32).fill(7);
const signer = pqSignerFromSeed(seed);
const keys = [{ alg: PQ_COSIGN_ALG, kid: signer.kid, publicKey: toBase64url(signer.publicKey), status: 'active' }];
const statement = { purpose: 'run-receipt', issuer: 'Issuer1111111111111111111111111111111111111', message: new TextEncoder().encode('the statement') };

describe('pq-cosign core', () => {
	it('derives the same public key natively and in noble from one seed', () => {
		expect(toBase64url(signer.publicKey)).toBe(toBase64url(ml_dsa87.keygen(seed).publicKey));
		expect(signer.kid).toMatch(/^mldsa87:[0-9a-f]{32}$/);
		expect(signer.kid).toBe(pqKeyId(signer.publicKey));
	});

	it('verifies a native co-signature with the isomorphic noble verifier', () => {
		const pq = signer.cosign(statement);
		expect(pq).toMatchObject({ v: 1, alg: 'ML-DSA-87', kid: signer.kid });
		expect(verifyPqCosign(pq, { ...statement, keys })).toEqual({ ok: true, reason: 'ok', kid: signer.kid });
	});

	it('binds the co-signature to the message, the purpose and the issuer', () => {
		const pq = signer.cosign(statement);
		expect(verifyPqCosign(pq, { ...statement, message: new TextEncoder().encode('the statemenT'), keys }).reason).toBe('pq_signature_invalid');
		expect(verifyPqCosign(pq, { ...statement, purpose: 'agent-manifest', keys }).reason).toBe('pq_signature_invalid');
		expect(verifyPqCosign(pq, { ...statement, issuer: 'Other111111111111111111111111111111111111111', keys }).reason).toBe('pq_signature_invalid');
	});

	it('rejects a key id that is not in the trusted list', () => {
		const stranger = pqSignerFromSeed(new Uint8Array(32).fill(9));
		const pq = stranger.cosign(statement);
		expect(verifyPqCosign(pq, { ...statement, keys }).reason).toBe('pq_key_unknown');
	});

	it('rejects a forged co-signature that relabels a stranger key with the trusted kid', () => {
		const stranger = pqSignerFromSeed(new Uint8Array(32).fill(9));
		const pq = { ...stranger.cosign(statement), kid: signer.kid };
		expect(verifyPqCosign(pq, { ...statement, keys }).reason).toBe('pq_signature_invalid');
	});

	it('normalizes idempotently, so a normalized list verifies like the published one', () => {
		const once = normalizePqKeys(keys);
		expect(normalizePqKeys(once)).toEqual(once);
		expect(verifyPqCosign(signer.cosign(statement), { ...statement, keys: once }).ok).toBe(true);
	});

	it('drops a key list entry whose kid does not match its key', () => {
		const stranger = pqSignerFromSeed(new Uint8Array(32).fill(9));
		const aliased = [{ alg: PQ_COSIGN_ALG, kid: signer.kid, publicKey: toBase64url(stranger.publicKey) }];
		expect(normalizePqKeys(aliased)).toEqual([]);
	});

	it('refuses malformed, truncated and wrong-algorithm co-signatures without throwing', () => {
		const pq = signer.cosign(statement);
		expect(verifyPqCosign({ ...pq, sig: pq.sig.slice(0, 100) }, { ...statement, keys }).reason).toBe('pq_malformed');
		expect(verifyPqCosign({ ...pq, sig: '***' }, { ...statement, keys }).reason).toBe('pq_malformed');
		expect(verifyPqCosign({ ...pq, alg: 'ML-DSA-65' }, { ...statement, keys }).reason).toBe('pq_unsupported');
		expect(verifyPqCosign({ ...pq, v: 2 }, { ...statement, keys }).reason).toBe('pq_unsupported');
	});

	it('refuses an unknown purpose and a multi-line issuer', () => {
		expect(() => pqCosignMessage({ ...statement, purpose: 'anything' })).toThrow(/unknown purpose/);
		expect(() => pqCosignMessage({ ...statement, issuer: 'a\nrun-receipt' })).toThrow(/single-line/);
	});

	it('applies the policy: absent passes only when not required, invalid always fails', () => {
		expect(evaluatePqCosign(undefined, statement, { keys })).toMatchObject({ ok: true, present: false, reason: 'pq_absent' });
		expect(evaluatePqCosign(undefined, statement, { keys, require: true })).toMatchObject({ ok: false, reason: 'pq_required' });
		const bad = { ...signer.cosign(statement), sig: signer.cosign({ ...statement, message: 'x' }).sig };
		expect(evaluatePqCosign(bad, statement, { keys })).toMatchObject({ ok: false, present: true, reason: 'pq_signature_invalid' });
		expect(evaluatePqCosign(signer.cosign(statement), statement, { keys, require: true })).toMatchObject({ ok: true, verified: true });
	});
});

describe('pq-attester (server signer)', () => {
	const saved = { seed: process.env.PQ_ATTEST_SEED, req: process.env.PQ_COSIGN_REQUIRED };
	beforeEach(() => _resetPqAttesterForTests());
	afterEach(() => {
		if (saved.seed === undefined) delete process.env.PQ_ATTEST_SEED;
		else process.env.PQ_ATTEST_SEED = saved.seed;
		if (saved.req === undefined) delete process.env.PQ_COSIGN_REQUIRED;
		else process.env.PQ_COSIGN_REQUIRED = saved.req;
		_resetPqAttesterForTests();
	});

	it('returns null and emits no co-signature when no seed is configured', () => {
		delete process.env.PQ_ATTEST_SEED;
		expect(loadPqAttester()).toBeNull();
		expect(maybeCosign(statement)).toBeUndefined();
	});

	it('fails loudly on a malformed seed instead of silently signing classical-only', () => {
		process.env.PQ_ATTEST_SEED = 'not/base64url+';
		expect(() => loadPqAttester()).toThrow(/base64url/);
		_resetPqAttesterForTests();
		process.env.PQ_ATTEST_SEED = toBase64url(new Uint8Array(16));
		expect(() => loadPqAttester()).toThrow(/32 bytes/);
	});

	it('co-signs with the configured seed and trusts its own live key', () => {
		process.env.PQ_ATTEST_SEED = toBase64url(seed);
		const pq = maybeCosign(statement);
		expect(pq.kid).toBe(signer.kid);
		expect(evaluatePqCosign(pq, statement, { keys: trustedPqKeys(), require: true }).ok).toBe(true);
		const doc = publishedPqKeysDocument();
		expect(doc.keys.map((k) => k.kid)).toContain(signer.kid);
		expect(doc.required).toBe(false);
	});

	// Requiring a co-signature is the only defence against an ed25519 forger
	// who leaves it off, but vanity receipts and certificates live only with
	// the buyer: the server never keeps them (a receipt's serverSeed is
	// key-equivalent), so the ones issued before the key was bound can never be
	// co-signed. The requirement covers every attestation the platform holds
	// and backfills, and buyer-held proofs stay "checked when present".
	it('requires a co-signature for platform-held attestations only', () => {
		process.env.PQ_ATTEST_SEED = toBase64url(seed);
		process.env.PQ_COSIGN_REQUIRED = '1';
		expect(pqVerifyPolicy().require).toBe(true);
		expect(pqVerifyPolicy({ buyerHeld: true }).require).toBe(false);
		expect(pqVerifyPolicy({ buyerHeld: true }).keys.map((k) => k.kid)).toContain(signer.kid);
		expect(evaluatePqCosign(undefined, statement, pqVerifyPolicy()).reason).toBe('pq_required');
		expect(evaluatePqCosign(undefined, statement, pqVerifyPolicy({ buyerHeld: true })).reason).toBe('pq_absent');
		const doc = publishedPqKeysDocument();
		expect(doc.required).toBe(true);
		expect(doc.notRequiredFor).toEqual(['vanity-receipt', 'vanity-certificate', 'x402-receipt']);
		expect(BUYER_HELD_PQ_PURPOSES).toEqual(doc.notRequiredFor);
	});

	it('picks up a rotated seed without a restart', () => {
		process.env.PQ_ATTEST_SEED = toBase64url(seed);
		expect(loadPqAttester().kid).toBe(signer.kid);
		const next = crypto.randomBytes(32);
		process.env.PQ_ATTEST_SEED = toBase64url(next);
		expect(loadPqAttester().kid).toBe(pqSignerFromSeed(new Uint8Array(next)).kid);
	});
});
