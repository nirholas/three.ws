// Signed hire-fulfillment attestations (work order 523): every settled
// a2a-hire writes a signed {hire_id, outcome, evidence_hash, signed_by} row,
// signed off-chain with the same platform attestation key
// api/_lib/attest-event.js uses for on-chain provenance. These tests pin:
//   - a correctly-signed attestation verifies against the configured key
//   - any tamper (payload, signature, or signer mismatch) fails closed
//   - the recency-weighted fulfillment rate respects the minimum sample gate

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const nacl = require('tweetnacl');

import { verifyHireAttestation, weightedFulfillmentRate, cosignHireAttestation } from '../api/_lib/trust/hire-attestations.js';
import { buildHireAttestationPayload, sortedStringify } from '../api/_lib/a2a-hire-phases.js';
import { loadAttesterKeypair } from '../api/_lib/attest-event.js';
import { pqSignerFromSeed } from '../api/_lib/pq-attester.js';
import { toBase64url } from '../src/shared/pq-cosign.js';
import bs58 from 'bs58';

const kp = nacl.sign.keyPair();
const TEST_SEED = JSON.stringify(Array.from(kp.secretKey));

beforeEach(() => {
	process.env.ATTEST_AGENT_SECRET_KEY = TEST_SEED;
});

afterEach(() => {
	delete process.env.ATTEST_AGENT_SECRET_KEY;
});

function signWithPlatformKey(payload) {
	const keypair = loadAttesterKeypair();
	const message = Buffer.from(sortedStringify(payload), 'utf8');
	return Buffer.from(nacl.sign.detached(message, keypair.secretKey)).toString('base64');
}

describe('verifyHireAttestation', () => {
	it('verifies a signature produced with the configured platform attester key', () => {
		const keypair = loadAttesterKeypair();
		const payload = buildHireAttestationPayload({
			hireId: 'h1',
			paymentSignature: 'PAYSIG',
			outcome: 'delivered',
			evidenceHash: 'abc123',
			signedBy: keypair.publicKey.toBase58(),
		});
		const signature = signWithPlatformKey(payload);
		expect(verifyHireAttestation({ payload, signature, signedBy: payload.signed_by })).toBe(true);
	});

	it('rejects a payload tampered after signing', () => {
		const keypair = loadAttesterKeypair();
		const payload = buildHireAttestationPayload({
			hireId: 'h1',
			paymentSignature: 'PAYSIG',
			outcome: 'delivered',
			evidenceHash: 'abc123',
			signedBy: keypair.publicKey.toBase58(),
		});
		const signature = signWithPlatformKey(payload);
		const tampered = { ...payload, outcome: 'disputed' };
		expect(verifyHireAttestation({ payload: tampered, signature, signedBy: payload.signed_by })).toBe(false);
	});

	it('rejects a signature minted by a different key', () => {
		const keypair = loadAttesterKeypair();
		const payload = buildHireAttestationPayload({
			hireId: 'h1',
			paymentSignature: null,
			outcome: 'failed',
			evidenceHash: 'xyz',
			signedBy: keypair.publicKey.toBase58(),
		});
		const impostor = nacl.sign.keyPair();
		const message = Buffer.from(sortedStringify(payload), 'utf8');
		const forged = Buffer.from(nacl.sign.detached(message, impostor.secretKey)).toString('base64');
		expect(verifyHireAttestation({ payload, signature: forged, signedBy: payload.signed_by })).toBe(false);
	});

	it('rejects a signed_by claim that does not match the current platform key', () => {
		const payload = buildHireAttestationPayload({
			hireId: 'h1',
			paymentSignature: null,
			outcome: 'delivered',
			evidenceHash: 'abc123',
			signedBy: 'SomeOtherPubkeyNotThePlatformAttester1111',
		});
		const signature = signWithPlatformKey({ ...payload, signed_by: loadAttesterKeypair().publicKey.toBase58() });
		expect(verifyHireAttestation({ payload, signature, signedBy: payload.signed_by })).toBe(false);
	});

	it('fails closed on malformed input instead of throwing', () => {
		expect(verifyHireAttestation({ payload: null, signature: 'not-base64', signedBy: 'x' })).toBe(false);
		expect(verifyHireAttestation({ payload: {}, signature: undefined, signedBy: undefined })).toBe(false);
	});
});

