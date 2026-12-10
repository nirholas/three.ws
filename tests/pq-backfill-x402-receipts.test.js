// npm run pq:backfill, surface "x402-receipts": add the platform's ML-DSA-87
// co-signature to stored x402 receipts. Real receipts from the real issuer in
// an in-process Postgres. The surface is advisory: the receipts are
// buyer-held in their header copy, so a missing co-signature never counts
// toward PQ_COSIGN_REQUIRED (outstanding()).
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import * as jose from 'jose';
import { OFFER_RECEIPT } from '@x402/extensions';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { backfillPqCosignatures, outstanding, SURFACES, ADVISORY_SURFACES } from '../scripts/lib/pq-backfill.mjs';
import { pqSignerFromSeed, _resetPqAttesterForTests } from '../api/_lib/pq-attester.js';
import { _resetIssuerForTests } from '../api/_lib/x402/offer-receipt-issuer.js';
import { buildReceiptExtension } from '../api/_lib/x402/offer-receipt-server.js';
import { classicalReceiptVerifier } from '../api/_lib/x402/offer-receipt-pq.js';
import { evaluateReceiptPq } from '../src/shared/x402-receipt-pq.js';
import { toBase64url } from '../src/shared/pq-cosign.js';

const PQ = pqSignerFromSeed(new Uint8Array(32).fill(41));
const KEYS = [{ alg: 'ML-DSA-87', kid: PQ.kid, publicKey: toBase64url(PQ.publicKey), status: 'active' }];
const REQUIRED = { keys: KEYS, require: true };
const ENV = ['PQ_ATTEST_SEED', 'OFFER_RECEIPT_FORMAT', 'OFFER_RECEIPT_SIGNING_PRIVATE_KEY', 'OFFER_RECEIPT_JWK', 'OFFER_RECEIPT_JWS_ALG', 'SERVER_DOMAIN'];
const saved = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

const DDL = `create table x402_receipts (
	id uuid primary key default gen_random_uuid(), payer text not null, network text not null,
	resource_url text not null, format text not null, receipt jsonb not null, transaction text,
	issued_at timestamptz not null default now());`;

let db;
let verifier;
let classical; // genuine receipts, no pq
let foreignReceipt; // signed by a different issuer key

async function signNew(setup) {
	if (setup) await setup();
	const payer = privateKeyToAccount(generatePrivateKey()).address;
	const built = await buildReceiptExtension('https://three.ws/api/x402/dance-tip', { payer, network: 'eip155:8453' }, {});
	return built.extensionFragment[OFFER_RECEIPT].info.receipt;
}

const eip712 = async () => {
	process.env.OFFER_RECEIPT_FORMAT = 'eip712';
	process.env.OFFER_RECEIPT_SIGNING_PRIVATE_KEY = generatePrivateKey();
	_resetIssuerForTests();
};
const jws = async () => {
	const { privateKey } = await jose.generateKeyPair('EdDSA', { extractable: true });
	process.env.OFFER_RECEIPT_FORMAT = 'jws';
	process.env.OFFER_RECEIPT_JWS_ALG = 'EdDSA';
	process.env.OFFER_RECEIPT_JWK = JSON.stringify(await jose.exportJWK(privateKey));
	process.env.SERVER_DOMAIN = 'three.ws';
	_resetIssuerForTests();
};

beforeAll(async () => {
	delete process.env.PQ_ATTEST_SEED; // stored receipts predate the key
	_resetPqAttesterForTests();
	db = createPgliteSql({ pg: new PGlite() });
	await db.exec(DDL);
	foreignReceipt = await signNew(eip712);
	// The configured issuer is the one used to sign the genuine receipts.
	await eip712();
	classical = [await signNew(), await signNew()];
	verifier = await classicalReceiptVerifier();
});

afterAll(() => {
	for (const [k, v] of Object.entries(saved)) {
		if (v === undefined) delete process.env[k];
		else process.env[k] = v;
	}
	_resetIssuerForTests();
	_resetPqAttesterForTests();
});

