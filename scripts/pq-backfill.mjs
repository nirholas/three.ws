#!/usr/bin/env node
// Co-sign every attestation the platform stored before it had an ML-DSA-87 key,
// so PQ_COSIGN_REQUIRED=1 can be turned on without failing old records.
//
//   npm run pq:backfill -- --prod-env                    dry run: count, write nothing
//   npm run pq:backfill -- --prod-env --apply            co-sign and write
//   npm run pq:backfill -- --prod-env --surface provenance,agent-manifests --limit 500
//   npm run pq:backfill -- --prod-env --json             machine-readable report
//
// Surfaces: run-receipts, hire-attestations, inference-receipts, agent-manifests
// (current manifest per agent, re-pinned to IPFS), provenance (R2 envelopes),
// and x402-receipts (advisory: stored x402 Offer & Receipt receipts, co-signed
// only when their classical signature verifies under the configured issuer key;
// never counted by --check because that purpose is checked-when-present).
//
// --prod-env  read DATABASE_URL, the ed25519 issuer keys, PQ_ATTEST_SEED, S3_*
//             and the IPFS pinning tokens from the three-ws-api Cloud Run service
//             (secrets through Secret Manager) into this process only; nothing is
//             written to disk. When the service does not carry PQ_ATTEST_SEED yet
//             (backfilling before `pq:attest-key bind`), the seed is read from
//             Secret Manager directly: --seed-version N picks a version, default
//             the newest enabled one. Without --prod-env the script uses the
//             environment it was started with.
// --apply     write. Without it nothing changes anywhere.
// --check     exit 1 when any record would still fail with a co-signature
//             required (the gate `pq:attest-key require` runs).
//
// Refuses to run unless the signing key is in data/pq-attest-keys.json AS
// COMMITTED: a co-signature under a key verifiers have not pinned would fail
// every verifier the moment it was written. The ed25519 secret keys are used
// only to derive their public halves and are dropped from the environment
// before any record is read. scripts/lib/pq-backfill.mjs holds the per-record
// safety rules.

import './lib/gcloud-path.mjs';
import { PROJECT, loadCloudRunEnv } from './lib/cloud-run-env.mjs';
import { committedKeysDocument, readSeedVersion, seedSecretVersions, PQ_SEED_ENV, PQ_SEED_SECRET } from './lib/pq-attest-secret.mjs';
import { SURFACES, ADVISORY_SURFACES, backfillPqCosignatures, outstanding } from './lib/pq-backfill.mjs';
import { fromBase64url, normalizePqKeys } from '../src/shared/pq-cosign.js';

function usage(msg) {
	if (msg) console.error(`pq:backfill: ${msg}\n`);
	console.error('Usage: npm run pq:backfill -- [--prod-env] [--apply] [--check] [--json] [--surface a,b] [--limit N] [--seed-version N]');
	console.error(`Surfaces: ${[...SURFACES, ...ADVISORY_SURFACES].join(', ')}`);
	process.exit(2);
}

function parseArgs(argv) {
	const out = { prodEnv: false, apply: false, check: false, json: false, surfaces: [...SURFACES, ...ADVISORY_SURFACES], limit: Infinity, seedVersion: null };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => argv[++i] ?? usage(`${a} needs a value`);
		if (a === '--prod-env') out.prodEnv = true;
		else if (a === '--apply') out.apply = true;
		else if (a === '--check') out.check = true;
		else if (a === '--json') out.json = true;
		else if (a === '--surface') out.surfaces = next().split(',').map((s) => s.trim()).filter(Boolean);
		else if (a === '--limit') {
			out.limit = Number(next());
			if (!Number.isInteger(out.limit) || out.limit < 1) usage('--limit must be a positive integer');
		} else if (a === '--seed-version') {
			out.seedVersion = Number(next());
			if (!Number.isInteger(out.seedVersion) || out.seedVersion < 1) usage('--seed-version must be a positive integer');
		} else if (a === '--help' || a === '-h') usage();
		else usage(`unknown flag ${a}`);
	}
	if (out.apply && out.check) usage('--check is a read-only gate; drop --apply');
	return out;
}

