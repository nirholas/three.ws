// deploy/db-backup/transfer.sh publish runs against a bucket with a locked
// 30 day retention policy: an object name can be written once and never
// replaced inside the window. Every run of publish must therefore write only
// to names unique to that run, or the build fails from the second day on
// (it did, every day from 2026-11-17, on neondb/latest.json).
import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const SCRIPT = resolve('deploy/db-backup/transfer.sh');

// A gcloud stand-in that behaves like the locked bucket: `storage cp` to a
// name that already exists fails the way the real retention policy does.
const STUB = `#!/usr/bin/env bash
set -euo pipefail
echo "$*" >> "$GCLOUD_LOG"
if [ "$1 $2" = "storage cp" ]; then
	dest="\${@: -1}"
	key=$(printf '%s' "$dest" | sed 's#[/:]#_#g')
	if [ -e "$BUCKET_DIR/$key" ]; then
		echo "ERROR: Object '$dest' is subject to bucket's retention policy and cannot be deleted or overwritten" >&2
		exit 1
	fi
	touch "$BUCKET_DIR/$key"
fi
`;

let dir, env;

function run(step, object, ok) {
	const out = join(dir, 'out');
	mkdirSync(out, { recursive: true });
	writeFileSync(join(out, 'object'), `${object}\n`);
	writeFileSync(join(out, 'report.json'), JSON.stringify({ ok, object }));
	return spawnSync('bash', [SCRIPT, step], { env: { ...env, BACKUP_OUT: out }, encoding: 'utf8' });
}

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'db-backup-'));
	const bin = join(dir, 'bin');
	mkdirSync(bin);
	mkdirSync(join(dir, 'bucket'));
	writeFileSync(join(bin, 'gcloud'), STUB);
	chmodSync(join(bin, 'gcloud'), 0o755);
	env = {
		...process.env,
		PATH: `${bin}:${process.env.PATH}`,
		BACKUP_BUCKET: 'three-ws-db-backups',
		GCLOUD_LOG: join(dir, 'gcloud.log'),
		BUCKET_DIR: join(dir, 'bucket'),
	};
});

describe('db-backup transfer.sh publish', () => {
	it('succeeds on consecutive days under a locked retention policy', () => {
		const day1 = run('publish', 'gs://three-ws-db-backups/neondb/2026-11-16/151623Z/neondb.tar', true);
		expect(day1.status, day1.stderr).toBe(0);
		const day2 = run('publish', 'gs://three-ws-db-backups/neondb/2026-11-17/063512Z/neondb.tar', true);
		expect(day2.status, day2.stderr).toBe(0);
	});

	it('writes only beside the run archive', () => {
		const object = 'gs://three-ws-db-backups/neondb/2026-11-17/063512Z/neondb.tar';
		expect(run('publish', object, true).status).toBe(0);
		const dests = readFileSync(env.GCLOUD_LOG, 'utf8').trim().split('\n').map((l) => l.split(' ').pop());
		expect(dests).toEqual(['gs://three-ws-db-backups/neondb/2026-11-17/063512Z/report.json']);
	});

	it('still fails the build when the restore test did not pass', () => {
		const res = run('publish', 'gs://three-ws-db-backups/neondb/2026-11-18/063011Z/neondb.tar', false);
		expect(res.status).toBe(1);
		expect(res.stdout).toMatch(/restore test FAILED/);
		expect(existsSync(env.GCLOUD_LOG)).toBe(true);
	});
});

describe('latest backup lookup', () => {
	it('picks the newest timestamped report', () => {
		const listing = [
			'gs://three-ws-db-backups/neondb/2026-11-16/151623Z/report.json',
			'gs://three-ws-db-backups/neondb/2026-11-28/063244Z/report.json',
			'gs://three-ws-db-backups/neondb/2026-11-28/010101Z/report.json',
		];
		writeFileSync(join(dir, 'listing.txt'), `${listing.join('\n')}\n`);
		writeFileSync(join(dir, 'bin', 'gcloud'), `#!/usr/bin/env bash\necho "$*" >> "$GCLOUD_LOG"\ncat "${join(dir, 'listing.txt')}"\n`);
		const out = execFileSync('bash', [SCRIPT, 'latest'], { env, encoding: 'utf8' }).trim();
		expect(out).toBe('gs://three-ws-db-backups/neondb/2026-11-28/063244Z/report.json');
	});
});
