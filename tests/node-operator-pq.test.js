/**
 * ML-DSA-87 co-signatures on inference-node registration and work receipts
 * (three.ws/pq-cosign/v1, purposes "node-register" and "node-result").
 *
 * The operator package signs with its own ML-DSA-87 key (packages/node-operator)
 * and the platform (api/_lib/inference-nodes.js, api/nodes/*) verifies. Both
 * halves run for real here against the in-process Redis shim, with no database,
 * the same setup as tests/inference-nodes-coordinator.test.js.
 *
 * Matrix for the result receipt: present, absent, forged, wrong purpose, wrong
 * key, a retired platform key (irrelevant: nodes are pinned to their own key),
 * required once a key is registered, and nodes without a key unchanged.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { createRedisShim } from '../packages/node-operator/tests/redis-shim.js';
import { createIdentity } from '../packages/node-operator/src/identity.js';
import { createPqIdentity, pqRegistration } from '../packages/node-operator/src/pq-identity.js';
import { signResult } from '../packages/node-operator/src/signing.js';
import { pqSignerFromSeed } from '../api/_lib/pq-attester.js';

vi.mock('../api/_lib/rate-limit.js', async (importOriginal) => {
	const actual = await importOriginal();
	const ok = async () => ({ success: true });
	return {
		...actual,
		limits: new Proxy(actual.limits, {
			get: (t, k) => (k === 'nodeRegisterIp' || k === 'nodeJobIp' ? ok : t[k]),
		}),
	};
});

let shim;
let nodes;
let registerHandler;
let resultHandler;

beforeAll(async () => {
	shim = createRedisShim();
	const url = await shim.listen();
	process.env.UPSTASH_REDIS_REST_URL = url;
	process.env.UPSTASH_REDIS_REST_TOKEN = 'shim-token';
	delete process.env.DATABASE_URL;
	nodes = await import('../api/_lib/inference-nodes.js');
	registerHandler = (await import('../api/nodes/register.js')).default;
	resultHandler = (await import('../api/nodes/jobs/[id]/result.js')).default;
});

afterAll(async () => {
	await shim?.close();
});

function call(handler, { url = '/api/x', body }) {
	const req = { method: 'POST', url, headers: { 'content-type': 'application/json' }, body, query: {} };
	let payload = '';
	const headers = {};
	const res = {
		statusCode: 200,
		headersSent: false,
		writableEnded: false,
		setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
		getHeader: (k) => headers[k.toLowerCase()],
		end: (c) => { payload = c ?? ''; res.writableEnded = true; },
	};
	return handler(req, res).then(() => ({ status: res.statusCode, body: payload ? JSON.parse(payload) : null }));
}

const CAPS = [{ capability: 'text-embedding', model: 'Xenova/all-MiniLM-L6-v2' }];

function registerBody(identity, pqIdentity, { registeredAt = Date.now() } = {}) {
	const body = {
		publicKey: identity.publicKey,
		label: 'pq-test',
		capabilities: CAPS,
		registeredAt,
		signature: identity.signText(`threews-node-register:${identity.publicKey}:${registeredAt}`),
	};
	if (pqIdentity) body.pq = pqRegistration(identity, pqIdentity, registeredAt);
	return body;
}

async function claimedJob(identity, tag) {
	const jobId = `job_pq_${tag}_${Math.random().toString(36).slice(2)}`;
	const capability = `cap-pq-${tag}-${Math.random().toString(36).slice(2)}`;
	await nodes.enqueueJob({ capability, model: 'Xenova/all-MiniLM-L6-v2', input: { text: 'embed me' }, jobId });
	await nodes.claimJob({ capability, publicKey: identity.publicKey });
	return jobId;
}

async function work(identity, jobId, pqIdentity) {
	const output = { kind: 'text-embedding', model: 'Xenova/all-MiniLM-L6-v2', embedding: [0.1, 0.2] };
	const facts = {
		jobId,
		model: output.model,
		prompt: 'embed me',
		output,
		startedAt: 1000,
		finishedAt: 1500,
	};
	const receipt = await signResult(pqIdentity ? { ...identity, pq: pqIdentity } : identity, facts);
	return { output, receipt, startedAt: 1000, finishedAt: 1500 };
}

function submit(identity, jobId, { output, receipt, startedAt, finishedAt }) {
	return call(resultHandler, {
		url: `/api/nodes/jobs/${jobId}/result`,
		body: { node: identity.publicKey, output, startedAt, finishedAt, receipt },
	});
}

describe('POST /api/nodes/register with an ML-DSA-87 key', () => {
	it('stores the key and reports its kid', async () => {
		const identity = createIdentity();
		const pq = createPqIdentity();
		const res = await call(registerHandler, { body: registerBody(identity, pq) });
		expect(res.status).toBe(200);
		expect(res.body.node.pq).toEqual({ kid: pq.kid });
		const stored = await nodes.getNode(identity.publicKey);
		expect(stored.pq_kid).toBe(pq.kid);
		expect(stored.pq_public_key).toBe(pq.publicKeyB64u);
	});

	it('still registers a node with no key at all (old operators)', async () => {
		const identity = createIdentity();
		const res = await call(registerHandler, { body: registerBody(identity, null) });
		expect(res.status).toBe(200);
		expect(res.body.node.pq).toBeUndefined();
		expect((await nodes.getNode(identity.publicKey)).pq_kid ?? null).toBeNull();
	});

	it('is idempotent for the same key', async () => {
		const identity = createIdentity();
		const pq = createPqIdentity();
		expect((await call(registerHandler, { body: registerBody(identity, pq) })).status).toBe(200);
		expect((await call(registerHandler, { body: registerBody(identity, pq) })).status).toBe(200);
	});

	it('refuses a different key for an already-registered node (no rotation)', async () => {
		const identity = createIdentity();
		expect((await call(registerHandler, { body: registerBody(identity, createPqIdentity()) })).status).toBe(200);
		const res = await call(registerHandler, { body: registerBody(identity, createPqIdentity()) });
		expect(res.status).toBe(409);
		expect(res.body.error).toBe('pq_key_mismatch');
	});

	it('a node already holding a key stays pinned when it re-registers without one', async () => {
		const identity = createIdentity();
		const pq = createPqIdentity();
		await call(registerHandler, { body: registerBody(identity, pq) });
		const res = await call(registerHandler, { body: registerBody(identity, null) });
		expect(res.status).toBe(200);
		expect((await nodes.getNode(identity.publicKey)).pq_kid).toBe(pq.kid);
	});

	it('rejects a proof made by a key the operator does not hold', async () => {
		const identity = createIdentity();
		const held = createPqIdentity();
		const other = createPqIdentity();
		const body = registerBody(identity, held);
		// Claim `other` as the key but carry the proof `held` made.
		body.pq = { ...body.pq, publicKey: other.publicKeyB64u };
		const res = await call(registerHandler, { body });
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('invalid_pq_registration');
	});

	it('rejects a proof carrying the wrong purpose', async () => {
		const identity = createIdentity();
		const pq = createPqIdentity();
		const body = registerBody(identity, pq);
		const registeredAt = body.registeredAt;
		const statement = `threews-node-register-pq:${identity.publicKey}:${registeredAt}:${pq.kid}`;
		body.pq.proof = pq.cosign({ purpose: 'node-result', issuer: identity.publicKey, message: statement });
		const res = await call(registerHandler, { body });
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('invalid_pq_registration');
	});

	it('rejects a proof issued for a different node identity', async () => {
		const identity = createIdentity();
		const victim = createIdentity();
		const pq = createPqIdentity();
		const body = registerBody(identity, pq);
		body.pq = pqRegistration(victim, pq, body.registeredAt);
		const res = await call(registerHandler, { body });
		expect(res.status).toBe(400);
	});

	it('rejects a registration whose pq key the node identity never vouched for (replayed request, swapped key)', async () => {
		const identity = createIdentity();
		const attacker = createPqIdentity();
		const body = registerBody(identity, null);
		// The attacker signs a valid proof with their own key, but cannot make the
		// node's ed25519 key vouch for it.
		body.pq = pqRegistration(identity, attacker, body.registeredAt);
		body.pq.signature = identity.signText(`threews-node-register-pq:${identity.publicKey}:${body.registeredAt}:${createPqIdentity().kid}`);
		const res = await call(registerHandler, { body });
		expect(res.status).toBe(401);
		expect(res.body.error).toBe('bad_signature');
		expect((await nodes.getNode(identity.publicKey))?.pq_kid ?? null).toBeNull();
	});

	it('rejects a malformed key', async () => {
		const identity = createIdentity();
		const body = registerBody(identity, createPqIdentity());
		body.pq = { ...body.pq, publicKey: 'AAAA' };
		const res = await call(registerHandler, { body });
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('invalid_pq_registration');
	});
});

describe('POST /api/nodes/jobs/:id/result with a registered ML-DSA-87 key', () => {
	async function registered() {
		const identity = createIdentity();
		const pq = createPqIdentity();
		await call(registerHandler, { body: registerBody(identity, pq) });
		return { identity, pq };
	}

	it('accepts a receipt carrying a valid co-signature', async () => {
		const { identity, pq } = await registered();
		const jobId = await claimedJob(identity, 'ok');
		const w = await work(identity, jobId, pq);
		expect(w.receipt.pq.alg).toBe('ML-DSA-87');
		const res = await submit(identity, jobId, w);
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ ok: true, verified: true, pq: 'verified' });
		expect((await nodes.getJob(jobId)).receipt.pq.kid).toBe(pq.kid);
	});

	it('rejects a receipt with no co-signature once a key is registered (downgrade defence)', async () => {
		const { identity } = await registered();
		const jobId = await claimedJob(identity, 'absent');
		const w = await work(identity, jobId, null);
		expect(w.receipt.pq).toBeUndefined();
		const res = await submit(identity, jobId, w);
		expect(res.status).toBe(401);
		expect(res.body.error).toBe('bad_receipt');
		expect((await nodes.getJob(jobId)).status).toBe('running');
	});

	it('rejects a co-signature made by a different ML-DSA-87 key', async () => {
		const { identity } = await registered();
		const jobId = await claimedJob(identity, 'foreign');
		const w = await work(identity, jobId, createPqIdentity());
		const res = await submit(identity, jobId, w);
		expect(res.status).toBe(401);
		expect(res.body.error).toBe('bad_receipt');
	});

	it('rejects a forged co-signature (one flipped byte)', async () => {
		const { identity, pq } = await registered();
		const jobId = await claimedJob(identity, 'forged');
		const w = await work(identity, jobId, pq);
		const sig = Buffer.from(w.receipt.pq.sig, 'base64url');
		sig[100] ^= 1;
		w.receipt.pq.sig = sig.toString('base64url');
		expect((await submit(identity, jobId, w)).status).toBe(401);
	});

	it('rejects a co-signature over the wrong purpose', async () => {
		const { identity, pq } = await registered();
		const jobId = await claimedJob(identity, 'purpose');
		const w = await work(identity, jobId, pq);
		w.receipt.pq = pq.cosign({ purpose: 'node-register', issuer: identity.publicKey, message: new TextEncoder().encode(w.receipt.payload) });
		expect((await submit(identity, jobId, w)).status).toBe(401);
	});

	it('rejects a co-signature issued for another node identity', async () => {
		const { identity, pq } = await registered();
		const jobId = await claimedJob(identity, 'issuer');
		const w = await work(identity, jobId, pq);
		w.receipt.pq = pq.cosign({ purpose: 'node-result', issuer: createIdentity().publicKey, message: new TextEncoder().encode(w.receipt.payload) });
		expect((await submit(identity, jobId, w)).status).toBe(401);
	});

	it('rejects a co-signature over different bytes than the receipt payload', async () => {
		const { identity, pq } = await registered();
		const jobId = await claimedJob(identity, 'bytes');
		const w = await work(identity, jobId, pq);
		w.receipt.pq = pq.cosign({ purpose: 'node-result', issuer: identity.publicKey, message: new TextEncoder().encode(`${w.receipt.payload}x`) });
		expect((await submit(identity, jobId, w)).status).toBe(401);
	});

	it('does not honour platform keys: only the node\'s own registered key counts, whatever the platform trusts or has retired', async () => {
		const { identity } = await registered();
		const jobId = await claimedJob(identity, 'platformkey');
		const platform = pqSignerFromSeed(crypto.getRandomValues(new Uint8Array(32)));
		const w = await work(identity, jobId, null);
		w.receipt.pq = platform.cosign({ purpose: 'node-result', issuer: identity.publicKey, message: new TextEncoder().encode(w.receipt.payload) });
		expect((await submit(identity, jobId, w)).status).toBe(401);
	});
});

describe('result receipts from nodes with no registered ML-DSA-87 key', () => {
	it('still verify exactly as before (old operators, old receipts)', async () => {
		const identity = createIdentity();
		await call(registerHandler, { body: registerBody(identity, null) });
		const jobId = await claimedJob(identity, 'legacy');
		const w = await work(identity, jobId, null);
		const res = await submit(identity, jobId, w);
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ ok: true, verified: true });
		expect(res.body.pq).toBeUndefined();
		expect(await nodes.verifyFinishedJob(await nodes.getJob(jobId))).toBe(true);
	});

	it('accepts but does not trust a co-signature from an unregistered key', async () => {
		const identity = createIdentity();
		await call(registerHandler, { body: registerBody(identity, null) });
		const jobId = await claimedJob(identity, 'unreg');
		const w = await work(identity, jobId, createPqIdentity());
		const res = await submit(identity, jobId, w);
		expect(res.status).toBe(200);
		expect(res.body.pq).toBe('unregistered');
	});
});

describe('verifyFinishedJob with a registered ML-DSA-87 key', () => {
	it('re-verifies the stored co-signature, and fails if it is stripped from the stored job', async () => {
		const identity = createIdentity();
		const pq = createPqIdentity();
		await call(registerHandler, { body: registerBody(identity, pq) });
		const jobId = await claimedJob(identity, 'finished');
		const w = await work(identity, jobId, pq);
		expect((await submit(identity, jobId, w)).status).toBe(200);
		const job = await nodes.getJob(jobId);
		expect(await nodes.verifyFinishedJob(job)).toBe(true);
		const { pq: _dropped, ...stripped } = job.receipt;
		expect(await nodes.verifyFinishedJob({ ...job, receipt: stripped })).toBe(false);
	});
});

describe('vendored copy', () => {
	it('keeps packages/node-operator/src/pq-cosign.js byte-identical to src/shared/pq-cosign.js', async () => {
		const { readFileSync } = await import('node:fs');
		const shared = readFileSync(new URL('../src/shared/pq-cosign.js', import.meta.url));
		const vendored = readFileSync(new URL('../packages/node-operator/src/pq-cosign.js', import.meta.url));
		expect(vendored.equals(shared)).toBe(true);
	});
});