async function insert(receipt, format = receipt.format) {
	await db.sql`insert into x402_receipts (payer, network, resource_url, format, receipt) values (${'0xpayer'}, ${'eip155:8453'}, ${'https://three.ws/api/x402/dance-tip'}, ${format}, ${JSON.stringify(receipt)}::jsonb)`;
}

beforeEach(async () => {
	await db.exec('truncate x402_receipts');
	for (const r of classical) await insert(r);
	const tampered = { ...classical[0], payload: { ...classical[0].payload, payer: privateKeyToAccount(generatePrivateKey()).address } };
	await insert(tampered);
	await insert(foreignReceipt);
	await insert({ note: 'not an offer-receipt receipt' }, 'solana-pay');
});

const run = (opts = {}) =>
	backfillPqCosignatures({
		sql: db.sql,
		pq: PQ,
		keys: KEYS,
		trusted: { attester: 'AttesterPublicKey11111111111111111111111111', x402ReceiptVerifier: verifier },
		surfaces: ['x402-receipts'],
		...opts,
	});

describe('pq:backfill x402-receipts', () => {
	it('is an advisory surface, outside the required set', () => {
		expect(ADVISORY_SURFACES).toEqual(['x402-receipts']);
		expect(SURFACES).not.toContain('x402-receipts');
	});

	it('a dry run counts genuine receipts, refuses altered and foreign ones, and writes nothing', async () => {
		const report = await run();
		expect(report['x402-receipts']).toMatchObject({ scanned: 4, wouldCosign: 2, cosigned: 0, refused: { classical_invalid: 2 } });
		const [{ n }] = await db.sql`select count(*)::int as n from x402_receipts where receipt->'pq' is not null`;
		expect(n).toBe(0);
	});

	it('does not count toward PQ_COSIGN_REQUIRED', async () => {
		expect(outstanding(await run())).toBe(0);
	});

	it('--apply co-signs genuine receipts so they verify with a co-signature required', async () => {
		const report = await run({ apply: true });
		expect(report['x402-receipts'].cosigned).toBe(2);
		const rows = await db.sql`select receipt from x402_receipts where receipt->'pq' is not null`;
		expect(rows).toHaveLength(2);
		for (const { receipt } of rows) expect(evaluateReceiptPq(receipt, REQUIRED).ok).toBe(true);
		const untouched = await db.sql`select receipt from x402_receipts where receipt->'pq' is null`;
		expect(untouched).toHaveLength(3); // altered, foreign issuer, other rail
	});

	it('is a no-op on a second run', async () => {
		await run({ apply: true });
		const again = await run({ apply: true });
		expect(again['x402-receipts']).toMatchObject({ cosigned: 0, wouldCosign: 0, refused: { classical_invalid: 2 } });
	});

	it('co-signs a JWS receipt from a JWS issuer', async () => {
		const receipt = await signNew(jws);
		const jwsVerifier = await classicalReceiptVerifier();
		await db.exec('truncate x402_receipts');
		await insert(receipt);
		const report = await run({ apply: true, trusted: { attester: 'AttesterPublicKey11111111111111111111111111', x402ReceiptVerifier: jwsVerifier } });
		expect(report['x402-receipts']).toMatchObject({ scanned: 1, cosigned: 1 });
		const [{ receipt: stored }] = await db.sql`select receipt from x402_receipts`;
		expect(stored.format).toBe('jws');
		expect(evaluateReceiptPq(stored, REQUIRED).ok).toBe(true);
	});

	it('reports receipts it cannot check when no issuer key is configured, never co-signing blind', async () => {
		const report = await run({ apply: true, trusted: { attester: 'AttesterPublicKey11111111111111111111111111' } });
		expect(report['x402-receipts']).toMatchObject({ scanned: 0, cosigned: 0, skipped: { no_receipt_issuer_key: 4 } });
		const [{ n }] = await db.sql`select count(*)::int as n from x402_receipts where receipt->'pq' is not null`;
		expect(n).toBe(0);
	});

	it('honours the limit', async () => {
		const report = await run({ limit: 1 });
		expect(report['x402-receipts'].scanned).toBe(1);
	});
});
