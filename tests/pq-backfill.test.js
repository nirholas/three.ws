// npm run pq:backfill core (scripts/lib/pq-backfill.mjs), run against an
// in-process Postgres holding the columns the backfill reads and writes, with
// records produced by the real signers. Pins:
//   - a dry run counts what it would co-sign and writes nothing
//   - --apply co-signs every genuine record, and each one then verifies under
//     the committed keys with a co-signature REQUIRED, through the real verifiers
//   - forged and foreign-signed records are refused, never co-signed
//   - a second run is a no-op, and a key missing from the committed list
//     refuses to run at all
//   - superseded manifests are left alone; a current pinned manifest is
//     re-pinned and the agent's manifest_cid follows; no pinner means no write
//   - a provenance credential keeps its anchored credentialHash

import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { ed25519 } from '@noble/curves/ed25519.js';
import bs58 from 'bs58';
import { createPgliteSql } from './_helpers/pglite-sql.js';
import { backfillPqCosignatures, outstanding, SURFACES } from '../scripts/lib/pq-backfill.mjs';
import { pqSignerFromSeed } from '../api/_lib/pq-attester.js';
import { toBase64url } from '../src/shared/pq-cosign.js';
import { startReceipt, finishReceipt, signReceipt, verifyReceipt } from '../api/_lib/run-receipt.js';
import { buildHireAttestationPayload, sortedStringify } from '../api/_lib/a2a-hire-phases.js';
import { verifyHireAttestation } from '../api/_lib/trust/hire-attestations.js';
import {
	meterInferenceJob,
	signJobResponse,
	issueInferenceReceipt,
	signerPublicKey,
	verifyInferenceReceipt,
} from '../api/_lib/inference-settlement.js';
import { buildAgentManifest, signAgentManifest, verifyAgentManifest } from '../api/_lib/agent-manifest-sign.js';
import { buildCredential, signCredential, credentialHash, decideVerdict } from '../api/_lib/provenance-3d.js';

const require = createRequire(import.meta.url);
const nacl = require('tweetnacl');

const SEED = new Uint8Array(32).fill(7);
const ATTESTER = bs58.encode(ed25519.getPublicKey(SEED));
const FOREIGN_SEED = new Uint8Array(32).fill(8);
const ISSUER_KEY = `[${Array.from(new Uint8Array(32).fill(5)).join(',')}]`;
const NODE_KEY = `[${Array.from(new Uint8Array(32).fill(6)).join(',')}]`;
const INFERENCE_SIGNER = signerPublicKey(ISSUER_KEY);

const PQ = pqSignerFromSeed(new Uint8Array(32).fill(41));
const KEYS = [{ alg: 'ML-DSA-87', kid: PQ.kid, publicKey: toBase64url(PQ.publicKey), status: 'active' }];
const REQUIRED = { keys: KEYS, require: true };
const TRUSTED = { attester: ATTESTER, inferenceSigner: INFERENCE_SIGNER };

const DDL = `
	create table run_receipts (id text primary key, body jsonb not null, sha256 text not null, signature text, signer text, pq jsonb);
	create table hire_attestations (id bigserial primary key, payload jsonb not null, signature text not null, signed_by text not null, pq jsonb);
	create table inference_jobs (job_id text primary key, receipt jsonb);
	create table agent_identities (id uuid primary key, manifest_digest text, manifest_cid text);
	create table agent_manifest_pins (id bigserial primary key, agent_id uuid not null, cid text, digest text not null unique, envelope jsonb not null);
`;

const AGENT_A = '11111111-2222-3333-4444-555555555555';
const AGENT_B = '66666666-7777-8888-9999-000000000000';
const GLB_HASH = createHash('sha256').update('a glb').digest('hex');
const FORGED_GLB_HASH = createHash('sha256').update('another glb').digest('hex');

function runReceipt(id) {
	return finishReceipt(startReceipt({ tool: 'mesh_forge', prompt: 'p', id, now: 0 }), { now: 1 });
}

