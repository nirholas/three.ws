// The post-quantum backfill core: find every stored attestation the platform
// signed with ed25519 only, and add its ML-DSA-87 co-signature in place.
//
// Pure of I/O wiring: the caller passes the database (`sql`, the api/_lib/db.js
// tagged template or a PGlite twin), the object store, the IPFS pinner and the
// signer, so the same code runs from `npm run pq:backfill` against production
// and from the tests against an in-process Postgres.
//
// Safety, per record:
//   1. The surface's own cosign* helper refuses unless the ed25519 signature
//      verifies under the pinned platform key and no co-signature is present,
//      so a backfill can never vouch for a forged, foreign or altered record.
//   2. The co-signed record is then re-verified with the surface's real
//      verifier under the committed key list with a co-signature REQUIRED. Only
//      a record that passes that is written.
//   3. Every write is conditional on the row still carrying no co-signature, so
//      a concurrent live signer or a second backfill run never overwrites one.
// A dry run (apply=false) does steps 1 and 2 and writes nothing.

import { cosignReceiptEnvelope, verifyReceipt } from '../../api/_lib/run-receipt.js';
import { cosignHireAttestation, verifyHireAttestation } from '../../api/_lib/trust/hire-attestations.js';
import { cosignInferenceReceipt, verifyInferenceReceipt } from '../../api/_lib/inference-settlement.js';
import { cosignAgentManifestEnvelope, verifyAgentManifest, envelopeBytes } from '../../api/_lib/agent-manifest-sign.js';
import { cosignCredentialEnvelope, decideVerdict } from '../../api/_lib/provenance-3d.js';
import { evaluateReceiptPq, receiptPqStatement } from '../../src/shared/x402-receipt-pq.js';

export const SURFACES = Object.freeze(['run-receipts', 'hire-attestations', 'inference-receipts', 'agent-manifests', 'provenance']);

// Surfaces whose missing co-signature never fails verification, because the
// buyer holds a copy that can never gain one (see BUYER_HELD_PQ_PURPOSES). They
// are backfilled for the buyer's benefit and excluded from outstanding().
export const ADVISORY_SURFACES = Object.freeze(['x402-receipts']);

const PAGE = 200;

// The refusal a cosign* helper threw, as a stable reason code for the report.
export function refusalReason(err) {
	const msg = String(err?.message || err);
	if (/already co-signed/.test(msg)) return 'already_cosigned';
	if (/not the platform/.test(msg)) return 'foreign_signer';
	if (/does not verify/.test(msg)) return 'ed25519_invalid';
	return 'error';
}

function emptyTally() {
	return { scanned: 0, cosigned: 0, wouldCosign: 0, refused: {}, skipped: {}, errors: [] };
}

function bump(map, key) {
	map[key] = (map[key] || 0) + 1;
}

function parseJson(v) {
	return typeof v === 'string' ? JSON.parse(v) : v;
}

// One record through cosign, re-verify, write. `write` runs only on apply and
// resolves true when the conditional update actually changed the row.
async function processRecord(tally, { apply, label, cosign, verify, write, log }) {
	tally.scanned++;
	let pq;
	try {
		pq = cosign();
	} catch (err) {
		const reason = refusalReason(err);
		bump(tally.refused, reason);
		if (reason === 'error') tally.errors.push(`${label}: ${err?.message || err}`);
		return;
	}
	let verdict;
	try {
		verdict = verify(pq);
	} catch (err) {
		verdict = { ok: false, reason: err?.message || String(err) };
	}
	if (!verdict.ok) {
		bump(tally.refused, 'self_check_failed');
		tally.errors.push(`${label}: the new co-signature did not verify under the committed keys (${verdict.reason})`);
		return;
	}
	if (!apply) {
		tally.wouldCosign++;
		return;
	}
	try {
		const changed = await write(pq);
		if (changed) {
			tally.cosigned++;
			log(`co-signed ${label}`);
		} else bump(tally.skipped, 'cosigned_concurrently');
	} catch (err) {
		bump(tally.refused, 'write_failed');
		tally.errors.push(`${label}: write failed: ${err?.message || err}`);
	}
}

