// Shared plumbing for the post-quantum attestation key CLIs
// (scripts/pq-attest-key.mjs, scripts/pq-backfill.mjs).
//
// The ML-DSA-87 seed lives in exactly one place: Secret Manager secret
// `pq-attest-seed` in the production project, mounted on three-ws-api as
// PQ_ATTEST_SEED. It is generated in memory, handed to gcloud over stdin, and
// read back into process memory only. It is never printed, never passed as a
// command-line argument, and never written to disk.
//
// The public half lives in data/pq-attest-keys.json. What counts as published is
// what is COMMITTED (HEAD), not the working tree, because that is what a deploy
// ships and what third parties pin from git.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PROJECT } from './cloud-run-env.mjs';
import { fromBase64url, normalizePqKeys, PQ_COSIGN_ALG, toBase64url } from '../../src/shared/pq-cosign.js';

export const PQ_SEED_SECRET = 'pq-attest-seed';
export const PQ_SEED_ENV = 'PQ_ATTEST_SEED';
export const KEYS_FILE_REL = 'data/pq-attest-keys.json';
export const KEYS_FILE = fileURLToPath(new URL(`../../${KEYS_FILE_REL}`, import.meta.url));
export const LIVE_KEYS_URL = 'https://three.ws/.well-known/three-ws-pq-keys';
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Run gcloud against the production project, optionally feeding stdin. Throws with gcloud's last stderr line. */
export function gcloudIn(args, { input } = {}) {
	const r = spawnSync('gcloud', [...args, `--project=${PROJECT}`], {
		encoding: 'utf8',
		maxBuffer: 16 * 1024 * 1024,
		...(input === undefined ? {} : { input }),
	});
	if (r.error) throw new Error(`gcloud could not start: ${r.error.message}`);
	if (r.status !== 0) {
		const last = (r.stderr || '').trim().split('\n').filter(Boolean).pop() || `exit ${r.status}`;
		throw new Error(`gcloud ${args.slice(0, 3).join(' ')} failed: ${last}`);
	}
	return r.stdout;
}

// ── the public key list ──────────────────────────────────────────────────────

/** The key document as committed at HEAD (what a deploy ships). */
export function committedKeysDocument() {
	const r = spawnSync('git', ['show', `HEAD:${KEYS_FILE_REL}`], { cwd: REPO_ROOT, encoding: 'utf8' });
	if (r.status !== 0) throw new Error(`could not read ${KEYS_FILE_REL} at HEAD: ${(r.stderr || '').trim()}`);
	return JSON.parse(r.stdout);
}

export function workingKeysDocument() {
	return JSON.parse(readFileSync(KEYS_FILE, 'utf8'));
}

export function writeKeysDocument(doc) {
	writeFileSync(KEYS_FILE, `${JSON.stringify(doc, null, '\t')}\n`);
}

/** kids in a key document, in order. */
export function kidsOf(doc) {
	return normalizePqKeys(doc).map((k) => k.kid);
}

/**
 * Add a public key to a key document, or update its status. Pure. Making a key
 * `active` retires every other active key, so the document always names at most
 * one key that new signatures come from; retired keys stay listed because
 * everything they ever signed must keep verifying.
 */
export function upsertKey(doc, { kid, publicKey, status = 'active', created }) {
	if (!/^mldsa87:[0-9a-f]{32}$/.test(String(kid))) throw new Error(`not an ML-DSA-87 key id: ${kid}`);
	const pub = typeof publicKey === 'string' ? publicKey : toBase64url(publicKey);
	const keys = (doc.keys || []).map((k) => ({ ...k }));
	if (status === 'active') for (const k of keys) if (k.kid !== kid && k.status === 'active') k.status = 'retired';
	const existing = keys.find((k) => k.kid === kid);
	if (existing) {
		if (existing.publicKey !== pub) throw new Error(`${kid} is already listed with a different public key`);
		existing.status = status;
	} else {
		keys.push({ kid, alg: PQ_COSIGN_ALG, status, created: created || new Date().toISOString().slice(0, 10), publicKey: pub });
	}
	const next = { ...doc, keys };
	// A verifier silently skips an entry it cannot use (bad length, kid that does
	// not match the key, unknown status), so a document that would lose an entry
	// is refused here instead of being written.
	const usable = normalizePqKeys(next).length;
	if (usable !== keys.length) throw new Error(`the key document would carry ${keys.length - usable} entr${keys.length - usable === 1 ? 'y' : 'ies'} verifiers ignore`);
	return next;
}

// ── the live server ──────────────────────────────────────────────────────────

/**
 * The key document the live server serves, bypassing the CDN's five-minute
 * cache so a just-deployed revision is what answers.
 */
export async function fetchLiveKeys({ url = LIVE_KEYS_URL, fetchImpl = fetch } = {}) {
	const res = await fetchImpl(`${url}?fresh=${Date.now()}`, { headers: { accept: 'application/json', 'cache-control': 'no-cache' } });
	if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
	const doc = await res.json();
	return { doc, kids: kidsOf(doc), signing: (doc.keys || []).find((k) => k.signing)?.kid || null, required: doc.required === true };
}

// ── Secret Manager ───────────────────────────────────────────────────────────

