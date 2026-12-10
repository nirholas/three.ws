// ML-DSA-87 co-signatures on x402 Offer & Receipt receipts (purpose
// "x402-receipt"). Real receipts from the real issuer (EIP-712 and JWS), real
// ML-DSA-87 signatures, no mocks.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { Readable } from 'node:stream';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import * as jose from 'jose';
import { OFFER_RECEIPT } from '@x402/extensions';

import { PQ_COSIGN_ALG, toBase64url, normalizePqKeys } from '../src/shared/pq-cosign.js';
import {
	X402_RECEIPT_PQ_PURPOSE,
	receiptPqIssuer,
	receiptPqStatement,
	evaluateReceiptPq,
} from '../src/shared/x402-receipt-pq.js';
import { pqSignerFromSeed, _resetPqAttesterForTests, BUYER_HELD_PQ_PURPOSES, publishedPqKeysDocument } from '../api/_lib/pq-attester.js';
import { _resetIssuerForTests } from '../api/_lib/x402/offer-receipt-issuer.js';
import { buildReceiptExtension } from '../api/_lib/x402/offer-receipt-server.js';
import { cosignReceipt, evaluateStoredReceipt, classicalReceiptVerifier } from '../api/_lib/x402/offer-receipt-pq.js';
import verifyHandler from '../api/x402/verify-receipt.js';

const RESOURCE_URL = 'https://three.ws/api/x402/dance-tip';
const seed = new Uint8Array(32).fill(11);
const signer = pqSignerFromSeed(seed);
const keys = [{ alg: PQ_COSIGN_ALG, kid: signer.kid, publicKey: toBase64url(signer.publicKey), status: 'active' }];
const stranger = pqSignerFromSeed(new Uint8Array(32).fill(12));

const saved = {};
const ENV = ['PQ_ATTEST_SEED', 'PQ_COSIGN_REQUIRED', 'OFFER_RECEIPT_FORMAT', 'OFFER_RECEIPT_SIGNING_PRIVATE_KEY', 'OFFER_RECEIPT_JWK', 'OFFER_RECEIPT_JWS_ALG', 'SERVER_DOMAIN'];

beforeAll(() => {
	for (const k of ENV) saved[k] = process.env[k];
});

afterEach(() => {
	for (const k of ENV) {
		if (saved[k] === undefined) delete process.env[k];
		else process.env[k] = saved[k];
	}
	_resetPqAttesterForTests();
	_resetIssuerForTests();
	vi.restoreAllMocks();
});

async function useEip712() {
	process.env.OFFER_RECEIPT_FORMAT = 'eip712';
	process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY = generatePrivateKey();
	_resetIssuerForTests();
}

async function useJws() {
	const { privateKey } = await jose.generateKeyPair('EdDSA', { extractable: true });
	process.env.OFFER_RECEIPT_FORMAT = 'jws';
	process.env.OFFER_RECEIPT_JWS_ALG = 'EdDSA';
	process.env.OFFER_RECEIPT_JWK = JSON.stringify(await jose.exportJWK(privateKey));
	process.env.SERVER_DOMAIN = 'three.ws';
	_resetIssuerForTests();
}

async function issue() {
	const payer = privateKeyToAccount(generatePrivateKey()).address;
	const built = await buildReceiptExtension(RESOURCE_URL, { payer, network: 'eip155:8453', transaction: '0xabc' }, {});
	return built;
}

const withSeed = (s = seed) => {
	process.env.PQ_ATTEST_SEED = toBase64url(s);
	_resetPqAttesterForTests();
};