async function runReceipts(ctx) {
	const { sql, pq, policy, trusted, apply, limit, log } = ctx;
	const tally = emptyTally();
	const [{ n }] = await sql`select count(*)::int as n from run_receipts where pq is null and signature is null`;
	if (n) tally.skipped.no_ed25519_signature = n;
	let after = '';
	while (tally.scanned < limit) {
		const rows = await sql`
			select id, body, sha256, signature, signer from run_receipts
			where pq is null and signature is not null and id > ${after}
			order by id limit ${Math.min(PAGE, limit - tally.scanned)}
		`;
		if (!rows.length) break;
		for (const row of rows) {
			after = row.id;
			const envelope = { receipt: parseJson(row.body), sha256: row.sha256, signature: row.signature, signer: row.signer };
			await processRecord(tally, {
				apply,
				log,
				label: `run_receipts ${row.id}`,
				cosign: () => cosignReceiptEnvelope(envelope, pq, { trustedSigner: trusted.attester }),
				verify: (cosig) => verifyReceipt({ ...envelope, pq: cosig }, { trustedSigner: trusted.attester, pq: policy }),
				write: async (cosig) =>
					(await sql`update run_receipts set pq = ${JSON.stringify(cosig)}::jsonb where id = ${row.id} and pq is null returning id`).length === 1,
			});
		}
	}
	return tally;
}

async function hireAttestations(ctx) {
	const { sql, pq, policy, trusted, apply, limit, log } = ctx;
	const tally = emptyTally();
	let after = 0;
	while (tally.scanned < limit) {
		const rows = await sql`
			select id, payload, signature, signed_by from hire_attestations
			where pq is null and id > ${after}
			order by id limit ${Math.min(PAGE, limit - tally.scanned)}
		`;
		if (!rows.length) break;
		for (const row of rows) {
			after = Number(row.id);
			const record = { payload: parseJson(row.payload), signature: row.signature, signedBy: row.signed_by };
			await processRecord(tally, {
				apply,
				log,
				label: `hire_attestations ${row.id}`,
				cosign: () => cosignHireAttestation(record, pq, { trustedSigner: trusted.attester }),
				verify: (cosig) => {
					const ok = verifyHireAttestation({ ...record, pq: cosig }, { trustedSigner: trusted.attester, pq: policy });
					return { ok, reason: ok ? 'ok' : 'hire attestation did not verify' };
				},
				write: async (cosig) =>
					(await sql`update hire_attestations set pq = ${JSON.stringify(cosig)}::jsonb where id = ${row.id} and pq is null returning id`).length === 1,
			});
		}
	}
	return tally;
}

async function inferenceReceipts(ctx) {
	const { sql, pq, policy, trusted, apply, limit, log } = ctx;
	const tally = emptyTally();
	if (!trusted.inferenceSigner) {
		const [{ n }] = await sql`select count(*)::int as n from inference_jobs where receipt is not null and receipt->'pq' is null`;
		if (n) tally.skipped.no_inference_receipt_key = n;
		return tally;
	}
	let after = '';
	while (tally.scanned < limit) {
		const rows = await sql`
			select job_id, receipt from inference_jobs
			where receipt is not null and receipt->'pq' is null and job_id > ${after}
			order by job_id limit ${Math.min(PAGE, limit - tally.scanned)}
		`;
		if (!rows.length) break;
		for (const row of rows) {
			after = row.job_id;
			const receipt = parseJson(row.receipt);
			await processRecord(tally, {
				apply,
				log,
				label: `inference_jobs ${row.job_id}`,
				cosign: () => cosignInferenceReceipt(receipt, pq, { trustedSigner: trusted.inferenceSigner }),
				verify: (cosig) => verifyInferenceReceipt({ ...receipt, pq: cosig }, { trustedSigner: trusted.inferenceSigner, pq: policy }),
				write: async (cosig) =>
					(
						await sql`
							update inference_jobs set receipt = receipt || jsonb_build_object('pq', ${JSON.stringify(cosig)}::jsonb)
							where job_id = ${row.job_id} and receipt->'pq' is null returning job_id
						`
					).length === 1,
			});
		}
	}
	return tally;
}