/** Enabled versions of the seed secret, newest first, as numbers. [] when the secret does not exist. */
export function seedSecretVersions() {
	let out;
	try {
		out = gcloudIn(['secrets', 'versions', 'list', PQ_SEED_SECRET, '--filter=state:ENABLED', '--format=value(name)']);
	} catch (err) {
		if (/NOT_FOUND|not found/i.test(err.message)) return [];
		throw err;
	}
	return out
		.split('\n')
		.map((l) => Number(l.trim().split('/').pop()))
		.filter((n) => Number.isInteger(n) && n > 0)
		.sort((a, b) => b - a);
}

/** Read one version of the seed into memory. */
export function readSeedVersion(version) {
	const text = gcloudIn(['secrets', 'versions', 'access', String(version), `--secret=${PQ_SEED_SECRET}`]).trim();
	const seed = fromBase64url(text);
	if (seed.length !== 32) throw new Error(`${PQ_SEED_SECRET} version ${version} does not decode to a 32-byte seed`);
	return seed;
}

/** Add a seed as a new secret version, over stdin. Returns the new version number. */
export function addSeedVersion(seed) {
	const out = gcloudIn(['secrets', 'versions', 'add', PQ_SEED_SECRET, '--data-file=-', '--format=value(name)'], { input: toBase64url(seed) });
	const n = Number(out.trim().split('/').pop());
	if (!Number.isInteger(n)) throw new Error(`could not read the new version number from gcloud: ${out.trim()}`);
	return n;
}

// ── the Cloud Run binding ────────────────────────────────────────────────────

/**
 * What a `gcloud run services describe --format=json` document says about the
 * PQ key: which seed version the next revision mounts, whether a co-signature
 * is required, and the runtime service account that must be able to read it.
 * Pure.
 */
export function serviceBinding(svc) {
	const spec = svc?.spec?.template?.spec || {};
	const env = spec.containers?.[0]?.env || [];
	const seed = env.find((v) => v.name === PQ_SEED_ENV);
	const ref = seed?.valueFrom?.secretKeyRef || null;
	const required = env.find((v) => v.name === 'PQ_COSIGN_REQUIRED');
	let version = null;
	if (ref) version = /^\d+$/.test(String(ref.key || '')) ? Number(ref.key) : ref.key || 'latest';
	return {
		secret: ref?.name || null,
		version,
		plaintext: typeof seed?.value === 'string',
		required: required?.value === '1',
		serviceAccount: spec.serviceAccountName || null,
	};
}

/**
 * The single next action of the rollout, from what status gathered. Pure.
 *
 * state: { versions: number[] newest first, newestKid, committedKids,
 *          workingKids, live: {kids, signing, required} | null,
 *          bound: serviceBinding() result | null }
 */
export function nextStep(state) {
	const { versions = [], newestKid, committedKids = [], workingKids = [], live, bound } = state;
	if (bound?.plaintext) {
		return {
			step: 'move-to-secret',
			why: `${PQ_SEED_ENV} is set as a plain env var on the service, readable by anyone who can describe it. Bind it from Secret Manager instead.`,
			command: 'npm run pq:attest-key -- bind --apply',
		};
	}
	if (!versions.length) {
		return { step: 'init', why: `Secret Manager holds no ${PQ_SEED_SECRET} version yet.`, command: 'npm run pq:attest-key -- init --apply' };
	}
	if (!workingKids.includes(newestKid)) {
		return { step: 'publish', why: `${newestKid} (newest seed) is missing from ${KEYS_FILE_REL}.`, command: 'npm run pq:attest-key -- publish' };
	}
	if (!committedKids.includes(newestKid)) {
		return { step: 'commit', why: `${newestKid} is in the working ${KEYS_FILE_REL} but not committed.`, command: `git commit --only -m "feat(security): publish ML-DSA-87 attestation key ${newestKid}" -- ${KEYS_FILE_REL}` };
	}
	if (!live) {
		return { step: 'check-live', why: `${LIVE_KEYS_URL} could not be read.`, command: `curl -s ${LIVE_KEYS_URL}` };
	}
	if (!live.kids.includes(newestKid)) {
		return { step: 'deploy', why: `the live server does not publish ${newestKid} yet; the committed key list has to ship first.`, command: 'npm run deploy:gcp:full' };
	}
	if (live.signing !== newestKid) {
		if (bound?.version === versions[0]) {
			return { step: 'wait', why: `the service mounts version ${versions[0]} but the serving revision does not sign with it yet; the rollout is still in progress or the revision failed to start.`, command: 'npm run pq:attest-key -- status' };
		}
		return { step: 'bind', why: `the live server signs with ${live.signing || 'no ML-DSA-87 key'}, not ${newestKid}.`, command: 'npm run pq:attest-key -- bind --apply' };
	}
	if (!live.required) {
		return {
			step: 'backfill-and-require',
			why: 'new attestations are co-signed; stored ones need a co-signature before verifiers can require one.',
			command: 'npm run pq:backfill -- --prod-env --apply && npm run pq:attest-key -- require --apply',
		};
	}
	const stale = versions.slice(1);
	if (stale.length) {
		return {
			step: 'disable-old-seeds',
			why: `seed version${stale.length === 1 ? '' : 's'} ${stale.join(', ')} no longer sign${stale.length === 1 ? 's' : ''}; their public keys stay published, so the private halves can be disabled (reversible) and later destroyed.`,
			command: stale.map((v) => `gcloud secrets versions disable ${v} --secret=${PQ_SEED_SECRET} --project=${PROJECT}`).join(' && '),
		};
	}
	return { step: 'done', why: `every attestation is co-signed with ${newestKid} and verifiers require it.`, command: null };
}
