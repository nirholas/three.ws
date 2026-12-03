#!/usr/bin/env node
// Manage the ML-DSA-87 key that co-signs platform attestations
// (three.ws/pq-cosign/v1, docs/security/post-quantum.md).
//
//   npm run pq:attest-key                       status and the one next step
//   npm run pq:attest-key -- init [--apply]     first key: seed into Secret Manager, public key into data/pq-attest-keys.json
//   npm run pq:attest-key -- publish [--version N]
//                                               re-derive a seed version's public key into data/pq-attest-keys.json
//   npm run pq:attest-key -- rotate [--apply]   new seed version and new active key; earlier keys become retired
//   npm run pq:attest-key -- bind [--apply] [--version N]
//                                               mount a seed version on three-ws-api and wait until it signs
//   npm run pq:attest-key -- require [--apply] [--off]
//                                               turn PQ_COSIGN_REQUIRED on (or off) on three-ws-api
//
// Without --apply every subcommand prints what it would do and changes nothing.
//
// Rollout, in order (status always names the step you are on):
//   1. init --apply              seed version 1 in Secret Manager, key in data/pq-attest-keys.json
//   2. commit data/pq-attest-keys.json, deploy (owner-gated)
//   3. bind --apply              three-ws-api starts co-signing; waits for the live marker
//   4. npm run pq:backfill -- --prod-env --apply
//   5. require --apply           refuses unless the backfill reports nothing outstanding
//
// Why that order: a co-signature under a key verifiers have not pinned fails
// every verifier (so publish and deploy before signing); requiring a
// co-signature before stored records carry one fails every old record (so
// backfill before requiring).
//
// Safety: the seed is generated in memory, handed to gcloud over stdin, and read
// back only to derive its public key. It is never printed, never a command-line
// argument, never written to disk. Access is whatever the operator's own gcloud
// login allows (run `gcloud auth login` when gcloud reports expired credentials).

import './lib/gcloud-path.mjs';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PROJECT, REGION, SERVICE } from './lib/cloud-run-env.mjs';
import {
	KEYS_FILE_REL,
	LIVE_KEYS_URL,
	PQ_SEED_ENV,
	PQ_SEED_SECRET,
	addSeedVersion,
	committedKeysDocument,
	fetchLiveKeys,
	gcloudIn,
	kidsOf,
	nextStep,
	readSeedVersion,
	seedSecretVersions,
	serviceBinding,
	upsertKey,
	workingKeysDocument,
	writeKeysDocument,
} from './lib/pq-attest-secret.mjs';
import { pqSignerFromSeed } from '../api/_lib/pq-attester.js';

const BACKFILL_SCRIPT = fileURLToPath(new URL('./pq-backfill.mjs', import.meta.url));
const POLL_EVERY_MS = 10_000;
const POLL_FOR_MS = 8 * 60_000;

function usage(msg) {
	if (msg) console.error(`pq:attest-key: ${msg}\n`);
	console.error('Usage: npm run pq:attest-key -- [status | init | publish | rotate | bind | require] [--apply] [--version N] [--off]');
	process.exit(2);
}

function fail(msg) {
	console.error(`pq:attest-key: ${msg}`);
	if (/auth|credential|reauthenticat|login/i.test(msg)) {
		console.error(`  gcloud auth has lapsed or the active account cannot reach ${PROJECT}: run gcloud auth login as the project owner,`);
		console.error('  or prefix the command with CLOUDSDK_CORE_ACCOUNT=<owner account> when that account is already signed in.');
	}
	process.exit(1);
}

function parseArgs(argv) {
	const out = { cmd: 'status', apply: false, version: null, off: false };
	const rest = [...argv];
	if (rest[0] && !rest[0].startsWith('-')) out.cmd = rest.shift();
	for (let i = 0; i < rest.length; i++) {
		const a = rest[i];
		if (a === '--apply') out.apply = true;
		else if (a === '--off') out.off = true;
		else if (a === '--version') {
			out.version = Number(rest[++i]);
			if (!Number.isInteger(out.version) || out.version < 1) usage('--version must be a positive integer');
		} else if (a === '--help' || a === '-h') usage();
		else usage(`unknown flag ${a}`);
	}
	if (!['status', 'init', 'publish', 'rotate', 'bind', 'require'].includes(out.cmd)) usage(`unknown subcommand ${out.cmd}`);
	if (out.off && out.cmd !== 'require') usage('--off only applies to require');
	return out;
}

// ── gathered state ───────────────────────────────────────────────────────────

/** Public half and kid of a seed version. The seed itself is zeroed before returning. */
function keyOfVersion(version) {
	const seed = readSeedVersion(version);
	const signer = pqSignerFromSeed(seed);
	seed.fill(0);
	return { version, kid: signer.kid, publicKey: signer.publicKey };
}