function hireRecord(hireId, seed = SEED) {
	const kp = nacl.sign.keyPair.fromSeed(seed);
	const payload = buildHireAttestationPayload({
		hireId,
		paymentSignature: 'PAYSIG',
		outcome: 'delivered',
		evidenceHash: 'abc123',
		signedBy: bs58.encode(kp.publicKey),
	});
	const signature = Buffer.from(nacl.sign.detached(Buffer.from(sortedStringify(payload), 'utf8'), kp.secretKey)).toString('base64');
	return { payload, signature, signedBy: payload.signed_by };
}

function inferenceReceipt(jobId) {
	const job = meterInferenceJob({
		jobId,
		route: '/api/x402/llm-proxy',
		model: 'm',
		provider: 'p',
		prompt: 'hello',
		content: 'world',
		inputTokens: 1,
		outputTokens: 1,
		latencyMs: 5,
	});
	const sig = signJobResponse(job, NODE_KEY);
	return issueInferenceReceipt({
		job,
		responseSignature: sig.responseSignature,
		responseSigner: sig.responseSigner,
		payment: { network: 'solana:test', payer: 'P', payTo: 'Q', amountAtomics: '1', asset: 'A', transaction: `tx-${jobId}` },
		secret: ISSUER_KEY,
	});
}

function manifest(agentId, name, signedAt, seed = SEED) {
	return signAgentManifest(
		buildAgentManifest({
			agentId,
			name,
			description: 'd',
			tags: [],
			systemPrompt: 'be brief',
			homeUrl: `https://three.ws/agents/${agentId}`,
			createdAt: '2026-08-01T00:00:00.000Z',
			updatedAt: signedAt,
		}),
		seed,
		{ signedAt },
	);
}

function provenanceEnvelope(glbSha256) {
	const credential = buildCredential({ glbSha256, createdAt: '2026-07-08T00:00:00.000Z', creator: 'c', prompt: 'a robot', model: 'TRELLIS', provider: 'nvidia' });
	const { signature, issuer } = signCredential(credential, SEED);
	return { credential, signature, issuer, credentialHash: credentialHash(credential) };
}

function memoryStorage(initial) {
	const objects = new Map(Object.entries(initial).map(([k, v]) => [k, Buffer.from(JSON.stringify(v))]));
	return {
		objects,
		puts: [],
		async list(prefix, token) {
			const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
			const start = token ? Number(token) : 0;
			const page = keys.slice(start, start + 2);
			return { objects: page.map((key) => ({ key })), nextToken: start + 2 < keys.length ? String(start + 2) : null };
		},
		async get(key) {
			return objects.get(key);
		},
		async put(key, buf) {
			this.puts.push(key);
			objects.set(key, buf);
		},
	};
}

function readJson(storage, key) {
	return JSON.parse(storage.objects.get(key).toString('utf8'));
}

let db;
let storage;
let pins;
const pin = async (bytes) => {
	const cid = `bafy${createHash('sha256').update(bytes).digest('hex').slice(0, 20)}`;
	pins.push({ cid, bytes });
	return { cid, provider: 'test' };
};

beforeAll(async () => {
	db = createPgliteSql({ pg: new PGlite() });
	await db.exec(DDL);
});

