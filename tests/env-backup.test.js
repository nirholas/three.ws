// scripts/lib/env-backup.mjs: the encrypted backup of every env var and secret
// that opens user funds. The collector must keep every
// enabled secret version (retired wallet keys still open older records), keep
// literal env and secret references apart, and the sealed file must round-trip
// only with the right passphrase.

import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	collectProject,
	gcloudRunner,
	seal,
	open,
	summarize,
	fundCriticalReport,
	parseDotenv,
	storePrivately,
	crossProjectParity,
	backupBucketName,
	FORMAT,
} from '../scripts/lib/env-backup.mjs';

// Low scrypt cost so the suite stays fast; production uses the default.
const FAST = { kdf: { N: 1024, r: 8, p: 1 } };
const PASS = 'correct horse battery staple';

function fakeGcloud() {
	const calls = [];
	const run = async (args, { raw } = {}) => {
		calls.push(args.join(' '));
		const [a, b, c, d] = args;
		if (a === 'run' && b === 'services') {
			return [
				{
					metadata: { name: 'three-ws-api', labels: { 'cloud.googleapis.com/location': 'us-central1' } },
					spec: {
						template: {
							spec: {
								containers: [
									{
										image: 'api:1',
										env: [
											{ name: 'JWT_SECRET', value: 'jwt-literal' },
											{ name: 'WALLET_ENCRYPTION_KEY', valueFrom: { secretKeyRef: { name: 'wallet-key', key: 'latest' } } },
											{ name: 'DATABASE_URL', valueFrom: { secretKeyRef: { name: 'db-url', key: '3' } } },
										],
										volumeMounts: [{ name: 'sa', mountPath: '/secrets/sa' }],
									},
								],
								volumes: [{ name: 'sa', secret: { secretName: 'sa-json' } }],
							},
						},
					},
				},
			];
		}
		if (a === 'run' && b === 'jobs') {
			return [
				{
					metadata: { name: 'sniper', labels: { 'cloud.googleapis.com/location': 'us-east4' } },
					spec: { template: { spec: { template: { spec: { containers: [{ env: [{ name: 'TREASURY_KEYPAIR', value: '[1,2,3]' }] }] } } } } },
				},
			];
		}
		if (a === 'secrets' && b === 'list') {
			return [{ name: 'projects/p/secrets/wallet-key' }, { name: 'projects/p/secrets/db-url' }, { name: 'projects/p/secrets/sa-json' }];
		}
		if (a === 'secrets' && b === 'versions' && c === 'list') {
			if (d === 'wallet-key') return [{ name: 'projects/p/secrets/wallet-key/versions/2' }, { name: 'projects/p/secrets/wallet-key/versions/1' }];
			if (d === 'db-url') return [{ name: 'projects/p/secrets/db-url/versions/3' }];
			if (d === 'sa-json') throw Object.assign(new Error('denied'), { stderr: 'PERMISSION_DENIED: no access' });
		}
		if (a === 'secrets' && b === 'versions' && c === 'access') {
			expect(raw).toBe(true);
			const secret = args.find((x) => x.startsWith('--secret=')).slice(9);
			return Buffer.from(`${secret}@v${d}`);
		}
		if (a === 'kms' && b === 'keyrings') {
			return args.includes('--location=us-central1') ? [{ name: 'projects/p/locations/us-central1/keyRings/wallet-custody' }] : [];
		}
		if (a === 'kms' && b === 'keys' && c === 'list') {
			return [{ name: 'projects/p/locations/us-central1/keyRings/wallet-custody/cryptoKeys/secret-box', purpose: 'ENCRYPT_DECRYPT', destroyScheduledDuration: '10368000s' }];
		}
		if (a === 'kms' && b === 'keys' && c === 'versions') return [{ name: 'v/1', state: 'ENABLED' }];
		throw new Error(`unexpected gcloud ${args.join(' ')}`);
	};
	return { run, calls };
}

