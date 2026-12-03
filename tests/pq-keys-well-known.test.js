// /.well-known/three-ws-pq-keys: the ML-DSA-87 keys that co-sign platform
// attestations (three.ws/pq-cosign/v1). Asserted end to end: the production
// route table resolves the public path into the /api/wk dispatcher, and the
// dispatcher serves a key document a verifier can feed straight back into
// evaluatePqCosign.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadRouteTable, resolvePhase1 } from '../server/route-resolve.mjs';
import handler from '../api/wk.js';
import { pqSignerFromSeed, _resetPqAttesterForTests } from '../api/_lib/pq-attester.js';
import { evaluatePqCosign, toBase64url } from '../src/shared/pq-cosign.js';

const { phase1Routes } = loadRouteTable(fileURLToPath(new URL('../vercel.json', import.meta.url)));
const published = await import('../data/pq-attest-keys.json', { with: { type: 'json' } }).then((m) => m.default);

function fakeRes() {
	const headers = {};
	return {
		statusCode: 0,
		body: undefined,
		setHeader(k, v) {
			headers[String(k).toLowerCase()] = v;
		},
		getHeader(k) {
			return headers[String(k).toLowerCase()];
		},
		end(b) {
			this.body = b;
		},
		_headers: headers,
	};
}

async function fetchDoc() {
	const res = fakeRes();
	await handler(
		{ method: 'GET', headers: { origin: 'https://verifier.example' }, url: '/api/wk?name=three-ws-pq-keys', query: { name: 'three-ws-pq-keys' } },
		res,
	);
	return { res, doc: JSON.parse(res.body) };
}

describe('/.well-known/three-ws-pq-keys routing', () => {
	it.each(['/.well-known/three-ws-pq-keys', '/.well-known/three-ws-pq-keys.json'])('%s resolves to the wk dispatcher', (path) => {
		const r = resolvePhase1(phase1Routes, { headers: {} }, new URL(`https://three.ws${path}`));
		expect(r.path).toBe('/api/wk');
		expect(r.extraQuery).toEqual({ name: 'three-ws-pq-keys' });
	});
});

describe('/.well-known/three-ws-pq-keys document', () => {
	const saved = process.env.PQ_ATTEST_SEED;
	beforeEach(() => _resetPqAttesterForTests());
	afterEach(() => {
		if (saved === undefined) delete process.env.PQ_ATTEST_SEED;
		else process.env.PQ_ATTEST_SEED = saved;
		_resetPqAttesterForTests();
	});

	it('serves exactly the committed key list when no live key is configured', async () => {
		delete process.env.PQ_ATTEST_SEED;
		const { res, doc } = await fetchDoc();
		expect(res.statusCode).toBe(200);
		expect(doc).toMatchObject({ scheme: 'three.ws/pq-cosign/v1', alg: 'ML-DSA-87', required: false });
		expect(doc.keys.map((k) => k.kid)).toEqual(published.keys.map((k) => k.kid));
		expect(res._headers['access-control-allow-origin']).toBe('*');
		expect(res._headers['cache-control']).toMatch(/max-age=300/);
	});

	it('adds the live key, and a verifier can check a co-signature with the served document alone', async () => {
		const seed = new Uint8Array(32).fill(21);
		process.env.PQ_ATTEST_SEED = toBase64url(seed);
		const signer = pqSignerFromSeed(seed);
		const { doc } = await fetchDoc();
		const entry = doc.keys.find((k) => k.kid === signer.kid);
		expect(entry).toMatchObject({ alg: 'ML-DSA-87', status: 'active', publicKey: toBase64url(signer.publicKey) });

		const statement = { purpose: 'run-receipt', issuer: 'Issuer1111111111111111111111111111111111111', message: 'statement bytes' };
		const pq = signer.cosign(statement);
		expect(evaluatePqCosign(pq, statement, { keys: doc, require: true })).toMatchObject({ ok: true, verified: true });
	});
});