// Only an agent's CURRENT manifest is co-signed. A superseded pin is history:
// its IPFS bytes are immutable and nothing points at it any more, so re-pinning
// it would spend pinning quota on a document no reader is sent to. A current
// manifest that was pinned is re-pinned with the co-signature (its CID changes;
// the digest, signedAt and ed25519 signature do not), and the agent's
// manifest_cid follows. When pinning is unavailable the row is left untouched
// rather than letting the stored envelope drift from the pinned bytes.
async function agentManifests(ctx) {
	const { sql, pq, policy, trusted, apply, limit, log, pin } = ctx;
	const tally = emptyTally();
	const [{ n }] = await sql`
		select count(*)::int as n from agent_manifest_pins p
		where p.envelope->'pq' is null
		  and not exists (select 1 from agent_identities a where a.id = p.agent_id and a.manifest_digest = p.digest)
	`;
	if (n) tally.skipped.superseded_manifest = n;
	let after = 0;
	while (tally.scanned < limit) {
		const rows = await sql`
			select p.id, p.agent_id, p.cid, p.digest, p.envelope from agent_manifest_pins p
			join agent_identities a on a.id = p.agent_id and a.manifest_digest = p.digest
			where p.envelope->'pq' is null and p.id > ${after}
			order by p.id limit ${Math.min(PAGE, limit - tally.scanned)}
		`;
		if (!rows.length) break;
		for (const row of rows) {
			after = Number(row.id);
			const envelope = parseJson(row.envelope);
			if (row.cid && !pin) {
				tally.scanned++;
				bump(tally.refused, 'ipfs_pinning_unconfigured');
				continue;
			}
			await processRecord(tally, {
				apply,
				log,
				label: `agent_manifest_pins ${row.id} (agent ${row.agent_id})`,
				cosign: () => cosignAgentManifestEnvelope(envelope, pq, { trustedIssuer: trusted.attester }),
				verify: (cosig) => {
					const v = verifyAgentManifest({ ...envelope, pq: cosig }, { issuer: trusted.attester, pq: policy });
					return { ok: v.valid, reason: v.reason };
				},
				write: async (cosig) => {
					// jsonb hands keys back in its own order; pin the envelope in the
					// order signAgentManifest writes it, with pq last.
					const { spec, manifest, issuer, signedAt, digest, algorithm, signature, ...extra } = envelope;
					const next = { spec, manifest, issuer, signedAt, digest, algorithm, signature, ...extra, pq: cosig };
					let cid = row.cid;
					if (row.cid) {
						const pinned = await pin(envelopeBytes(next), `agent-${row.agent_id}-manifest.json`);
						if (!pinned?.cid) throw new Error('the IPFS pinner returned no CID');
						cid = pinned.cid;
					}
					const updated = await sql`
						update agent_manifest_pins set envelope = ${JSON.stringify(next)}::jsonb, cid = ${cid}
						where id = ${row.id} and envelope->'pq' is null returning id
					`;
					if (updated.length !== 1) return false;
					await sql`update agent_identities set manifest_cid = ${cid} where id = ${row.agent_id} and manifest_digest = ${row.digest}`;
					return true;
				},
			});
		}
	}
	return tally;
}

// Reads this many provenance objects ahead of the signer. Each read is a storage
// round trip and signing is under a millisecond, so the pass is read-bound.
const PROVENANCE_READ_AHEAD = 16;

/**
 * Start `read(item)` for every item, at most `width` at once, and return one
 * promise per item, in order, settling to `{ value }` or `{ error }`. Stops
 * starting reads once `stop()` is true.
 */
function readAhead(items, width, read, stop) {
	const slots = items.map(() => {
		let resolve;
		const promise = new Promise((r) => (resolve = r));
		return { promise, resolve };
	});
	let next = 0;
	const worker = async () => {
		while (next < items.length && !stop()) {
			const i = next++;
			slots[i].resolve(await read(items[i]).then((value) => ({ value }), (error) => ({ error })));
		}
	};
	for (let w = 0; w < Math.min(width, items.length); w++) worker();
	return slots.map((slot) => slot.promise);
}