describe('collectProject', () => {
	it('keeps every enabled secret version, literal env, secret references and mounts', async () => {
		const { run, calls } = fakeGcloud();
		const p = await collectProject({ project: 'p', account: 'a@x', run });

		expect(calls).toContain('secrets versions list wallet-key --filter=state=ENABLED');
		const wallet = p.secrets.find((s) => s.name === 'wallet-key');
		expect(wallet.versions.map((v) => v.version)).toEqual(['2', '1']);
		expect(Buffer.from(wallet.versions[1].value_b64, 'base64').toString()).toBe('wallet-key@v1');

		const env = p.services[0].containers[0].env;
		expect(p.services[0].region).toBe('us-central1');
		expect(env).toContainEqual({ name: 'JWT_SECRET', value: 'jwt-literal' });
		expect(env).toContainEqual({ name: 'DATABASE_URL', secret: 'db-url', version: '3' });
		expect(p.services[0].containers[0].secretMounts).toEqual([{ path: '/secrets/sa', secret: 'sa-json', items: [] }]);
		expect(p.jobs[0].containers[0].env).toEqual([{ name: 'TREASURY_KEYPAIR', value: '[1,2,3]' }]);

		expect(p.kms).toHaveLength(1);
		expect(p.kms[0].destroyScheduledDuration).toBe('10368000s');
	});

	it('records a read failure instead of dropping it silently', async () => {
		const { run } = fakeGcloud();
		const p = await collectProject({ project: 'p', run });
		expect(p.errors).toEqual([{ what: 'secrets versions list sa-json', error: 'PERMISSION_DENIED: no access' }]);
		expect(p.secrets.find((s) => s.name === 'sa-json').versions).toEqual([]);
	});
});

describe('fund-critical check', () => {
	it('finds required names through literals and held secret references', async () => {
		const { run } = fakeGcloud();
		const bundle = { format: FORMAT, created: 'now', projects: [await collectProject({ project: 'p', run })], local: [] };
		const report = fundCriticalReport(bundle);
		expect(report.ok).toBe(true);
		expect(report.required.find((r) => r.name === 'WALLET_ENCRYPTION_KEY').sources).toEqual(['p three-ws-api -> secret wallet-key']);
		expect(report.ifPresent.find((r) => r.name === 'TREASURY_KEYPAIR').found).toBe(true);
	});

	it('fails when a reference points at a secret the backup could not read', () => {
		const bundle = {
			projects: [
				{
					project: 'p',
					secrets: [],
					services: [{ name: 's', containers: [{ env: [{ name: 'WALLET_ENCRYPTION_KEY', secret: 'gone', version: 'latest' }, { name: 'JWT_SECRET', value: 'x' }, { name: 'DATABASE_URL', value: 'y' }] }] }],
					jobs: [],
					kms: [],
					errors: [],
				},
			],
			local: [],
		};
		const report = fundCriticalReport(bundle);
		expect(report.ok).toBe(false);
		expect(report.required.find((r) => r.name === 'WALLET_ENCRYPTION_KEY').found).toBe(false);
	});

	it('accepts the operator .env as a source', () => {
		const local = [{ file: '.env.local', entries: parseDotenv('export WALLET_ENCRYPTION_KEY=abc\nJWT_SECRET="q"\n# DATABASE_URL=no\nDATABASE_URL=postgres://x') }];
		expect(fundCriticalReport({ projects: [], local }).ok).toBe(true);
	});
});

describe('seal / open', () => {
	const bundle = { format: FORMAT, created: '2026-12-04T00:00:00.000Z', projects: [], local: [{ file: '.env', entries: [{ name: 'A', value: 'secret-value' }] }] };

	it('round-trips with the right passphrase and keeps no plaintext in the file', () => {
		const sealed = seal(bundle, PASS, FAST);
		expect(sealed.includes(Buffer.from('secret-value'))).toBe(false);
		expect(open(sealed, PASS)).toEqual(bundle);
	});

	it('refuses a wrong passphrase and a tampered header', () => {
		const sealed = seal(bundle, PASS, FAST);
		expect(() => open(sealed, 'wrong horse battery staple')).toThrow(/wrong passphrase/);
		const tampered = Buffer.from(sealed.toString('latin1').replace('"N":1024', '"N":2048'), 'latin1');
		expect(() => open(tampered, PASS)).toThrow(/wrong passphrase|damaged/);
	});

	it('refuses a short passphrase', () => {
		expect(() => seal(bundle, 'short', FAST)).toThrow(/at least/);
	});

	it('summary carries names and counts, never values', async () => {
		const { run } = fakeGcloud();
		const full = { format: FORMAT, created: 'now', projects: [await collectProject({ project: 'p', run })], local: [] };
		const text = summarize(full);
		expect(text).toContain('WALLET_ENCRYPTION_KEY');
		expect(text).toContain('1 read errors');
		for (const v of ['jwt-literal', 'wallet-key@v', '[1,2,3]']) expect(text).not.toContain(v);
	});
});