beforeEach(async () => {
	await db.exec('truncate run_receipts, hire_attestations, inference_jobs, agent_identities, agent_manifest_pins restart identity');
	const { sql } = db;
	pins = [];

	const good = signReceipt(runReceipt('rr_81qbfUbiZNqSTD6rVmjCoA'), SEED);
	const tampered = signReceipt(runReceipt('rr_81qbfUbiZNqSTD6rVmjCoB'), SEED);
	tampered.receipt.tool = 'tampered_tool';
	const foreign = signReceipt(runReceipt('rr_81qbfUbiZNqSTD6rVmjCoC'), FOREIGN_SEED);
	const unsigned = runReceipt('rr_81qbfUbiZNqSTD6rVmjCoD');
	for (const e of [good, tampered, foreign]) {
		await sql`insert into run_receipts (id, body, sha256, signature, signer) values (${e.receipt.id}, ${JSON.stringify(e.receipt)}::jsonb, ${e.sha256}, ${e.signature}, ${e.signer})`;
	}
	await sql`insert into run_receipts (id, body, sha256) values (${unsigned.id}, ${JSON.stringify(unsigned)}::jsonb, ${'x'})`;

	const hireGood = hireRecord('00000000-0000-4000-8000-000000000001');
	const hireForged = hireRecord('00000000-0000-4000-8000-000000000002');
	hireForged.payload = { ...hireForged.payload, outcome: 'failed' };
	for (const h of [hireGood, hireForged]) {
		await sql`insert into hire_attestations (payload, signature, signed_by) values (${JSON.stringify(h.payload)}::jsonb, ${h.signature}, ${h.signedBy})`;
	}

	for (const id of ['job-a', 'job-b']) {
		await sql`insert into inference_jobs (job_id, receipt) values (${id}, ${JSON.stringify(inferenceReceipt(id))}::jsonb)`;
	}
	await sql`insert into inference_jobs (job_id, receipt) values ('job-pending', null)`;

	const oldA = manifest(AGENT_A, 'Vex', '2026-08-10T00:00:00.000Z');
	const curA = manifest(AGENT_A, 'Vex II', '2026-08-11T00:00:00.000Z');
	const curB = manifest(AGENT_B, 'Nox', '2026-08-11T00:00:00.000Z');
	await sql`insert into agent_identities (id, manifest_digest, manifest_cid) values (${AGENT_A}, ${curA.digest}, 'bafyCurA'), (${AGENT_B}, ${curB.digest}, null)`;
	await sql`insert into agent_manifest_pins (agent_id, cid, digest, envelope) values
		(${AGENT_A}, 'bafyOldA', ${oldA.digest}, ${JSON.stringify(oldA)}::jsonb),
		(${AGENT_A}, 'bafyCurA', ${curA.digest}, ${JSON.stringify(curA)}::jsonb),
		(${AGENT_B}, null, ${curB.digest}, ${JSON.stringify(curB)}::jsonb)`;

	const forgedProvenance = provenanceEnvelope(FORGED_GLB_HASH);
	forgedProvenance.credential = { ...forgedProvenance.credential, prompt: 'swapped' };
	storage = memoryStorage({
		[`provenance/${GLB_HASH}.json`]: provenanceEnvelope(GLB_HASH),
		[`provenance/${FORGED_GLB_HASH}.json`]: forgedProvenance,
		'provenance/README.txt': { note: 'not an envelope' },
	});
});

const run = (opts = {}) => backfillPqCosignatures({ sql: db.sql, storage, pin, pq: PQ, keys: KEYS, trusted: TRUSTED, ...opts });

describe('pq:backfill dry run', () => {
	it('counts what it would co-sign per surface and writes nothing', async () => {
		const report = await run();
		expect(Object.keys(report)).toEqual([...SURFACES]);
		expect(report['run-receipts']).toMatchObject({ scanned: 3, wouldCosign: 1, cosigned: 0, refused: { ed25519_invalid: 2 }, skipped: { no_ed25519_signature: 1 } });
		expect(report['hire-attestations']).toMatchObject({ scanned: 2, wouldCosign: 1, refused: { ed25519_invalid: 1 } });
		expect(report['inference-receipts']).toMatchObject({ scanned: 2, wouldCosign: 2 });
		expect(report['agent-manifests']).toMatchObject({ scanned: 2, wouldCosign: 2, skipped: { superseded_manifest: 1 } });
		expect(report.provenance).toMatchObject({ scanned: 2, wouldCosign: 1, refused: { ed25519_invalid: 1 } });
		expect(outstanding(report)).toBe(7);

		const [{ n }] = await db.sql`select (select count(*) from run_receipts where pq is not null) + (select count(*) from hire_attestations where pq is not null) + (select count(*) from inference_jobs where receipt->'pq' is not null) + (select count(*) from agent_manifest_pins where envelope->'pq' is not null) as n`;
		expect(Number(n)).toBe(0);
		expect(storage.puts).toEqual([]);
		expect(pins).toEqual([]);
	});
});