// Provenance envelopes live in object storage at provenance/<glbSha256>.json.
// The key names the asset, so the re-verify also proves the credential is the
// one for that asset, and the anchored credentialHash is left byte-identical.
async function provenance(ctx) {
	const { storage, pq, policy, trusted, apply, limit, log } = ctx;
	const tally = emptyTally();
	if (!storage) {
		tally.skipped.object_storage_unconfigured = 1;
		return tally;
	}
	let token;
	do {
		const page = await storage.list('provenance/', token);
		token = page.nextToken;
		const keys = page.objects.map((o) => o.key).filter((key) => /^provenance\/[0-9a-f]{64}\.json$/.test(key));
		const reads = readAhead(keys, PROVENANCE_READ_AHEAD, (key) => storage.get(key), () => tally.scanned >= limit);
		for (let i = 0; i < keys.length; i++) {
			if (tally.scanned >= limit) return tally;
			const key = keys[i];
			const m = /^provenance\/([0-9a-f]{64})\.json$/.exec(key);
			let envelope;
			try {
				const read = await reads[i];
				if (read.error) throw read.error;
				envelope = JSON.parse(read.value.toString('utf8'));
			} catch (err) {
				tally.scanned++;
				bump(tally.refused, 'unreadable');
				tally.errors.push(`${key}: ${err?.message || err}`);
				continue;
			}
			if (envelope?.pq) {
				bump(tally.skipped, 'already_cosigned');
				continue;
			}
			await processRecord(tally, {
				apply,
				log,
				label: key,
				cosign: () => cosignCredentialEnvelope(envelope, pq, { trustedIssuer: trusted.attester }),
				verify: (cosig) => {
					const v = decideVerdict(m[1], { ...envelope, pq: cosig }, { pq: policy });
					return { ok: v.status === 'verified', reason: v.reason };
				},
				write: async (cosig) => {
					const { credentialHash, ...rest } = envelope;
					const next = { ...rest, pq: cosig, ...(credentialHash !== undefined ? { credentialHash } : {}) };
					await storage.put(key, Buffer.from(JSON.stringify(next), 'utf8'));
					return true;
				},
			});
		}
	} while (token);
	return tally;
}

// Stored x402 Offer & Receipt receipts. The wire copy in the PAYMENT-RESPONSE
// header can never carry a 6 KB signature, so the stored copy is the one that
// gains `pq`. A co-signature is only added to a receipt whose classical
// signature verifies under the issuer key this environment is configured with:
// a receipt from a retired issuer key, or a forged one, is refused.
async function x402Receipts(ctx) {
	const { sql, pq, policy, trusted, apply, limit, log } = ctx;
	const tally = emptyTally();
	const verifyClassical = trusted.x402ReceiptVerifier;
	if (!verifyClassical) {
		const [{ n }] = await sql`select count(*)::int as n from x402_receipts where format in ('eip712', 'jws') and receipt->'pq' is null`;
		if (n) tally.skipped.no_receipt_issuer_key = n;
		return tally;
	}
	let after = '00000000-0000-0000-0000-000000000000';
	while (tally.scanned < limit) {
		const rows = await sql`
			select id, receipt from x402_receipts
			where format in ('eip712', 'jws') and receipt->'pq' is null and id > ${after}::uuid
			order by id limit ${Math.min(PAGE, limit - tally.scanned)}
		`;
		if (!rows.length) break;
		for (const row of rows) {
			after = row.id;
			const receipt = parseJson(row.receipt);
			const label = `x402_receipts ${row.id}`;
			if (!(await verifyClassical(receipt))) {
				tally.scanned++;
				bump(tally.refused, 'classical_invalid');
				continue;
			}
			await processRecord(tally, {
				apply,
				log,
				label,
				cosign: () => {
					const statement = receiptPqStatement(receipt);
					if (!statement) throw new Error('receipt names no resource origin to bind');
					return pq.cosign(statement);
				},
				verify: (cosig) => evaluateReceiptPq({ ...receipt, pq: cosig }, policy),
				write: async (cosig) =>
					(
						await sql`
							update x402_receipts set receipt = receipt || jsonb_build_object('pq', ${JSON.stringify(cosig)}::jsonb)
							where id = ${row.id} and receipt->'pq' is null returning id
						`
					).length === 1,
			});
		}
	}
	return tally;
}