// A fake bucket store: tracks bucket settings, IAM and uploaded object MD5s, so
// the tests see exactly which gcloud writes storePrivately makes.
function fakeStorage({ exists = false, pap = 'enforced', ubla = true, versioning = true, publicMember = null, corrupt = false, updateIgnored = false } = {}) {
	const calls = [];
	const state = { exists, pap, ubla, versioning, objects: new Map() };
	const run = async (args) => {
		calls.push(args.join(' '));
		const [a, b, c] = args;
		if (a === 'projects' && b === 'describe') return { projectNumber: '123456' };
		if (a === 'storage' && b === 'buckets' && c === 'describe') {
			if (!state.exists) throw Object.assign(new Error('x'), { stderr: 'ERROR: gs://bucket not found: 404.' });
			return { public_access_prevention: state.pap, uniform_bucket_level_access: state.ubla, versioning_enabled: state.versioning };
		}
		if (a === 'storage' && b === 'buckets' && c === 'create') {
			state.exists = true;
			state.pap = args.includes('--public-access-prevention') ? 'enforced' : 'inherited';
			state.ubla = args.includes('--uniform-bucket-level-access');
			state.versioning = false;
			return Buffer.alloc(0);
		}
		if (a === 'storage' && b === 'buckets' && c === 'update') {
			if (!updateIgnored) {
				if (args.includes('--public-access-prevention')) state.pap = 'enforced';
				if (args.includes('--uniform-bucket-level-access')) state.ubla = true;
				if (args.includes('--versioning')) state.versioning = true;
			}
			return Buffer.alloc(0);
		}
		if (a === 'storage' && b === 'buckets' && c === 'get-iam-policy') {
			return { bindings: [{ role: 'roles/storage.admin', members: ['user:owner@example.invalid'] }, ...(publicMember ? [{ role: 'roles/storage.objectViewer', members: [publicMember] }] : [])] };
		}
		if (a === 'storage' && b === 'cp') {
			state.objects.set(args[3], corrupt ? 'bad' : 'md5-of-' + args[2]);
			return Buffer.alloc(0);
		}
		if (a === 'storage' && b === 'objects' && c === 'describe') return { md5_hash: state.objects.get(args[3]) };
		throw new Error(`unexpected gcloud ${args.join(' ')}`);
	};
	return { run, calls, state };
}

const FILES = [{ path: '/home/x/b.enc', name: 'b.enc', md5: 'md5-of-/home/x/b.enc' }];

describe('storePrivately', () => {
	it('creates a missing bucket locked private with versioning, then uploads and checks the bytes', async () => {
		const { run, calls, state } = fakeStorage();
		const out = await storePrivately({ run, project: 'p', files: FILES });
		expect(out.bucket).toBe(backupBucketName('123456'));
		expect(out.objects).toEqual([`gs://${backupBucketName('123456')}/b.enc`]);
		expect(state).toMatchObject({ pap: 'enforced', ubla: true, versioning: true });
		const create = calls.find((c) => c.includes('buckets create'));
		expect(create).toContain('--public-access-prevention');
		expect(create).toContain('--uniform-bucket-level-access');
	});

	it('tightens an existing bucket that is not locked before uploading', async () => {
		const { run, calls, state } = fakeStorage({ exists: true, pap: 'inherited', ubla: false, versioning: false });
		await storePrivately({ run, project: 'p', files: FILES, bucket: 'b' });
		expect(calls.some((c) => c.startsWith('storage buckets update gs://b --public-access-prevention'))).toBe(true);
		expect(state.pap).toBe('enforced');
		expect(calls.indexOf(calls.find((c) => c.includes('buckets update')))).toBeLessThan(calls.indexOf(calls.find((c) => c.startsWith('storage cp'))));
	});

	it('refuses to upload when the bucket cannot be locked private', async () => {
		const { run, calls } = fakeStorage({ exists: true, pap: 'inherited', updateIgnored: true });
		await expect(storePrivately({ run, project: 'p', files: FILES, bucket: 'b' })).rejects.toThrow(/not locked private/);
		expect(calls.some((c) => c.startsWith('storage cp'))).toBe(false);
	});

	it('refuses to upload into a bucket with a public binding', async () => {
		const { run, calls } = fakeStorage({ exists: true, publicMember: 'allUsers' });
		await expect(storePrivately({ run, project: 'p', files: FILES, bucket: 'b' })).rejects.toThrow(/allUsers/);
		expect(calls.some((c) => c.startsWith('storage cp'))).toBe(false);
	});

	it('fails when the stored copy does not match the local file', async () => {
		const { run } = fakeStorage({ exists: true, corrupt: true });
		await expect(storePrivately({ run, project: 'p', files: FILES, bucket: 'b' })).rejects.toThrow(/does not match/);
	});
});

