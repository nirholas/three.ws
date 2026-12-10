/**
 * The operator's ML-DSA-87 key (three.ws/pq-cosign/v1): generation, persistence
 * beside the ed25519 identity, the registration proof, and the co-signature on
 * work receipts. The platform half is covered in tests/node-operator-pq.test.js.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, statSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIdentity, resolveIdentity } from '../src/identity.js';
import { createPqIdentity, pqIdentityPath, resolvePqIdentity, pqRegistration, registrationStatement } from '../src/pq-identity.js';
import { signResult, verifyReceipt, verifyReceiptPq } from '../src/signing.js';
import { verifyPqCosign, pqKeyId, fromBase64url, PQ_PUBLIC_KEY_BYTES, PQ_SIGNATURE_BYTES } from '../src/pq-cosign.js';

let dir;
beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'node-pq-'));
});
afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const facts = {
	jobId: 'job-1',
	model: 'Xenova/all-MiniLM-L6-v2',
	prompt: 'hello',
	output: { kind: 'text-embedding', embedding: [0.1, 0.2] },
	startedAt: 1000,
	finishedAt: 1500,
};

describe('createPqIdentity', () => {
	it('derives the same key from the same 32-byte seed', () => {
		const seed = new Uint8Array(32).map((_, i) => (i * 7 + 1) % 256);
		const a = createPqIdentity(seed);
		const b = createPqIdentity(seed);
		expect(a.kid).toBe(b.kid);
		expect(a.publicKey).toEqual(b.publicKey);
		expect(a.kid).toMatch(/^mldsa87:[0-9a-f]{32}$/);
		expect(a.publicKey.length).toBe(PQ_PUBLIC_KEY_BYTES);
		expect(a.kid).toBe(pqKeyId(a.publicKey));
	});

	it('generates a fresh key when no seed is given', () => {
		expect(createPqIdentity().kid).not.toBe(createPqIdentity().kid);
	});

	it('rejects a seed of the wrong length', () => {
		expect(() => createPqIdentity(new Uint8Array(16))).toThrow(/32 bytes/);
	});

	it('produces co-signatures the platform construction verifies', () => {
		const pq = createPqIdentity();
		const message = new TextEncoder().encode('bytes');
		const env = pq.cosign({ purpose: 'node-result', issuer: 'NodeKey', message });
		expect(env).toMatchObject({ v: 1, alg: 'ML-DSA-87', kid: pq.kid });
		expect(fromBase64url(env.sig).length).toBe(PQ_SIGNATURE_BYTES);
		const keys = [{ kid: pq.kid, alg: 'ML-DSA-87', publicKey: pq.publicKeyB64u, status: 'active' }];
		expect(verifyPqCosign(env, { purpose: 'node-result', issuer: 'NodeKey', message, keys }).ok).toBe(true);
		expect(verifyPqCosign(env, { purpose: 'node-register', issuer: 'NodeKey', message, keys }).ok).toBe(false);
		expect(verifyPqCosign(env, { purpose: 'node-result', issuer: 'Other', message, keys }).ok).toBe(false);
	});
});

describe('resolvePqIdentity persistence', () => {
	it('writes the seed beside the identity file with mode 0600, and reuses it on restart', () => {
		const identity = createIdentity();
		const identityPath = join(dir, 'node-identity.json');
		const first = resolvePqIdentity({ nodePublicKey: identity.publicKey, identityPath });
		expect(first.source).toBe('generated');
		const file = pqIdentityPath(identityPath);
		expect(file).toBe(join(dir, 'node-identity.pq.json'));
		expect(statSync(file).mode & 0o777).toBe(0o600);
		const second = resolvePqIdentity({ nodePublicKey: identity.publicKey, identityPath });
		expect(second.source).toBe('file');
		expect(second.pq.kid).toBe(first.pq.kid);
	});

	it('does not reuse a key persisted for a different node identity', () => {
		const identityPath = join(dir, 'node-identity.json');
		const a = resolvePqIdentity({ nodePublicKey: createIdentity().publicKey, identityPath });
		const b = resolvePqIdentity({ nodePublicKey: createIdentity().publicKey, identityPath });
		expect(b.source).toBe('generated');
		expect(b.pq.kid).not.toBe(a.pq.kid);
	});

	it('takes an explicit base64url seed from the environment and writes nothing', () => {
		const identity = createIdentity();
		const seed = new Uint8Array(32).map((_, i) => i + 9);
		const envSeed = Buffer.from(seed).toString('base64url');
		const r = resolvePqIdentity({ nodePublicKey: identity.publicKey, identityPath: join(dir, 'node-identity.json'), envSeed });
		expect(r.source).toBe('env');
		expect(r.pq.kid).toBe(createPqIdentity(seed).kid);
		expect(existsSync(pqIdentityPath(join(dir, 'node-identity.json')))).toBe(false);
	});

	it('fails loudly on a malformed environment seed instead of silently using another key', () => {
		expect(() => resolvePqIdentity({ nodePublicKey: createIdentity().publicKey, identityPath: join(dir, 'i.json'), envSeed: 'abc' })).toThrow(/OPERATOR_PQ_SEED/);
	});

	it('fails loudly on a corrupt persisted seed instead of replacing it', () => {
		const identity = createIdentity();
		const identityPath = join(dir, 'node-identity.json');
		writeFileSync(pqIdentityPath(identityPath), JSON.stringify({ publicKey: identity.publicKey, pqSeedB64u: 'zz' }));
		expect(() => resolvePqIdentity({ nodePublicKey: identity.publicKey, identityPath })).toThrow(/pq/i);
		expect(JSON.parse(readFileSync(pqIdentityPath(identityPath), 'utf8')).pqSeedB64u).toBe('zz');
	});
});

describe('resolveIdentity attaches the ML-DSA-87 key', () => {
	it('gives an upgraded node (existing ed25519 file, no pq file) a new pq key and keeps its identity', () => {
		const identityPath = join(dir, 'node-identity.json');
		// The file an operator running the previous release already has.
		const old = createIdentity();
		writeFileSync(identityPath, JSON.stringify({ publicKey: old.publicKey, secretKeyB64: Buffer.from(old.secretKey).toString('base64') }), { mode: 0o600 });
		expect(existsSync(pqIdentityPath(identityPath))).toBe(false);
		const upgraded = resolveIdentity({ identityPath });
		expect(upgraded.source).toBe('file');
		expect(upgraded.identity.publicKey).toBe(old.publicKey);
		expect(upgraded.identity.pq.kid).toMatch(/^mldsa87:/);
		const again = resolveIdentity({ identityPath });
		expect(again.identity.pq.kid).toBe(upgraded.identity.pq.kid);
	});

	it('works with OPERATOR_SECRET_KEY: the pq seed is still persisted beside the identity path', () => {
		const secret = createIdentity().secretKey;
		const identityPath = join(dir, 'node-identity.json');
		const a = resolveIdentity({ envSecret: Buffer.from(secret).toString('base64'), identityPath });
		const b = resolveIdentity({ envSecret: Buffer.from(secret).toString('base64'), identityPath });
		expect(a.source).toBe('env');
		expect(b.identity.pq.kid).toBe(a.identity.pq.kid);
	});
});

describe('signResult co-signature', () => {
	it('adds no pq field for an identity without a pq key (old behaviour)', async () => {
		const receipt = await signResult(createIdentity(), facts);
		expect(receipt.pq).toBeUndefined();
		expect(Object.keys(receipt).sort()).toEqual(['algorithm', 'payload', 'publicKey', 'signature']);
	});

	it('co-signs the same payload bytes the ed25519 signature covers', async () => {
		const identity = createIdentity();
		identity.pq = createPqIdentity();
		const receipt = await signResult(identity, facts);
		expect(verifyReceipt(receipt, identity.publicKey)).toBe(true);
		expect(receipt.pq.kid).toBe(identity.pq.kid);
		expect(verifyReceiptPq(receipt, identity.pq.publicKey)).toBe(true);
	});

	it('verifyReceiptPq rejects another key, a tampered payload and a missing co-signature', async () => {
		const identity = createIdentity();
		identity.pq = createPqIdentity();
		const receipt = await signResult(identity, facts);
		expect(verifyReceiptPq(receipt, createPqIdentity().publicKey)).toBe(false);
		expect(verifyReceiptPq({ ...receipt, payload: `${receipt.payload}0` }, identity.pq.publicKey)).toBe(false);
		const { pq, ...bare } = receipt;
		expect(verifyReceiptPq(bare, identity.pq.publicKey)).toBe(false);
	});
});

describe('pqRegistration', () => {
	it('carries the key, a proof of possession and an ed25519 vouch for the key', () => {
		const identity = createIdentity();
		const pq = createPqIdentity();
		const registeredAt = 1_700_000_000_000;
		const reg = pqRegistration(identity, pq, registeredAt);
		const statement = registrationStatement(identity.publicKey, registeredAt, pq.kid);
		expect(statement).toBe(`threews-node-register-pq:${identity.publicKey}:${registeredAt}:${pq.kid}`);
		expect(reg.publicKey).toBe(pq.publicKeyB64u);
		expect(identity.verify(statement, reg.signature)).toBe(true);
		const keys = [{ kid: pq.kid, alg: 'ML-DSA-87', publicKey: reg.publicKey, status: 'active' }];
		expect(
			verifyPqCosign(reg.proof, { purpose: 'node-register', issuer: identity.publicKey, message: statement, keys }).ok,
		).toBe(true);
	});
});
