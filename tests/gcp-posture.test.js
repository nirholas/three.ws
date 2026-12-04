// scripts/lib/gcp-posture.mjs: the read-only security check for a move between
// Google Cloud projects. The finding that matters most is crons enabled in two
// projects at once, since both sides share one database and the money sweeps
// would run twice. Public secrets, keys and backup buckets must be critical, and
// a retired project must serve nothing.

import { describe, it, expect } from 'vitest';
import { collectPosture, assess, report } from '../scripts/lib/gcp-posture.mjs';

const policy = (...bindings) => ({ bindings: bindings.map(([role, ...members]) => ({ role, members })) });

function fakeProject({ project, cronsEnabled = false, publicSecret = false, publicBackupBucket = false, openWorker = false }) {
	const calls = [];
	const run = async (args) => {
		calls.push(args.join(' '));
		const key = args.slice(0, 3).join(' ');
		if (key === 'run services list') {
			return [
				{
					metadata: { name: 'three-ws-api', labels: { 'cloud.googleapis.com/location': 'us-central1' }, annotations: { 'run.googleapis.com/ingress': 'all' } },
					spec: { template: { spec: { containers: [{ env: [{ name: 'CRON_SECRET' }, { name: 'APP_ORIGIN' }] }] } } },
				},
				{
					metadata: { name: 'rembg-service', labels: { 'cloud.googleapis.com/location': 'us-east4' }, annotations: {} },
					spec: { template: { spec: { containers: [{ env: openWorker ? [{ name: 'MODEL' }] : [{ name: 'API_KEY' }] }] } } },
				},
			];
		}
		if (key.startsWith('run services get-iam-policy')) return policy(['roles/run.invoker', 'allUsers']);
		if (key === 'scheduler jobs list') {
			if (!args.includes('--location=us-central1')) return [];
			return [
				{ name: `projects/${project}/locations/us-central1/jobs/tick`, state: cronsEnabled ? 'ENABLED' : 'PAUSED', httpTarget: { uri: 'https://three.ws/api/cron/scheduler-tick' } },
				{ name: `projects/${project}/locations/us-central1/jobs/other`, state: 'ENABLED', httpTarget: { uri: 'https://example.invalid/ping' } },
			];
		}
		if (key === 'storage buckets list') return [{ name: 'avatars-public' }, { name: 'three-ws-db-backups', public_access_prevention: 'enforced' }];
		if (key.startsWith('storage buckets get-iam-policy')) {
			if (args[3] === 'gs://avatars-public') return policy(['roles/storage.objectViewer', 'allUsers']);
			return publicBackupBucket ? policy(['roles/storage.objectViewer', 'allUsers']) : policy(['roles/storage.admin', 'user:owner@example.invalid']);
		}
		if (key === 'secrets list') return [{ name: `projects/${project}/secrets/WALLET_ENCRYPTION_KEY` }];
		if (key.startsWith('secrets get-iam-policy')) {
			return publicSecret
				? policy(['roles/secretmanager.secretAccessor', 'allAuthenticatedUsers'])
				: policy(['roles/secretmanager.secretAccessor', `serviceAccount:three-ws@${project}.iam.gserviceaccount.com`, 'serviceAccount:other@elsewhere.iam.gserviceaccount.com', 'serviceAccount:service-1@gcp-sa-secretmanager.iam.gserviceaccount.com']);
		}
		if (key === 'kms keyrings list') return args.includes('--location=us-central1') ? [{ name: 'r/wallet-custody' }] : [];
		if (key === 'kms keys list') return [{ name: 'k/secret-box' }];
		if (key === 'kms keys get-iam-policy') return policy(['roles/cloudkms.cryptoKeyDecrypter', `serviceAccount:three-ws@${project}.iam.gserviceaccount.com`]);
		if (key === 'iam service-accounts list') return [{ email: `inference@${project}.iam.gserviceaccount.com` }];
		if (key === 'iam service-accounts keys') return [{ name: 'keys/abc123', validAfterTime: '2026-01-01T00:00:00Z' }];
		throw new Error(`unexpected gcloud ${args.join(' ')}`);
	};
	return { run, calls };
}

const sev = (a, s) => a.findings.filter((f) => f.severity === s).map((f) => f.what);

describe('gcp posture', () => {
	it('is read-only: only list, describe and get-iam-policy calls', async () => {
		const { run, calls } = fakeProject({ project: 'new' });
		await collectPosture({ project: 'new', run });
		for (const c of calls) expect(c).toMatch(/\b(list|get-iam-policy)\b/);
	});

	it('passes a clean pair with crons enabled on one side only', async () => {
		const postures = [
			await collectPosture({ project: 'new', run: fakeProject({ project: 'new', cronsEnabled: true }).run }),
			await collectPosture({ project: 'old', run: fakeProject({ project: 'old' }).run }),
		];
		const a = assess(postures);
		expect(a.ok).toBe(true);
		expect(sev(a, 'info')).toContain('bucket avatars-public is public (allUsers as roles/storage.objectViewer)');
		expect(sev(a, 'info')).toContain('secret WALLET_ENCRYPTION_KEY grants serviceAccount:other@elsewhere.iam.gserviceaccount.com');
		expect(sev(a, 'info').join('\n')).not.toContain('gcp-sa-');
		expect(sev(a, 'warn')).toContain('user-managed key abc123 on inference@new.iam.gserviceaccount.com (since 2026-01-01T00:00:00Z)');
	});

	it('flags crons enabled in both projects at once as critical', async () => {
		const postures = [
			await collectPosture({ project: 'new', run: fakeProject({ project: 'new', cronsEnabled: true }).run }),
			await collectPosture({ project: 'old', run: fakeProject({ project: 'old', cronsEnabled: true }).run }),
		];
		const a = assess(postures);
		expect(a.ok).toBe(false);
		expect(sev(a, 'critical')[0]).toMatch(/more than one project/);
	});

	it('flags a public secret and a public backup bucket as critical', async () => {
		const p = await collectPosture({ project: 'new', run: fakeProject({ project: 'new', publicSecret: true, publicBackupBucket: true }).run });
		const crit = sev(assess([p]), 'critical');
		expect(crit).toContain('secret WALLET_ENCRYPTION_KEY is public (allAuthenticatedUsers as roles/secretmanager.secretAccessor)');
		expect(crit).toContain('bucket three-ws-db-backups is public (allUsers as roles/storage.objectViewer)');
	});

	it('warns on a public service with no credential env', async () => {
		const p = await collectPosture({ project: 'new', run: fakeProject({ project: 'new', openWorker: true }).run });
		expect(sev(assess([p]), 'warn')).toContain('service rembg-service (us-east4) is public and carries no credential-like env var');
	});

	it('holds a retired project to serving nothing', async () => {
		const p = await collectPosture({ project: 'old', run: fakeProject({ project: 'old' }).run });
		const a = assess([p], { retired: ['old'] });
		expect(sev(a, 'critical')).toContain('scheduler job other is enabled in a retired project');
		expect(sev(a, 'warn')).toContain('service three-ws-api (us-central1) is still open to the internet in a retired project');
		expect(report([p], a)).toContain('three-ws-api (us-central1) ingress=all');
	});

	it('reports read failures instead of passing silently', async () => {
		const run = async (args) => {
			if (args[0] === 'secrets' && args[1] === 'list') throw Object.assign(new Error('x'), { stderr: 'PERMISSION_DENIED' });
			return [];
		};
		const p = await collectPosture({ project: 'new', run });
		expect(sev(assess([p]), 'warn')).toContain('could not read: secrets list: PERMISSION_DENIED');
	});
});