describe('pq:backfill --apply', () => {
	it('co-signs every genuine record so it verifies with a co-signature required, and refuses the rest', async () => {
		const report = await run({ apply: true });
		expect(report['run-receipts'].cosigned).toBe(1);
		expect(report['hire-attestations'].cosigned).toBe(1);
		expect(report['inference-receipts'].cosigned).toBe(2);
		expect(report['agent-manifests'].cosigned).toBe(2);
		expect(report.provenance.cosigned).toBe(1);
		expect(outstanding(report)).toBe(0);

		const receipts = await db.sql`select id, body, sha256, signature, signer, pq from run_receipts order by id`;
		const [rrGood, rrTampered, rrForeign] = receipts;
		expect(verifyReceipt({ receipt: rrGood.body, sha256: rrGood.sha256, signature: rrGood.signature, signer: rrGood.signer, pq: rrGood.pq }, { trustedSigner: ATTESTER, pq: REQUIRED }).ok).toBe(true);
		expect(rrTampered.pq).toBeNull();
		expect(rrForeign.pq).toBeNull();

		const hires = await db.sql`select payload, signature, signed_by, pq from hire_attestations order by id`;
		expect(verifyHireAttestation({ payload: hires[0].payload, signature: hires[0].signature, signedBy: hires[0].signed_by, pq: hires[0].pq }, { trustedSigner: ATTESTER, pq: REQUIRED })).toBe(true);
		expect(hires[1].pq).toBeNull();

		for (const { receipt } of await db.sql`select receipt from inference_jobs where receipt is not null`) {
			expect(verifyInferenceReceipt(receipt, { trustedSigner: INFERENCE_SIGNER, pq: REQUIRED }).ok).toBe(true);
		}

		const env = readJson(storage, `provenance/${GLB_HASH}.json`);
		expect(decideVerdict(GLB_HASH, env, { pq: REQUIRED }).status).toBe('verified');
		expect(env.credentialHash).toBe(credentialHash(env.credential));
		expect(Object.keys(env)).toEqual(['credential', 'signature', 'issuer', 'pq', 'credentialHash']);
		expect(readJson(storage, `provenance/${FORGED_GLB_HASH}.json`)).not.toHaveProperty('pq');
	});

	it('re-pins a current pinned manifest, moves the agent to the new CID, and leaves superseded pins alone', async () => {
		await run({ apply: true, surfaces: ['agent-manifests'] });
		const rows = await db.sql`select agent_id, cid, digest, envelope from agent_manifest_pins order by id`;
		const [oldA, curA, curB] = rows;
		expect(oldA.cid).toBe('bafyOldA');
		expect(oldA.envelope).not.toHaveProperty('pq');
		expect(pins).toHaveLength(1);
		expect(curA.cid).toBe(pins[0].cid);
		expect(JSON.parse(pins[0].bytes.toString('utf8'))).toEqual(curA.envelope);
		expect(Object.keys(JSON.parse(pins[0].bytes.toString('utf8')))).toEqual(['spec', 'manifest', 'issuer', 'signedAt', 'digest', 'algorithm', 'signature', 'pq']);
		expect(curB.cid).toBeNull();
		for (const r of [curA, curB]) {
			expect(verifyAgentManifest(r.envelope, { issuer: ATTESTER, pq: REQUIRED })).toMatchObject({ valid: true, digest: r.digest });
		}
		const [agentA] = await db.sql`select manifest_cid from agent_identities where id = ${AGENT_A}`;
		expect(agentA.manifest_cid).toBe(curA.cid);
	});

	it('refuses a pinned manifest when no IPFS pinner is configured, rather than letting the row drift from its CID', async () => {
		const report = await run({ apply: true, surfaces: ['agent-manifests'], pin: null });
		expect(report['agent-manifests']).toMatchObject({ cosigned: 1, refused: { ipfs_pinning_unconfigured: 1 } });
		expect(outstanding(report)).toBe(1);
		const [curA] = await db.sql`select cid, envelope from agent_manifest_pins where agent_id = ${AGENT_A} and cid = 'bafyCurA'`;
		expect(curA.envelope).not.toHaveProperty('pq');
	});

	it('is a no-op on a second run', async () => {
		await run({ apply: true });
		const again = await run({ apply: true });
		for (const s of ['hire-attestations', 'inference-receipts', 'agent-manifests']) {
			expect(again[s].cosigned).toBe(0);
		}
		expect(again['run-receipts']).toMatchObject({ cosigned: 0, wouldCosign: 0 });
		expect(again.provenance).toMatchObject({ cosigned: 0, skipped: { already_cosigned: 1 } });
		expect(outstanding(again)).toBe(0);
	});
});