describe('ML-DSA-87 co-signature (post-quantum)', () => {
	const pqSigner = pqSignerFromSeed(new Uint8Array(32).fill(31));
	const keys = [{ alg: 'ML-DSA-87', kid: pqSigner.kid, publicKey: toBase64url(pqSigner.publicKey) }];
	function signedAttestation(fields = {}) {
		const payload = buildHireAttestationPayload({
			hireId: 'h1',
			paymentSignature: 'PAYSIG',
			outcome: 'delivered',
			evidenceHash: 'abc123',
			signedBy: loadAttesterKeypair().publicKey.toBase58(),
			...fields,
		});
		const message = Buffer.from(sortedStringify(payload), 'utf8');
		const pq = pqSigner.cosign({ purpose: 'hire-attestation', issuer: payload.signed_by, message });
		return { payload, signature: signWithPlatformKey(payload), signedBy: payload.signed_by, pq };
	}

	it('verifies a co-signed attestation under the pinned key, even when required', () => {
		expect(verifyHireAttestation(signedAttestation(), { pq: { keys, require: true } })).toBe(true);
	});

	it('a stripped co-signature fails only when the policy requires one', () => {
		const { pq, ...classical } = signedAttestation();
		expect(pq).toBeTruthy();
		expect(verifyHireAttestation(classical, { pq: { keys } })).toBe(true);
		expect(verifyHireAttestation(classical, { pq: { keys, require: true } })).toBe(false);
	});

	it('backfills a co-signature onto a stored attestation that then verifies under require', () => {
		const { pq: _pq, ...classical } = signedAttestation();
		const pq = cosignHireAttestation(classical, pqSigner, { trustedSigner: classical.signedBy });
		expect(verifyHireAttestation({ ...classical, pq }, { pq: { keys, require: true } })).toBe(true);
	});

	it('verifies against an explicitly pinned public key without loading the secret key', () => {
		const record = signedAttestation();
		const platform = record.signedBy;
		delete process.env.ATTEST_AGENT_SECRET_KEY;
		expect(verifyHireAttestation(record, { trustedSigner: platform, pq: { keys, require: true } })).toBe(true);
		expect(verifyHireAttestation(record, { trustedSigner: bs58.encode(nacl.sign.keyPair().publicKey), pq: { keys } })).toBe(false);
		expect(verifyHireAttestation(record, { pq: { keys } })).toBe(false);
	});

	it('refuses to backfill a forged, foreign or already co-signed attestation', () => {
		const { pq, ...classical } = signedAttestation();
		const platform = classical.signedBy;
		const forged = { ...classical, payload: { ...classical.payload, outcome: 'failed' } };
		expect(() => cosignHireAttestation(forged, pqSigner, { trustedSigner: platform })).toThrow(/does not verify/);
		const other = nacl.sign.keyPair();
		const otherKey = bs58.encode(other.publicKey);
		const payload = { ...classical.payload, signed_by: otherKey };
		const sig = Buffer.from(nacl.sign.detached(Buffer.from(sortedStringify(payload), 'utf8'), other.secretKey)).toString('base64');
		expect(() => cosignHireAttestation({ payload, signature: sig, signedBy: otherKey }, pqSigner, { trustedSigner: platform })).toThrow(/not the platform attester/);
		expect(() => cosignHireAttestation({ ...classical, pq }, pqSigner, { trustedSigner: platform })).toThrow(/already co-signed/);
	});

	it('a co-signature moved onto another outcome, or by an unpinned key, fails', () => {
		const delivered = signedAttestation();
		const failed = signedAttestation({ outcome: 'failed' });
		expect(verifyHireAttestation({ ...failed, pq: delivered.pq }, { pq: { keys } })).toBe(false);
		const stranger = pqSignerFromSeed(new Uint8Array(32).fill(32));
		expect(verifyHireAttestation(signedAttestation(), { pq: { keys: [{ alg: 'ML-DSA-87', kid: stranger.kid, publicKey: toBase64url(stranger.publicKey) }] } })).toBe(false);
	});
});