const opts = parseArgs(process.argv.slice(2));
const say = opts.json ? () => {} : (line) => console.log(line);

function gcloudFailure(err) {
	console.error(`pq:backfill: ${err.message}`);
	if (/auth|credential|reauthenticat|login/i.test(err.message)) {
		console.error(`  gcloud auth has lapsed or the active account cannot reach ${PROJECT}: run gcloud auth login as the project owner,`);
		console.error('  or prefix the command with CLOUDSDK_CORE_ACCOUNT=<owner account> when that account is already signed in.');
	}
	process.exit(1);
}

if (opts.prodEnv) {
	let n = 0;
	try {
		n = loadCloudRunEnv({
			wanted: /^(DATABASE_URL|ATTEST_AGENT_SECRET_KEY|INFERENCE_SIGNING_KEY|INFERENCE_RECEIPT_SIGNING_KEY|OFFER_RECEIPT_[A-Z_]+|SERVER_DOMAIN|PQ_ATTEST_SEED|S3_[A-Z_]+|STORAGE_FALLBACK_[A-Z_]+|PINATA_JWT|WEB3_STORAGE_TOKEN)$/,
			required: ['DATABASE_URL', 'ATTEST_AGENT_SECRET_KEY'],
		});
	} catch (err) {
		gcloudFailure(err);
	}
	say(`environment: three-ws-api Cloud Run (${n} vars, in memory only)`);
} else {
	say('environment: this shell (pass --prod-env to act on production)');
}

// ── derive the public keys, then drop every secret ───────────────────────────

let seedBytes = null;
let seedSource = `${PQ_SEED_ENV} from the environment`;
if (process.env[PQ_SEED_ENV] && !opts.seedVersion) {
	seedBytes = fromBase64url(String(process.env[PQ_SEED_ENV]).trim());
} else {
	if (!opts.prodEnv && !opts.seedVersion) usage(`${PQ_SEED_ENV} is not set; export it or pass --prod-env`);
	let version = opts.seedVersion;
	try {
		version ||= seedSecretVersions()[0];
		if (version) seedBytes = readSeedVersion(version);
	} catch (err) {
		gcloudFailure(err);
	}
	if (!version) {
		console.error(`pq:backfill: Secret Manager holds no enabled version of ${PQ_SEED_SECRET}. Run npm run pq:attest-key -- init --apply first.`);
		process.exit(1);
	}
	seedSource = `${PQ_SEED_SECRET} version ${version}`;
}

const { pqSignerFromSeed } = await import('../api/_lib/pq-attester.js');
const { loadAttesterKeypair } = await import('../api/_lib/attest-event.js');
const { signerPublicKey } = await import('../api/_lib/inference-settlement.js');

const pq = pqSignerFromSeed(seedBytes);
seedBytes.fill(0);
const attester = loadAttesterKeypair().publicKey.toBase58();
const inferenceSecret = process.env.INFERENCE_RECEIPT_SIGNING_KEY || process.env.INFERENCE_SIGNING_KEY || '';
const inferenceSigner = inferenceSecret ? signerPublicKey(inferenceSecret) : null;
// The x402 receipt issuer key is only ever used to learn its PUBLIC half: the
// verifier below checks a receipt's classical signature against it.
const { classicalReceiptVerifier } = await import('../api/_lib/x402/offer-receipt-pq.js');
const x402ReceiptVerifier = await classicalReceiptVerifier();
for (const k of ['ATTEST_AGENT_SECRET_KEY', 'INFERENCE_SIGNING_KEY', 'INFERENCE_RECEIPT_SIGNING_KEY', 'OFFER_RECEIPT_SIGNING_PRIVATE_KEY', 'OFFER_RECEIPT_JWK', PQ_SEED_ENV]) delete process.env[k];

const committed = committedKeysDocument();
const keys = normalizePqKeys(committed);
if (!keys.some((k) => k.kid === pq.kid)) {
	console.error(
		`pq:backfill: the signing key ${pq.kid} (${seedSource}) is not in data/pq-attest-keys.json at HEAD.\n` +
			'  Publish it first: npm run pq:attest-key -- publish, commit the file, deploy. Then backfill.',
	);
	process.exit(1);
}

