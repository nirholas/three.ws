#!/usr/bin/env node
// Move the vanity inventory's KMS-sealed secrets onto a new Cloud KMS key
// (rotateVaultKmsKey in api/_lib/vanity-vault.js). Every row is opened, proven
// to hold the keypair for its own address, re-sealed, reopened and proven again
// before it is swapped in. Prints ids, addresses and counts only, never keys.
//
//   node scripts/vanity-kms-rotate.mjs --prod-env --target <key>                       dry run
//   node scripts/vanity-kms-rotate.mjs --prod-env --target <key> --apply --archive <file>
//
// --archive is required with --apply: before the first write it receives every
// planned change (id, address, old and new ciphertext) as JSONL, mode 0600, so
// the old ciphertexts can be written back. Keep it private; it holds no
// plaintext, but the old ciphertexts open for anyone holding the old key.
//
// --prod-env reads DATABASE_URL from three-ws-api (scripts/lib/cloud-run-env.mjs).
// KMS calls run as the operator's gcloud login (KMS_GCLOUD_ACCOUNT, else the
// active account), which needs decrypt on the old key and encrypt+decrypt on
// the new one. The service opens a vault row by the key its envelope names, so
// rows on both keys keep working during and after the run; grant the service
// decrypt on the new key before applying. Runbook: docs/ops/wallet-kms.md.

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

import { loadCloudRunEnv } from './lib/cloud-run-env.mjs';
import { ensureGcloudOnPath } from './lib/gcloud-path.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => {
	const i = args.indexOf(name);
	return i >= 0 && args[i + 1] ? args[i + 1] : null;
};

if (flag('--help') || flag('-h')) {
	console.log('Usage: node scripts/vanity-kms-rotate.mjs [--prod-env] --target <kms key> [--apply --archive <file>] [--json]');
	process.exit(0);
}

const target = opt('--target');
const archivePath = opt('--archive');
const apply = flag('--apply');
if (!target) {
	console.error('vanity-kms-rotate: --target <projects/.../cryptoKeys/...> is required');
	process.exit(1);
}
if (apply && !archivePath) {
	console.error('vanity-kms-rotate: --apply needs --archive <file> to keep the old ciphertexts');
	process.exit(1);
}

if (flag('--prod-env')) loadCloudRunEnv({ wanted: /^DATABASE_URL$/, required: ['DATABASE_URL'] });
if (!process.env.DATABASE_URL) {
	console.error('vanity-kms-rotate: DATABASE_URL is not set (pass --prod-env)');
	process.exit(1);
}

ensureGcloudOnPath();
const account = process.env.KMS_GCLOUD_ACCOUNT || null;
let token = null;
let mintedAt = 0;
const operatorToken = (force = false) => {
	if (force || !token || Date.now() - mintedAt > 5 * 60_000) {
		token = execFileSync('gcloud', ['auth', 'print-access-token', ...(account ? ['--account', account] : [])], { encoding: 'utf8' }).trim();
		mintedAt = Date.now();
	}
	return token;
};
const withToken = async (call) => {
	try {
		return await call(operatorToken());
	} catch (err) {
		if (!/\((401|403)\)/.test(String(err?.message))) throw err;
		return call(operatorToken(true));
	}
};

const { sql } = await import('../api/_lib/db.js');
const { sealWithKms, openKmsEnvelope, kmsWrap, kmsUnwrap, isKmsKeyName } = await import('../api/_lib/kms-envelope.js');
const { rotateVaultKmsKey } = await import('../api/_lib/vanity-vault.js');

if (!isKmsKeyName(target)) {
	console.error('vanity-kms-rotate: --target is not a crypto-key resource name');
	process.exit(1);
}

const open = (c) => openKmsEnvelope(c, { unwrap: (w, k) => withToken((t) => kmsUnwrap(w, k, { token: t })) });
const seal = (p, k) => sealWithKms(p, k, { wrap: (dek, name) => withToken((t) => kmsWrap(dek, name, { token: t })) });
const archive = async (rows) => {
	writeFileSync(archivePath, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600, flag: 'wx' });
	console.error(`archived ${rows.length} old ciphertexts to ${archivePath}`);
};

const r = await rotateVaultKmsKey({ sql, target, open, seal, archive, apply });
if (flag('--json')) console.log(JSON.stringify(r, null, 2));
else {
	console.log(`target key: ${r.target}`);
	for (const [from, n] of Object.entries(r.from)) console.log(`  under ${from}: ${n}`);
	console.log(`checked ${r.checked}  already on target ${r.current}  ${apply ? `rotated ${r.rotated.length}` : `would rotate ${r.would_rotate}`}  failed ${r.failed.length}`);
	for (const f of r.failed) console.log(`  FAILED id ${f.id}  ${f.address}  ${f.error}`);
	if (!apply && r.would_rotate) console.log('\nDry run. Run again with --apply --archive <file> to rotate.');
}
process.exit(r.failed.length ? 2 : 0);