function describeService() {
	return JSON.parse(gcloudIn(['run', 'services', 'describe', SERVICE, `--region=${REGION}`, '--format=json']));
}

async function liveOrNull() {
	try {
		return await fetchLiveKeys();
	} catch (err) {
		console.error(`  live key document unreadable: ${err.message}`);
		return null;
	}
}

async function waitForLive(predicate, what) {
	const deadline = Date.now() + POLL_FOR_MS;
	let last = null;
	while (Date.now() < deadline) {
		last = await liveOrNull();
		if (last && predicate(last)) return last;
		await new Promise((r) => setTimeout(r, POLL_EVERY_MS));
	}
	fail(`${LIVE_KEYS_URL} did not show ${what} within ${POLL_FOR_MS / 60_000} minutes (last seen: signing ${last?.signing || 'none'}, required ${last?.required}). Check the new revision: gcloud run revisions list --service=${SERVICE} --region=${REGION} --project=${PROJECT}`);
}

function secretExists() {
	try {
		gcloudIn(['secrets', 'describe', PQ_SEED_SECRET, '--format=value(name)']);
		return true;
	} catch (err) {
		if (/NOT_FOUND|not found/i.test(err.message)) return false;
		throw err;
	}
}

/** Give the runtime service account read access to the seed secret only. Idempotent. */
function ensureAccessor(serviceAccount) {
	if (!serviceAccount) fail(`${SERVICE} names no runtime service account; refusing to guess which identity should read the seed`);
	gcloudIn([
		'secrets',
		'add-iam-policy-binding',
		PQ_SEED_SECRET,
		`--member=serviceAccount:${serviceAccount}`,
		'--role=roles/secretmanager.secretAccessor',
		'--condition=None',
		'--format=none',
	]);
}

// ── subcommands ──────────────────────────────────────────────────────────────

async function status() {
	const committed = committedKeysDocument();
	const working = workingKeysDocument();
	const committedKids = kidsOf(committed);
	const workingKids = kidsOf(working);
	console.log(`${KEYS_FILE_REL} at HEAD: ${committedKids.length ? committedKids.join(', ') : 'no keys'}`);
	if (workingKids.join() !== committedKids.join()) console.log(`${KEYS_FILE_REL} in the working tree: ${workingKids.join(', ') || 'no keys'} (uncommitted)`);

	const live = await liveOrNull();
	if (live) console.log(`live ${LIVE_KEYS_URL}: keys ${live.kids.join(', ') || 'none'}; signing ${live.signing || 'none'}; required ${live.required}`);

	let versions = [];
	let newestKid = null;
	let bound = null;
	try {
		versions = seedSecretVersions();
		console.log(`Secret Manager ${PQ_SEED_SECRET}: ${versions.length ? `enabled versions ${versions.join(', ')}` : 'does not exist'}`);
		if (versions.length) {
			newestKid = keyOfVersion(versions[0]).kid;
			console.log(`  newest version ${versions[0]} is ${newestKid}`);
		}
		bound = serviceBinding(describeService());
		const mounted = bound.secret ? `${bound.secret}:${bound.version}` : bound.plaintext ? 'a PLAIN env var (move it to Secret Manager)' : 'nothing';
		console.log(`${SERVICE}: ${PQ_SEED_ENV} from ${mounted}; PQ_COSIGN_REQUIRED ${bound.required ? '1' : 'unset'}; runtime identity ${bound.serviceAccount || 'unknown'}`);
	} catch (err) {
		fail(err.message);
	}

	const next = nextStep({ versions, newestKid, committedKids, workingKids, live, bound });
	console.log('');
	console.log(`next: ${next.step}. ${next.why}`);
	if (next.command) console.log(`  ${next.command}`);
}