describe('receipt statement', () => {
	it('binds the issuer to the resource origin for both receipt formats', async () => {
		await useEip712();
		const e = (await issue()).extensionFragment[OFFER_RECEIPT].info.receipt;
		expect(receiptPqIssuer(e)).toBe('did:web:three.ws');
		await useJws();
		const j = (await issue()).extensionFragment[OFFER_RECEIPT].info.receipt;
		expect(j.format).toBe('jws');
		expect(receiptPqIssuer(j)).toBe('did:web:three.ws');
		expect(receiptPqStatement(j).purpose).toBe(X402_RECEIPT_PQ_PURPOSE);
	});

	it('percent-encodes a port the way did:web requires', () => {
		const receipt = { format: 'eip712', payload: { resourceUrl: 'http://localhost:3000/x' }, signature: '0xaa' };
		expect(receiptPqIssuer(receipt)).toBe('did:web:localhost%3A3000');
	});

	it('is stable across a jsonb round trip that reorders keys', async () => {
		await useEip712();
		const receipt = (await issue()).extensionFragment[OFFER_RECEIPT].info.receipt;
		const reordered = {
			signature: receipt.signature,
			payload: Object.fromEntries(Object.entries(receipt.payload).reverse()),
			format: receipt.format,
		};
		expect(Buffer.from(receiptPqStatement(reordered).message).equals(Buffer.from(receiptPqStatement(receipt).message))).toBe(true);
	});

	it('refuses to bind a receipt with no signature or no resource URL', () => {
		expect(receiptPqStatement(null)).toBeNull();
		expect(receiptPqStatement({ format: 'eip712', payload: { resourceUrl: RESOURCE_URL } })).toBeNull();
		expect(receiptPqStatement({ format: 'eip712', payload: {}, signature: '0xaa' })).toBeNull();
		expect(receiptPqStatement({ format: 'jws', signature: 'not.a.jws' })).toBeNull();
		expect(evaluateReceiptPq({ format: 'eip712', payload: {}, signature: '0xaa' }, { keys }).reason).toBe('receipt_unbindable');
	});
});

describe.each([
	['eip712', useEip712],
	['jws', useJws],
])('co-signature policy (%s receipts)', (_format, setup) => {
	let receipt;
	beforeEach(async () => {
		await setup();
		receipt = (await issue()).extensionFragment[OFFER_RECEIPT].info.receipt;
	});

	const cosigned = () => ({ ...receipt, pq: signer.cosign(receiptPqStatement(receipt)) });

	it('accepts a valid co-signature', () => {
		expect(evaluateReceiptPq(cosigned(), { keys, require: true })).toMatchObject({ ok: true, present: true, verified: true, kid: signer.kid });
	});

	it('treats an absent co-signature as fine unless required', () => {
		expect(evaluateReceiptPq(receipt, { keys })).toMatchObject({ ok: true, present: false, reason: 'pq_absent' });
		expect(evaluateReceiptPq(receipt, { keys, require: true }).reason).toBe('pq_required');
	});

	it('rejects a forged co-signature under a trusted kid', () => {
		const forged = { ...receipt, pq: { ...stranger.cosign(receiptPqStatement(receipt)), kid: signer.kid } };
		expect(evaluateReceiptPq(forged, { keys }).reason).toBe('pq_signature_invalid');
	});

	it('rejects a co-signature from an unknown key', () => {
		const foreign = { ...receipt, pq: stranger.cosign(receiptPqStatement(receipt)) };
		expect(evaluateReceiptPq(foreign, { keys }).reason).toBe('pq_key_unknown');
	});

	it('rejects a co-signature made for another purpose', () => {
		const st = receiptPqStatement(receipt);
		const wrong = { ...receipt, pq: signer.cosign({ ...st, purpose: 'run-receipt' }) };
		expect(evaluateReceiptPq(wrong, { keys }).reason).toBe('pq_signature_invalid');
	});

	it('rejects a co-signature moved onto a different receipt', async () => {
		const other = (await issue()).extensionFragment[OFFER_RECEIPT].info.receipt;
		expect(evaluateReceiptPq({ ...other, pq: cosigned().pq }, { keys }).reason).toBe('pq_signature_invalid');
	});

	it('rejects a receipt whose classical half was altered after co-signing', () => {
		const tampered = { ...cosigned(), signature: receipt.signature.slice(0, -2) + (receipt.signature.endsWith('aa') ? 'bb' : 'aa') };
		expect(evaluateReceiptPq(tampered, { keys }).reason).toBe('pq_signature_invalid');
	});

	it('still verifies under a retired key', () => {
		const retired = [{ ...keys[0], status: 'retired' }];
		expect(evaluateReceiptPq(cosigned(), { keys: normalizePqKeys({ keys: retired.map((k) => ({ ...k })) }) }).ok).toBe(true);
	});

	it('rejects malformed envelopes', () => {
		expect(evaluateReceiptPq({ ...receipt, pq: { v: 1, alg: 'ML-DSA-87' } }, { keys }).ok).toBe(false);
		expect(evaluateReceiptPq({ ...receipt, pq: 'x' }, { keys }).ok).toBe(false);
	});
});

