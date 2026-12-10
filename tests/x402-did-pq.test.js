// The did:web document publishes the platform's ML-DSA-87 keys beside the
// classical x402 receipt key, so a verifier that resolves
// did:web:<host> can find the key an "x402-receipt" co-signature is made with.
import { describe, it, expect, afterEach } from 'vitest';
import { generatePrivateKey } from 'viem/accounts';

import { PQ_COSIGN_ALG, fromBase64url, pqKeyId, toBase64url, verifyPqCosign } from '../src/shared/pq-cosign.js';
import { pqSignerFromSeed, publishedPqKeysDocument, trustedPqKeys, _resetPqAttesterForTests } from '../api/_lib/pq-attester.js';
import { _resetIssuerForTests } from '../api/_lib/x402/offer-receipt-issuer.js';

process.env.X402_ASSET_MINT_SOLANA ||= 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const { buildDidDocument, validateDidDocument } = await import('../api/x402/did.js');

const saved = {};
for (const k of ['OFFER_RECEIPT_FORMAT', 'OFFER_RECEIPT_SIGNING_PRIVATE_KEY', 'PQ_ATTEST_SEED', 'SERVER_DOMAIN']) saved[k] = process.env[k];

afterEach(() => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	_resetPqAttesterForTests();
	_resetIssuerForTests();
});

function configure({ seed } = {}) {
	process.env.OFFER_RECEIPT_FORMAT = 'eip712';
	process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY = generatePrivateKey();
	process.env.SERVER_DOMAIN = 'three.ws';
	if (seed) process.env.PQ_ATTEST_SEED = toBase64url(seed);
	else delete process.env.PQ_ATTEST_SEED;
	_resetPqAttesterForTests();
	_resetIssuerForTests();
}

const pqMethods = (doc) => doc.verificationMethod.filter((m) => m.publicKeyJwk?.kty === 'AKP');

describe('did:web document post-quantum keys', () => {
	it('publishes every trusted ML-DSA-87 key as a JsonWebKey2020 method with an AKP JWK', async () => {
		configure();
		const doc = await buildDidDocument();
		const methods = pqMethods(doc);
		const trusted = trustedPqKeys();
		expect(methods.length).toBeGreaterThan(0);
		expect(methods.map((m) => m.publicKeyJwk.kid).sort()).toEqual(trusted.map((k) => k.kid).sort());
		for (const m of methods) {
			expect(m).toMatchObject({ type: 'JsonWebKey2020', controller: 'did:web:three.ws' });
			expect(m.id).toBe(`did:web:three.ws#${m.publicKeyJwk.kid}`);
			expect(m.publicKeyJwk.alg).toBe('ML-DSA-87');
			const pub = fromBase64url(m.publicKeyJwk.pub);
			expect(pqKeyId(pub)).toBe(m.publicKeyJwk.kid);
			expect(Object.keys(m.publicKeyJwk).sort()).toEqual(['alg', 'kid', 'kty', 'pub']);
		}
	});

	it('lists the same keys the well-known key document serves', async () => {
		configure({ seed: new Uint8Array(32).fill(5) });
		const doc = await buildDidDocument();
		const wk = publishedPqKeysDocument().keys;
		expect(pqMethods(doc).map((m) => m.publicKeyJwk.pub).sort()).toEqual(wk.map((k) => k.publicKey).sort());
		expect(pqMethods(doc).map((m) => m.publicKeyJwk.kid)).toContain(pqSignerFromSeed(new Uint8Array(32).fill(5)).kid);
	});

	it('authorises only active keys to assert, and never to authenticate', async () => {
		configure();
		const doc = await buildDidDocument();
		const trusted = trustedPqKeys();
		const active = trusted.filter((k) => k.status === 'active');
		const retired = trusted.filter((k) => k.status === 'retired');
		expect(retired.length).toBeGreaterThan(0);
		for (const k of active) expect(doc.assertionMethod).toContain(`did:web:three.ws#${k.kid}`);
		for (const k of retired) {
			expect(doc.assertionMethod).not.toContain(`did:web:three.ws#${k.kid}`);
			expect(pqMethods(doc).some((m) => m.publicKeyJwk.kid === k.kid)).toBe(true);
		}
		expect(doc.authentication.some((a) => a.includes('mldsa87'))).toBe(false);
	});

	it('keeps the classical key first and the document valid', async () => {
		configure();
		const doc = await buildDidDocument();
		expect(doc.verificationMethod[0].type).toBe('EcdsaSecp256k1RecoveryMethod2020');
		expect(doc.assertionMethod[0]).toBe(doc.verificationMethod[0].id);
		expect(doc.authentication).toEqual([doc.verificationMethod[0].id]);
		const checks = validateDidDocument(doc);
		expect(checks.valid).toBe(true);
	});

	it('points verifiers at the purposes document', async () => {
		configure();
		const doc = await buildDidDocument();
		const svc = doc.service.find((s) => s.type === 'ThreeWsPqCosign');
		expect(svc).toMatchObject({ id: 'did:web:three.ws#pq-cosign' });
		expect(svc.serviceEndpoint).toMatch(/\/\.well-known\/three-ws-pq-keys$/);
	});

	it('is still not published when no classical issuer is configured', async () => {
		delete process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY;
		process.env.OFFER_RECEIPT_FORMAT = 'eip712';
		_resetIssuerForTests();
		expect(await buildDidDocument()).toBeNull();
	});

	it('the published JWK verifies a real co-signature', async () => {
		const seed = new Uint8Array(32).fill(5);
		configure({ seed });
		const signer = pqSignerFromSeed(seed);
		const doc = await buildDidDocument();
		const method = pqMethods(doc).find((m) => m.publicKeyJwk.kid === signer.kid);
		expect(method).toBeTruthy();
		const statement = { purpose: 'x402-receipt', issuer: 'did:web:three.ws', message: new TextEncoder().encode('a receipt') };
		const keys = [{ alg: PQ_COSIGN_ALG, kid: method.publicKeyJwk.kid, publicKey: method.publicKeyJwk.pub, status: 'active' }];
		expect(verifyPqCosign(signer.cosign(statement), { ...statement, keys }).ok).toBe(true);
	});
});