say(`signing key: ${pq.kid} (${seedSource})`);
say(`ed25519 issuers pinned: attester ${attester}${inferenceSigner ? `, inference receipts ${inferenceSigner}` : ', inference receipts: no key on this environment'}`);
say(`x402 receipt issuer: ${x402ReceiptVerifier ? 'configured' : 'no key on this environment (x402-receipts will be skipped)'}`);

// ── storage, pinning, database ───────────────────────────────────────────────

const { sql } = await import('../api/_lib/db.js');
const r2 = await import('../api/_lib/r2.js');
const { ipfsPinningConfigured, pinToIPFS } = await import('../api/_lib/ipfs-pin.js');

const missingColumns = await sql`
	select t.table_name from (values ('run_receipts'), ('hire_attestations')) as t(table_name)
	where not exists (
		select 1 from information_schema.columns c where c.table_name = t.table_name and c.column_name = 'pq'
	)
`;
if (missingColumns.length) {
	console.error(
		`pq:backfill: ${missingColumns.map((r) => r.table_name).join(', ')} has no pq column yet.\n` +
			'  Apply migration 20261203120000_pq_cosignatures.sql first (npm run db:status, then npm run db:migrate).',
	);
	process.exit(1);
}

// While R2 refuses its credential the provenance envelopes live in the GCS
// fallback bucket. Off Cloud Run, list and write it as the operator (gcloud):
// this machine's metadata identity has no storage access on that bucket.
if (r2.objectStorageConfigured() && process.env.STORAGE_FALLBACK_BUCKET && !process.env.K_SERVICE) {
	const { useGcloudOperatorToken } = await import('./lib/operator-gcp-token.mjs');
	try {
		useGcloudOperatorToken();
	} catch (err) {
		gcloudFailure(err);
	}
}

const storage = r2.objectStorageConfigured()
	? {
			list: (prefix, token) => r2.listObjectsPage({ prefix, continuationToken: token }),
			get: (key) => r2.getObjectBuffer(key),
			put: (key, body) => r2.putObject({ key, body, contentType: 'application/json' }),
		}
	: null;
const pin = ipfsPinningConfigured() ? pinToIPFS : null;

say(opts.apply ? 'mode: APPLY (writing co-signatures)' : 'mode: dry run (nothing is written; add --apply)');

const report = await backfillPqCosignatures({
	sql,
	storage,
	pin,
	pq,
	keys,
	trusted: { attester, inferenceSigner, x402ReceiptVerifier },
	apply: opts.apply,
	limit: opts.limit,
	surfaces: opts.surfaces,
	log: opts.json ? () => {} : (line) => console.log(`  ${line}`),
});
const remaining = outstanding(report);

if (opts.json) {
	console.log(JSON.stringify({ kid: pq.kid, apply: opts.apply, outstanding: remaining, report }, null, 2));
} else {
	console.log('');
	for (const [surface, t] of Object.entries(report)) {
		const parts = [`scanned ${t.scanned}`, opts.apply ? `co-signed ${t.cosigned}` : `would co-sign ${t.wouldCosign}`];
		for (const [reason, n] of Object.entries(t.refused)) parts.push(`refused ${n} (${reason})`);
		for (const [reason, n] of Object.entries(t.skipped)) parts.push(`skipped ${n} (${reason})`);
		console.log(`${surface.padEnd(20)} ${parts.join(', ')}`);
		for (const e of t.errors.slice(0, 10)) console.log(`    ${e}`);
		if (t.errors.length > 10) console.log(`    ... and ${t.errors.length - 10} more`);
	}
	console.log('');
	console.log(
		remaining === 0
			? 'Nothing outstanding: every reachable record verifies with a co-signature required.'
			: `${remaining} record(s) would fail if PQ_COSIGN_REQUIRED=1 were set now.${opts.apply ? '' : ' Run again with --apply.'}`,
	);
}

process.exit(opts.check && remaining > 0 ? 1 : 0);