describe('buildReceiptExtension', () => {
	it('keeps the wire receipt classical and persists a co-signed copy', async () => {
		await useEip712();
		withSeed();
		const built = await issue();
		const wire = built.extensionFragment[OFFER_RECEIPT].info.receipt;
		expect(wire.pq).toBeUndefined();
		expect(Object.keys(wire).sort()).toEqual(['format', 'payload', 'signature']);
		expect(built.signedReceipt.pq).toMatchObject({ v: 1, alg: PQ_COSIGN_ALG, kid: signer.kid });
		const { pq, ...classical } = built.signedReceipt;
		expect(classical).toEqual(wire);
		expect(evaluateReceiptPq(built.signedReceipt, { keys, require: true }).ok).toBe(true);
		// The persisted copy must survive JSON (the jsonb column) intact.
		expect(evaluateReceiptPq(JSON.parse(JSON.stringify(built.signedReceipt)), { keys, require: true }).ok).toBe(true);
	});

	it('keeps the wire receipt small enough for a response header', async () => {
		await useEip712();
		withSeed();
		const built = await issue();
		const header = Buffer.from(JSON.stringify(built.extensionFragment)).length;
		expect(header).toBeLessThan(2048);
	});

	it('persists the classical receipt unchanged when no ML-DSA-87 key is configured', async () => {
		await useEip712();
		delete process.env.PQ_ATTEST_SEED;
		_resetPqAttesterForTests();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const built = await issue();
		expect(built.signedReceipt).toEqual(built.extensionFragment[OFFER_RECEIPT].info.receipt);
		expect(built.signedReceipt.pq).toBeUndefined();
	});

	it('never drops the classical receipt when co-signing fails', async () => {
		await useEip712();
		process.env.PQ_ATTEST_SEED = 'not/base64url+';
		_resetPqAttesterForTests();
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const built = await issue();
		expect(built).toBeTruthy();
		expect(built.signedReceipt.pq).toBeUndefined();
		expect(built.extensionFragment[OFFER_RECEIPT].info.receipt.signature).toBeTruthy();
		expect(errors.mock.calls.flat().join(' ')).toMatch(/x402-receipt.*co-sign/i);
	});
});