async function createVersion({ apply, first }) {
	const existing = seedSecretVersions();
	if (first && existing.length) fail(`${PQ_SEED_SECRET} already has version(s) ${existing.join(', ')}. Use rotate for a new key, or publish to re-list an existing one.`);
	if (!first && !existing.length) fail(`${PQ_SEED_SECRET} has no versions yet. Use init for the first key.`);

	const working = workingKeysDocument();
	const seed = new Uint8Array(randomBytes(32));
	const signer = pqSignerFromSeed(seed);
	const plan = upsertKey(working, { kid: signer.kid, publicKey: signer.publicKey, status: 'active' });

	console.log(`${first ? 'init' : 'rotate'}: new ML-DSA-87 key ${signer.kid}`);
	if (first) console.log(`  create secret ${PQ_SEED_SECRET} (automatic replication) in ${PROJECT}`);
	console.log(`  add the seed as a new version of ${PQ_SEED_SECRET} (over stdin, never on disk)`);
	if (first) console.log(`  grant ${SERVICE}'s runtime identity secretAccessor on ${PQ_SEED_SECRET} only`);
	console.log(`  list ${signer.kid} as active in ${KEYS_FILE_REL}${kidsOf(working).length ? `; ${kidsOf(working).join(', ')} become retired and keep verifying` : ''}`);
	if (!apply) {
		seed.fill(0);
		console.log('\ndry run: nothing changed. Add --apply.');
		return;
	}

	try {
		if (first) {
			const serviceAccount = serviceBinding(describeService()).serviceAccount;
			// A run that died after creating the secret but before adding a version
			// resumes here instead of failing on "already exists".
			if (!secretExists()) gcloudIn(['secrets', 'create', PQ_SEED_SECRET, '--replication-policy=automatic', '--labels=purpose=pq-attest', '--format=none']);
			const version = addSeedVersion(seed);
			ensureAccessor(serviceAccount);
			console.log(`  stored as ${PQ_SEED_SECRET} version ${version}`);
			verifyRoundTrip(version, signer.kid);
		} else {
			const version = addSeedVersion(seed);
			console.log(`  stored as ${PQ_SEED_SECRET} version ${version}`);
			verifyRoundTrip(version, signer.kid);
		}
	} catch (err) {
		fail(err.message);
	} finally {
		seed.fill(0);
	}
	writeKeysDocument(plan);
	console.log(`  wrote ${KEYS_FILE_REL}`);
	console.log(`\nnext: commit ${KEYS_FILE_REL}, deploy, then npm run pq:attest-key -- bind --apply`);
}

/** Read the stored version back and prove it is the key just listed, before the list is written. */
function verifyRoundTrip(version, kid) {
	const stored = keyOfVersion(version);
	if (stored.kid !== kid) fail(`${PQ_SEED_SECRET} version ${version} reads back as ${stored.kid}, not ${kid}. Disable that version; ${KEYS_FILE_REL} was not changed.`);
	console.log(`  read back version ${version}: ${kid} confirmed`);
}

function publish({ version }) {
	const versions = seedSecretVersions();
	if (!versions.length) fail(`${PQ_SEED_SECRET} has no enabled versions. Use init.`);
	const v = version || versions[0];
	if (!versions.includes(v)) fail(`version ${v} is not an enabled version of ${PQ_SEED_SECRET} (enabled: ${versions.join(', ')})`);
	const key = keyOfVersion(v);
	const status = v === versions[0] ? 'active' : 'retired';
	const next = upsertKey(workingKeysDocument(), { kid: key.kid, publicKey: key.publicKey, status });
	writeKeysDocument(next);
	console.log(`listed ${key.kid} (version ${v}) as ${status} in ${KEYS_FILE_REL}. Commit it, then deploy.`);
}

async function bind({ apply, version }) {
	let versions;
	let svc;
	try {
		versions = seedSecretVersions();
		svc = describeService();
	} catch (err) {
		fail(err.message);
	}
	if (!versions.length) fail(`${PQ_SEED_SECRET} has no enabled versions. Use init.`);
	const v = version || versions[0];
	if (!versions.includes(v)) fail(`version ${v} is not an enabled version of ${PQ_SEED_SECRET} (enabled: ${versions.join(', ')})`);
	const { kid } = keyOfVersion(v);
	const bound = serviceBinding(svc);

	if (!kidsOf(committedKeysDocument()).includes(kid)) fail(`${kid} is not in ${KEYS_FILE_REL} at HEAD. Publish and commit it first: npm run pq:attest-key -- publish`);
	const live = await liveOrNull();
	if (!live) fail(`cannot read ${LIVE_KEYS_URL}; refusing to bind without seeing what the live server publishes`);
	if (!live.kids.includes(kid)) fail(`the live server does not publish ${kid} yet. Deploy the commit that lists it first, or verifiers would reject every co-signature it makes.`);
	if (live.signing === kid && bound.version === v) {
		console.log(`${SERVICE} already mounts ${PQ_SEED_SECRET}:${v} and signs with ${kid}. Nothing to do.`);
		return;
	}

	const steps = [];
	if (bound.plaintext) steps.push(['run', 'services', 'update', SERVICE, `--region=${REGION}`, `--remove-env-vars=${PQ_SEED_ENV}`, '--format=none']);
	steps.push(['run', 'services', 'update', SERVICE, `--region=${REGION}`, `--update-secrets=${PQ_SEED_ENV}=${PQ_SEED_SECRET}:${v}`, '--format=none']);

	console.log(`bind: ${SERVICE} mounts ${PQ_SEED_SECRET}:${v} as ${PQ_SEED_ENV} (${kid}); currently ${bound.secret ? `${bound.secret}:${bound.version}` : bound.plaintext ? 'a plain env var' : 'nothing'}, live signing ${live.signing || 'none'}`);
	if (bound.plaintext) console.log(`  the plain ${PQ_SEED_ENV} env var is removed first (Cloud Run cannot change a var's type in place)`);
	if (bound.plaintext && live.required) console.log('  WARNING: PQ_COSIGN_REQUIRED is on; attestations written between the two updates carry no co-signature');
	console.log(`  each update is config-only and keeps every other env var (--update-secrets / --remove-env-vars)`);
	if (!apply) {
		console.log('\ndry run: nothing changed. Add --apply.');
		return;
	}
	try {
		ensureAccessor(bound.serviceAccount);
		for (const args of steps) gcloudIn(args);
	} catch (err) {
		fail(err.message);
	}
	console.log(`  updated; waiting for ${LIVE_KEYS_URL} to show ${kid} signing`);
	await waitForLive((l) => l.signing === kid, `${kid} signing`);
	console.log(`  live: ${kid} signs new attestations.`);
	const stale = versions.filter((x) => x !== v);
	if (stale.length) console.log(`\nolder seed versions ${stale.join(', ')} no longer sign. Once satisfied, disable them: npm run pq:attest-key prints the command.`);
	else console.log('\nnext: npm run pq:backfill -- --prod-env --apply, then npm run pq:attest-key -- require --apply');
}