describe('pq:backfill guards', () => {
	it('refuses to run with a key that is not in the committed list', async () => {
		const stranger = pqSignerFromSeed(new Uint8Array(32).fill(42));
		await expect(run({ pq: stranger })).rejects.toThrow(/not in the committed key list/);
		await expect(run({ keys: [] })).rejects.toThrow(/not in the committed key list/);
	});

	it('rejects an unknown surface name', async () => {
		await expect(run({ surfaces: ['wallets'] })).rejects.toThrow(/unknown surface/);
	});

	it('counts inference receipts it cannot check as outstanding when the receipt key is absent', async () => {
		const report = await run({ surfaces: ['inference-receipts'], trusted: { attester: ATTESTER, inferenceSigner: null } });
		expect(report['inference-receipts']).toMatchObject({ scanned: 0, skipped: { no_inference_receipt_key: 2 } });
		expect(outstanding(report)).toBe(2);
	});

	it('honours the per-surface limit', async () => {
		const report = await run({ surfaces: ['inference-receipts'], limit: 1 });
		expect(report['inference-receipts'].scanned).toBe(1);
	});
});

// Provenance envelopes are one object each. The pass read them one at a time,
// so on 2026-12-08 a production dry run over the GCS fallback bucket managed
// about 140 objects a minute (each read is a round trip; signing is under a
// millisecond). Reads now run ahead of the signer, a bounded number at once,
// while records are still handled in listing order.
describe('pq:backfill provenance read-ahead', () => {
	const hashes = Array.from({ length: 40 }, (_, i) => createHash('sha256').update(`glb-${i}`).digest('hex'));

	function slowStorage() {
		const base = memoryStorage(Object.fromEntries(hashes.map((h) => [`provenance/${h}.json`, provenanceEnvelope(h)])));
		let inFlight = 0;
		const stats = { maxInFlight: 0 };
		return {
			stats,
			...base,
			async list(prefix) {
				const keys = [...base.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
				return { objects: keys.map((key) => ({ key })), nextToken: null };
			},
			async get(key) {
				inFlight++;
				stats.maxInFlight = Math.max(stats.maxInFlight, inFlight);
				await new Promise((r) => setTimeout(r, 5));
				inFlight--;
				return base.objects.get(key);
			},
		};
	}

	it('overlaps object reads yet co-signs every record exactly as a sequential pass would', async () => {
		const s = slowStorage();
		const report = await run({ surfaces: ['provenance'], storage: s, apply: true });
		expect(report.provenance).toMatchObject({ scanned: 40, cosigned: 40 });
		expect(s.stats.maxInFlight).toBeGreaterThan(1);
		expect(s.stats.maxInFlight).toBeLessThanOrEqual(16);
		expect(s.puts).toEqual([...s.objects.keys()].sort());
	});

	it('still honours the limit with reads running ahead', async () => {
		const report = await run({ surfaces: ['provenance'], storage: slowStorage(), limit: 3 });
		expect(report.provenance).toMatchObject({ scanned: 3, wouldCosign: 3 });
	});
});