describe('server wrapper', () => {
	it('cosignReceipt returns the receipt untouched when it cannot be bound', () => {
		withSeed();
		const unbound = { format: 'eip712', payload: {}, signature: '0xaa' };
		expect(cosignReceipt(unbound)).toBe(unbound);
	});

	it('evaluateStoredReceipt treats a missing co-signature as fine even when PQ_COSIGN_REQUIRED=1', async () => {
		await useEip712();
		withSeed();
		process.env.PQ_COSIGN_REQUIRED = '1';
		const wire = (await issue()).extensionFragment[OFFER_RECEIPT].info.receipt;
		expect(evaluateStoredReceipt(wire)).toMatchObject({ ok: true, present: false });
		const stored = cosignReceipt(wire);
		expect(evaluateStoredReceipt(stored)).toMatchObject({ ok: true, verified: true });
	});

	it('is a buyer-held purpose, published as checked-when-present', () => {
		expect(BUYER_HELD_PQ_PURPOSES).toContain('x402-receipt');
		const doc = publishedPqKeysDocument();
		expect(doc.notRequiredFor).toContain('x402-receipt');
		expect(doc.purposes).toContain('x402-receipt');
		expect(doc.purposes).toContain('run-receipt');
	});

	it('classicalReceiptVerifier accepts our own receipts and rejects altered or foreign ones', async () => {
		for (const setup of [useEip712, useJws]) {
			await setup();
			const verify = await classicalReceiptVerifier();
			const receipt = (await issue()).extensionFragment[OFFER_RECEIPT].info.receipt;
			expect(await verify(receipt)).toBe(true);
			const altered = receipt.format === 'eip712'
				? { ...receipt, payload: { ...receipt.payload, payer: privateKeyToAccount(generatePrivateKey()).address } }
				: { ...receipt, signature: receipt.signature.replace(/\.[^.]+$/, '.AAAA') };
			expect(await verify(altered)).toBe(false);
			await setup();
			const other = await classicalReceiptVerifier();
			expect(await other(receipt)).toBe(false);
		}
	});

	it('classicalReceiptVerifier is null when no issuer is configured', async () => {
		delete process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY;
		process.env.OFFER_RECEIPT_FORMAT = 'eip712';
		_resetIssuerForTests();
		expect(await classicalReceiptVerifier()).toBeNull();
	});
});

describe('POST /api/x402/verify-receipt with a receipt', () => {
	function call(body) {
		const req = Readable.from([Buffer.from(JSON.stringify(body))]);
		req.method = 'POST';
		req.url = '/api/x402/verify-receipt';
		req.headers = { host: 'localhost', 'content-type': 'application/json' };
		req.socket = { remoteAddress: '203.0.113.9' };
		const res = {
			statusCode: 200,
			headers: {},
			body: '',
			headersSent: false,
			writableEnded: false,
			setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
			getHeader(k) { return this.headers[k.toLowerCase()]; },
			end(chunk) { if (chunk !== undefined) this.body += chunk; this.writableEnded = true; this.headersSent = true; },
		};
		return verifyHandler(req, res).then(() => ({ status: res.statusCode, body: res.body ? JSON.parse(res.body) : null }));
	}

	it('reports a verified co-signature', async () => {
		await useEip712();
		withSeed();
		const { signedReceipt } = await issue();
		const { status, body } = await call({ receipt: signedReceipt });
		expect(status).toBe(200);
		expect(body.receiptPq).toMatchObject({ present: true, verified: true, kid: signer.kid, ok: true });
		expect(body.receiptPq.purpose).toBe('x402-receipt');
		expect(body.receiptPq.issuer).toBe('did:web:three.ws');
	});

	it('reports an absent co-signature without failing', async () => {
		await useEip712();
		withSeed();
		const wire = (await issue()).extensionFragment[OFFER_RECEIPT].info.receipt;
		const { body } = await call({ receipt: wire });
		expect(body.receiptPq).toMatchObject({ present: false, verified: false, ok: true, reason: 'pq_absent' });
	});

	it('reports a forged co-signature as not ok', async () => {
		await useEip712();
		withSeed();
		const wire = (await issue()).extensionFragment[OFFER_RECEIPT].info.receipt;
		const forged = { ...wire, pq: { ...stranger.cosign(receiptPqStatement(wire)), kid: signer.kid } };
		const { body } = await call({ receipt: forged });
		expect(body.receiptPq).toMatchObject({ present: true, verified: false, ok: false, reason: 'pq_signature_invalid' });
	});

	it('rejects a receipt that is not an object', async () => {
		const { body } = await call({ receipt: 'nope' });
		expect(body.receiptPq).toMatchObject({ ok: false, reason: 'receipt_unbindable' });
	});
});