describe('recordHireAttestation', () => {
	const savedPq = process.env.PQ_ATTEST_SEED;
	afterEach(() => {
		if (savedPq === undefined) delete process.env.PQ_ATTEST_SEED;
		else process.env.PQ_ATTEST_SEED = savedPq;
		vi.doUnmock('../api/_lib/db.js');
		vi.resetModules();
	});

	it('stores the ML-DSA-87 co-signature beside the ed25519 signature', async () => {
		const pqSeed = new Uint8Array(32).fill(33);
		process.env.PQ_ATTEST_SEED = toBase64url(pqSeed);
		const calls = [];
		vi.resetModules();
		vi.doMock('../api/_lib/db.js', () => ({
			sql: async (strings, ...values) => {
				calls.push({ text: strings.join('?'), values });
				return [{ id: 1, hire_id: values[0] }];
			},
		}));
		const mod = await import('../api/_lib/trust/hire-attestations.js');
		const pqMod = await import('../api/_lib/pq-attester.js');
		await mod.recordHireAttestation({ id: '00000000-0000-4000-8000-000000000001', payment_signature: 'PAYSIG' }, { phase: 'recorded' });
		expect(calls).toHaveLength(1);
		expect(calls[0].text).toMatch(/payload, pq\)/);
		const [, paySig, outcome, evidenceHash, signedBy, signature, payloadJson, pqJson] = calls[0].values;
		const pq = JSON.parse(pqJson);
		expect(pq.kid).toBe(pqSignerFromSeed(pqSeed).kid);
		const payload = JSON.parse(payloadJson);
		expect({ paySig, outcome, evidenceHash, signedBy }).toMatchObject({ paySig: 'PAYSIG', outcome: 'delivered', signedBy: payload.signed_by });
		expect(mod.verifyHireAttestation({ payload, signature, signedBy, pq }, { pq: pqMod.pqVerifyPolicy() })).toBe(true);
		expect(mod.verifyHireAttestation({ payload, signature, signedBy, pq }, { pq: { keys: pqMod.trustedPqKeys(), require: true } })).toBe(true);
	});
});

describe('weightedFulfillmentRate', () => {
	const DAY = 86_400_000;
	const now = Date.now();

	it('returns null rate with no records', () => {
		expect(weightedFulfillmentRate([], { now })).toEqual({ rate: null, sampleSize: 0, weightedSampleSize: 0 });
	});

	it('scores an all-delivered recent history at 100%', () => {
		const records = Array.from({ length: 5 }, () => ({ outcome: 'delivered', created_at: new Date(now) }));
		const r = weightedFulfillmentRate(records, { now });
		expect(r.rate).toBeCloseTo(1, 9);
		expect(r.sampleSize).toBe(5);
	});

	it('never counts disputed as delivered', () => {
		const records = [
			{ outcome: 'delivered', created_at: new Date(now) },
			{ outcome: 'disputed', created_at: new Date(now) },
		];
		const r = weightedFulfillmentRate(records, { now });
		expect(r.rate).toBeCloseTo(0.5, 9);
	});

	it('weights recent attestations more than old ones (recency decay)', () => {
		const recentGood = [
			{ outcome: 'delivered', created_at: new Date(now) },
			{ outcome: 'delivered', created_at: new Date(now) },
			{ outcome: 'failed', created_at: new Date(now - 300 * DAY) },
		];
		const r = weightedFulfillmentRate(recentGood, { halfLifeDays: 30, now });
		// the old failure is decayed to near-zero weight at a 30-day half-life
		// after 300 days, so the rate should sit close to 1, not 2/3.
		expect(r.rate).toBeGreaterThan(0.9);
		expect(r.sampleSize).toBe(3);
	});
});