describe('crossProjectParity', () => {
	const secret = (name, v) => ({ name, versions: [{ version: '1', value_b64: Buffer.from(v).toString('base64') }] });
	const svc = (name, ...env) => ({ name, containers: [{ env: env.map((n) => ({ name: n, value: 'x' })) }] });
	const bundle = {
		projects: [
			{ project: 'old', secrets: [secret('WALLET_ENCRYPTION_KEY', 'k1'), secret('BOT_TOKEN', 't'), secret('JWT_SECRET', 'j1')], services: [svc('bot', 'BOT_SIGNER', 'APP_ORIGIN')], jobs: [] },
			{ project: 'new', secrets: [secret('WALLET_ENCRYPTION_KEY', 'k1'), secret('JWT_SECRET', 'j2')], services: [svc('api', 'APP_ORIGIN', 'NEW_ONLY')], jobs: [] },
		],
	};

	it('lists, by name only, what lives in one project and which values differ', () => {
		const [old, neu] = crossProjectParity(bundle);
		expect(old.onlyHere).toEqual({ secrets: ['BOT_TOKEN'], env: ['BOT_SIGNER'] });
		expect(old.differs).toEqual(['JWT_SECRET']);
		expect(neu.onlyHere).toEqual({ secrets: [], env: ['NEW_ONLY'] });
		expect(JSON.stringify(crossProjectParity(bundle))).not.toMatch(/k1|j1|j2/);
	});

	it('summarizes the sealed inventory with its read errors, names only', () => {
		const text = summarize({
			projects: [],
			local: [],
			inventory: [
				{
					project: 'p',
					items: { 'run.services': [{}, {}], 'scheduler.jobs': { 'us-central1': [{}, {}, {}] }, 'compute.disks': [], project: { projectNumber: '1' } },
					absent: ['sql.instances'],
					errors: [{ what: 'secrets', error: 'PERMISSION_DENIED' }],
				},
			],
		});
		expect(text).toContain('p inventory: 3 resource kinds, 6 entries, 1 APIs off, 1 read errors');
		expect(text).toContain('  error: secrets: PERMISSION_DENIED');
	});

	// gcloud asks "API not enabled, enable it? (y/N)" and waits on stdin when a
	// list hits a disabled API. A backup must never hang on that question.
	it('never waits on a gcloud prompt: a disabled API fails fast instead', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'fake-gcloud-'));
		const fake = join(dir, 'gcloud');
		writeFileSync(
			fake,
			[
				'#!/usr/bin/env node',
				"const quiet = process.argv.includes('--quiet') || process.env.CLOUDSDK_CORE_DISABLE_PROMPTS === '1';",
				"if (quiet) { process.stderr.write('ERROR: SERVICE_DISABLED: API has not been used in project 1\\n'); process.exit(1); }",
				"process.stderr.write('API [firestore.googleapis.com] not enabled. Would you like to enable and retry? (y/N)?');",
				"process.stdin.on('data', () => process.exit(1));",
				'setInterval(() => {}, 1000);',
			].join('\n'),
			{ mode: 0o755 },
		);
		const oldPath = process.env.PATH;
		process.env.PATH = `${dir}:${oldPath}`;
		try {
			const run = gcloudRunner({ project: 'p', account: null, timeoutMs: 5000 });
			const started = Date.now();
			const err = await run(['firestore', 'databases', 'list']).then(() => null, (e) => e);
			expect(Date.now() - started).toBeLessThan(4000);
			expect(String(err?.stderr)).toMatch(/SERVICE_DISABLED/);
		} finally {
			process.env.PATH = oldPath;
			rmSync(dir, { recursive: true, force: true });
		}
	}, 15000);
});