const RUNNERS = {
	'x402-receipts': x402Receipts,
	'run-receipts': runReceipts,
	'hire-attestations': hireAttestations,
	'inference-receipts': inferenceReceipts,
	'agent-manifests': agentManifests,
	provenance,
};

/**
 * Co-sign (or, without apply, count) every classical-only stored attestation.
 *
 * @param {object} o
 * @param {Function} o.sql            tagged-template SQL client
 * @param {{list:Function,get:Function,put:Function}|null} o.storage  object store, or null when unconfigured
 * @param {Function|null} o.pin        (bytes, filename) => {cid}, or null when IPFS pinning is unconfigured
 * @param {object} o.pq               the ML-DSA-87 signer (api/_lib/pq-attester.js pqSignerFromSeed)
 * @param {Array} o.keys              the committed key list; o.pq.kid must be in it
 * @param {{attester:string, inferenceSigner?:string|null, x402ReceiptVerifier?:Function|null}} o.trusted  base58 platform public keys, and an async (receipt) => boolean that checks an x402 receipt's classical signature under the configured issuer
 * @param {boolean} [o.apply=false]
 * @param {number} [o.limit=Infinity] records per surface
 * @param {string[]} [o.surfaces=SURFACES]
 * @param {Function} [o.log]
 * @returns {Promise<Record<string, ReturnType<typeof emptyTally>>>}
 */
export async function backfillPqCosignatures({ sql, storage = null, pin = null, pq, keys, trusted, apply = false, limit = Infinity, surfaces = SURFACES, log = () => {} }) {
	if (!pq?.kid) throw new Error('backfillPqCosignatures: a post-quantum signer is required');
	if (!trusted?.attester) throw new Error('backfillPqCosignatures: the platform attester public key is required');
	if (!Array.isArray(keys) || !keys.some((k) => k.kid === pq.kid)) {
		throw new Error(`the signing key ${pq.kid} is not in the committed key list; publish and deploy it before backfilling`);
	}
	const unknown = surfaces.filter((s) => !RUNNERS[s]);
	if (unknown.length) throw new Error(`unknown surface(s): ${unknown.join(', ')} (known: ${[...SURFACES, ...ADVISORY_SURFACES].join(', ')})`);
	const policy = { keys, require: true };
	const ctx = { sql, storage, pin, pq, policy, trusted, apply, limit, log };
	const report = {};
	for (const s of surfaces) report[s] = await RUNNERS[s](ctx);
	return report;
}

// Reasons that do NOT block PQ_COSIGN_REQUIRED: the record already fails (or
// already passes) verification regardless of the flag, or it is a superseded
// manifest no reader is pointed at.
const NOT_BLOCKING = new Set(['ed25519_invalid', 'already_cosigned', 'cosigned_concurrently', 'no_ed25519_signature', 'superseded_manifest']);

/**
 * How many records would flip from passing to failing if PQ_COSIGN_REQUIRED=1
 * were set now: everything a backfill could still co-sign plus everything it
 * could not reach or not check (pinning or storage unconfigured, a missing key,
 * a foreign signer, an error). Zero is the gate for turning the flag on.
 */
export function outstanding(report) {
	let n = 0;
	for (const [surface, t] of Object.entries(report)) {
		if (ADVISORY_SURFACES.includes(surface)) continue;
		n += t.wouldCosign;
		for (const [reason, count] of [...Object.entries(t.refused), ...Object.entries(t.skipped)]) {
			if (!NOT_BLOCKING.has(reason)) n += count;
		}
	}
	return n;
}