async function requireCosign({ apply, off }) {
	const live = await liveOrNull();
	if (!live) fail(`cannot read ${LIVE_KEYS_URL}`);
	if (off) {
		console.log(`require --off: remove PQ_COSIGN_REQUIRED from ${SERVICE} (live required: ${live.required})`);
		if (!apply) return console.log('\ndry run: nothing changed. Add --apply.');
		try {
			gcloudIn(['run', 'services', 'update', SERVICE, `--region=${REGION}`, '--remove-env-vars=PQ_COSIGN_REQUIRED', '--format=none']);
		} catch (err) {
			fail(err.message);
		}
		await waitForLive((l) => l.required === false, 'required: false');
		return console.log('  live: a missing co-signature is reported, not rejected.');
	}

	if (live.required) return console.log('PQ_COSIGN_REQUIRED is already on in the live server. Nothing to do.');
	if (!live.signing) fail('the live server signs with no ML-DSA-87 key; requiring a co-signature now would reject every new attestation. Run bind first.');

	console.log(`require: checking every stored attestation verifies with a co-signature required (live signer ${live.signing})`);
	const r = spawnSync(process.execPath, [BACKFILL_SCRIPT, '--prod-env', '--check', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 64 * 1024 * 1024 });
	let result;
	try {
		result = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
	} catch {
		fail(`the backfill check did not produce a report (exit ${r.status}); run npm run pq:backfill -- --prod-env to see why`);
	}
	if (result.kid !== live.signing) fail(`the backfill check signed as ${result.kid} but the live server signs with ${live.signing}; bind and backfill with the same seed version`);
	if (result.outstanding > 0) fail(`${result.outstanding} stored record(s) would fail with a co-signature required. Run npm run pq:backfill -- --prod-env --apply and read its refusals first.`);
	console.log('  nothing outstanding');
	console.log(`  set PQ_COSIGN_REQUIRED=1 on ${SERVICE} (config-only, keeps every other env var)`);
	if (!apply) return console.log('\ndry run: nothing changed. Add --apply.');
	try {
		gcloudIn(['run', 'services', 'update', SERVICE, `--region=${REGION}`, '--update-env-vars=PQ_COSIGN_REQUIRED=1', '--format=none']);
	} catch (err) {
		fail(err.message);
	}
	await waitForLive((l) => l.required === true, 'required: true');
	console.log('  live: verifiers now reject any attestation without a valid ML-DSA-87 co-signature.');
}

// ── main ─────────────────────────────────────────────────────────────────────

const opts = parseArgs(process.argv.slice(2));
try {
	if (opts.cmd === 'status') await status();
	else if (opts.cmd === 'init') await createVersion({ apply: opts.apply, first: true });
	else if (opts.cmd === 'rotate') await createVersion({ apply: opts.apply, first: false });
	else if (opts.cmd === 'publish') publish(opts);
	else if (opts.cmd === 'bind') await bind(opts);
	else if (opts.cmd === 'require') await requireCosign(opts);
} catch (err) {
	fail(err.message);
}
