// scripts/lib/gcp-full-backup.mjs: everything besides env vars and secrets,
// copied privately into BOTH projects. The properties that matter: a disabled
// API is "absent", not a failure; real read errors are never swallowed; every
// copy lands in the OTHER project; copy targets are locked private before
// anything is written; nothing is ever deleted; and the run reports COMPLETE
// only when every snapshot is READY and every transfer SUCCEEDED.

import { describe, it, expect } from 'vitest';
import {
	collectInventory,
	isApiDisabled,
	mirrorBucketName,
	bucketsToMirror,
	snapshotName,
	transferStatus,
	transferJobName,
	waitTransfers,
	runDataBackup,
	dataReport,
} from '../scripts/lib/gcp-full-backup.mjs';

const disabled = () => Object.assign(new Error('x'), { stderr: 'ERROR: (gcloud) SERVICE_DISABLED: API has not been used in project 1' });
const denied = () => Object.assign(new Error('x'), { stderr: 'ERROR: PERMISSION_DENIED: caller lacks permission' });
const notFound = () => Object.assign(new Error('x'), { stderr: 'ERROR: 404 bucket not found' });

/**
 * A fake project. `world` is shared between both fakes so a snapshot created
 * by one project of the other's disk, and buckets by global name, behave like
 * the real thing.
 */
function fakeProject(world, { project, number, disks = [], buckets = [], firestore = [], redis = {}, crossSnapshot = true, transferResult = 'SUCCESS', publicBucket = null, trialBilling = false }) {
	const calls = [];
	world.numbers[project] = number;
	for (const b of buckets) world.buckets[b] = world.buckets[b] || { project, pap: 'inherited', ubla: false, versioning: false, policy: { bindings: [] } };
	if (publicBucket) world.buckets[publicBucket].policy = { bindings: [{ role: 'roles/storage.objectViewer', members: ['allUsers'] }] };
	const run = async (args) => {
		const line = args.join(' ');
		calls.push(line);
		const k = args.slice(0, 3).join(' ');
		if (/\b(delete|remove-iam-policy-binding)\b/.test(line)) throw new Error(`destructive call: ${line}`);
		if (k === 'projects describe ' + project) return { projectId: project, projectNumber: number };
		if (args[0] === 'auth' && args[1] === 'print-access-token') return Buffer.from(`token-${project}\n`);
		if (args[0] === 'projects' && args[1] === 'get-iam-policy') return { bindings: [] };
		if (line === 'storage buckets list') return Object.entries(world.buckets).filter(([, v]) => v.project === project).map(([name]) => ({ name, location: 'US' }));
		if (line === 'compute disks list') return disks.map((d) => ({ name: d, zone: `https://x/zones/us-central1-a`, sizeGb: '10' }));
		if (line === 'firestore databases list') return firestore.map((id) => ({ name: `projects/${project}/databases/${id}` }));
		if (k === 'redis instances list') {
			const region = args[3].split('=')[1];
			return (redis[region] || []).map((id) => ({ name: `projects/${project}/locations/${region}/instances/${id}` }));
		}
		if (k === 'transfer operations list') {
			const name = args.find((a) => a.startsWith('--job-names=')).split('=')[1];
			const t = world.transfers[name];
			t.polls++;
			return [{ metadata: { status: t.polls >= 2 ? transferResult : 'IN_PROGRESS' } }];
		}
		if (line === 'sql instances list') throw disabled();
		if (args[0] === 'run' && args[2] === 'list') return [];
		if (/ list\b| list-configs\b/.test(line) || args.includes('list')) return [];
		if (/get-iam-policy/.test(line) && args[0] !== 'storage') return { bindings: [] };

		if (k === 'storage buckets describe') {
			const b = world.buckets[args[3].slice(5)];
			if (!b) throw notFound();
			return { public_access_prevention: b.pap, uniform_bucket_level_access: b.ubla, versioning_enabled: b.versioning };
		}
		if (k === 'storage buckets create') {
			const name = args[3].slice(5);
			world.buckets[name] = {
				project,
				pap: args.includes('--public-access-prevention') ? 'enforced' : 'inherited',
				ubla: args.includes('--uniform-bucket-level-access'),
				versioning: false,
				cls: (args.find((a) => a.startsWith('--default-storage-class=')) || '').split('=')[1],
				policy: { bindings: [] },
			};
			return '';
		}
		if (k === 'storage buckets update') {
			const b = world.buckets[args[3].slice(5)];
			if (b.project !== project) throw denied();
			Object.assign(b, { pap: 'enforced', ubla: true, versioning: true });
			return '';
		}
		if (k === 'storage buckets get-iam-policy') return world.buckets[args[3].slice(5)].policy;
		if (k === 'storage buckets add-iam-policy-binding') {
			const b = world.buckets[args[3].replace(/^gs:\/\//, '')];
			if (!b) throw notFound();
			if (b.project !== project) throw denied();
			const member = args[4].split('=')[1];
			// Real IAM: a project's Storage Transfer agent exists only after
			// someone asked the Storage Transfer API for it.
			const sts = member.match(/project-(\d+)@storage-transfer-service/);
			if (sts && !world.stsAgents.has(sts[1])) {
				throw Object.assign(new Error('x'), { stderr: `ERROR: (gcloud.storage.buckets.add-iam-policy-binding) HTTPError 400: Service account project-${sts[1]}@storage-transfer-service.iam.gserviceaccount.com does not exist.` });
			}
			const role = args[5].split('=')[1];
			b.policy.bindings.push({ role, members: [member] });
			return '';
		}
		if (args[0] === 'firestore' && args[1] === 'export') {
			world.exports.push(args[2]);
			return '';
		}
		if (k === 'redis instances export') {
			// Real Memorystore: the export fails unless its agent can also
			// read the bucket's metadata (storage.buckets.get).
			const bk = world.buckets[args[3].replace(/^gs:\/\/([^/]+).*$/, '$1')];
			const agent = `serviceAccount:service-${number}@cloud-redis.iam.gserviceaccount.com`;
			const canGet = bk.policy.bindings.some((x) => x.members.includes(agent) && /legacyBucketReader|legacyBucketWriter|legacyBucketOwner|storage\.admin/.test(x.role));
			if (!canGet) throw Object.assign(new Error('x'), { stderr: `ERROR: (gcloud.redis.instances.export) GCS access denied: ${agent} does not have storage.buckets.get access` });
			world.exports.push(args[3]);
			return '';
		}
		if (k === 'compute snapshots create') {
			const src = args.find((a) => a.startsWith('--source-disk=')).split('=')[1];
			const srcProject = src.split('/')[1];
			if (srcProject !== project && !crossSnapshot) throw denied();
			if (srcProject !== project && trialBilling) throw Object.assign(new Error('x'), { stderr: 'ERROR: (gcloud.compute.snapshots.create) HTTPError 400: Windows VM instances are not included with the free trial. To use them, first enable billing on your account.' });
			world.snapshots[`${project}/${args[3]}`] = { status: 'CREATING', polls: 0 };
			return '';
		}
		if (k === 'compute snapshots describe') {
			const s = world.snapshots[`${project}/${args[3]}`];
			s.polls++;
			if (s.polls >= 2) s.status = 'READY';
			return { status: s.status };
		}
		if (k === 'transfer jobs create') {
			const name = args.find((a) => a.startsWith('--name=')).split('=')[1];
			world.transfers[name] = { project, src: args[3], dst: args[4], polls: 0 };
			return '';
		}
		throw new Error(`unexpected gcloud ${line}`);
	};
	return { project, run, calls };
}

const newWorld = () => ({ buckets: {}, snapshots: {}, transfers: {}, exports: [], numbers: {}, stsAgents: new Set(), agentLookups: [] });

/** The Storage Transfer API: asking for a project's agent creates it. */
const fakeFetch = (world) => async (url, init) => {
	const m = String(url).match(/^https:\/\/storagetransfer\.googleapis\.com\/v1\/googleServiceAccounts\/([^/?]+)$/);
	if (!m) throw new Error(`unexpected fetch ${url}`);
	const project = decodeURIComponent(m[1]);
	world.agentLookups.push({ project, auth: init?.headers?.Authorization });
	// Real API: a user login must name the project to bill, or it is refused.
	if (init?.headers?.['x-goog-user-project'] !== project) {
		return { ok: false, status: 403, text: async () => JSON.stringify({ error: { code: 403, message: 'The storagetransfer.googleapis.com API requires a quota project, which is not set by default.' } }, null, 2) };
	}
	const number = world.numbers[project];
	world.stsAgents.add(number);
	return { ok: true, status: 200, json: async () => ({ accountEmail: `project-${number}@storage-transfer-service.iam.gserviceaccount.com`, subjectId: '1' }) };
};
const noSleep = async () => {};
// A wait that never ends would spin forever with noSleep; cap it.
const timeouts = { snapshots: 2000, transfers: 2000 };

describe('gcp full backup: inventory', () => {
	it('records a disabled API as absent and a denied read as an error', async () => {
		const run = async (args) => {
			if (args[0] === 'sql') throw disabled();
			if (args[0] === 'secrets' && args[1] === 'list') throw denied();
			return [];
		};
		const inv = await collectInventory({ project: 'p', run, locations: ['us-central1'] });
		expect(inv.absent).toContain('sql.instances');
		expect(inv.errors).toEqual([{ what: 'secrets', error: 'ERROR: PERMISSION_DENIED: caller lacks permission' }]);
		expect(isApiDisabled(denied())).toBe(false);
	});

	it('reads only: every inventory call is a list, describe or get-iam-policy', async () => {
		const world = newWorld();
		const p = fakeProject(world, { project: 'a', number: '1', buckets: ['three-ws-avatars'] });
		await collectInventory({ project: 'a', run: p.run, locations: ['us-central1'] });
		for (const c of p.calls) expect(c).toMatch(/\b(list|list-configs|describe|get-iam-policy)\b/);
	});
});

describe('gcp full backup: names', () => {
	it('keeps mirror, snapshot and job names inside Google limits', () => {
		expect(mirrorBucketName('three-ws-avatars')).toBe('three-ws-avatars-mirror');
		const long = mirrorBucketName('x'.repeat(60));
		expect(long.length).toBeLessThanOrEqual(63);
		expect(mirrorBucketName('x'.repeat(60))).toBe(long);
		const snap = snapshotName('20261204t120000z', 'a-very-long-disk-name-that-goes-on-and-on-for-a-while', 'us-central1-a');
		expect(snap.length).toBeLessThanOrEqual(63);
		expect(snap).toMatch(/^[a-z][a-z0-9-]*[a-z0-9]$/);
		expect(transferJobName('20261204T120000Z', 3)).toBe('transferJobs/three-ws-backup-20261204t120000z-3');
	});

	it('mirrors three.ws buckets only, never a mirror or the env backup bucket', () => {
		const inv = { items: { 'storage.buckets': [{ name: 'three-ws-avatars' }, { name: 'three-ws-avatars-mirror' }, { name: 'three-ws-env-backups-1' }, { name: 'three-ws_cloudbuild' }, { name: 'unrelated' }, { name: 'bot-state' }, { name: 'threews-forge', location: 'US-CENTRAL1' }] } };
		expect(bucketsToMirror(inv)).toEqual([
			{ name: 'three-ws-avatars', location: 'us' },
			{ name: 'threews-forge', location: 'us-central1' },
		]);
		expect(bucketsToMirror(inv, { include: ['bot-state'] }).map((b) => b.name)).toEqual(['three-ws-avatars', 'bot-state', 'threews-forge']);
	});

	it('reduces transfer operations to one status, failure first', () => {
		expect(transferStatus([])).toBe('PENDING');
		expect(transferStatus([{ metadata: { status: 'SUCCESS' } }, { metadata: { status: 'FAILED' } }])).toBe('FAILED');
		expect(transferStatus([{ metadata: { status: 'SUCCESS' } }, { metadata: { status: 'IN_PROGRESS' } }])).toBe('IN_PROGRESS');
		expect(transferStatus([{ metadata: { status: 'SUCCESS' } }])).toBe('SUCCESS');
	});

	it('stops waiting on a job after five read failures in a row', async () => {
		let n = 0;
		const run = async () => {
			n++;
			throw denied();
		};
		const status = await waitTransfers({ run, jobNames: ['transferJobs/j'], sleep: noSleep, timeoutMs: 2000 });
		expect(n).toBe(5);
		expect(status['transferJobs/j']).toMatch(/^ERROR /);
	});
});

describe('gcp full backup: two projects into each other', () => {
	const setup = (opts = {}) => {
		const world = newWorld();
		const a = fakeProject(world, { project: 'new', number: '111', disks: ['vm-disk'], buckets: ['three-ws-avatars'], firestore: ['(default)'], ...opts.a });
		const b = fakeProject(world, { project: 'old', number: '222', disks: ['gpu-disk'], buckets: ['three-ws-forge', 'not-ours'], redis: { 'us-central1': ['cache'] }, ...opts.b });
		return { world, a, b, targets: [a, b] };
	};

	it('copies every disk, database, Redis instance and three.ws bucket into the other project', async () => {
		const { world, a, b, targets } = setup();
		const r = await runDataBackup({ targets, stamp: '20261204t120000z', sleep: noSleep, timeouts, fetch: fakeFetch(world) });
		expect(r.problems).toEqual([]);
		expect(r.complete).toBe(true);

		// Disks: each snapshot lives in the project that does NOT own the disk.
		expect(r.snapshots.map((s) => [s.disk, s.project, s.status])).toEqual([
			['vm-disk', 'old', 'READY'],
			['gpu-disk', 'new', 'READY'],
		]);

		// Exports land in each project's own locked backup bucket.
		expect(world.exports).toEqual([
			'gs://three-ws-env-backups-111/data/20261204t120000z/firestore/default',
			'gs://three-ws-env-backups-222/data/20261204t120000z/redis/us-central1-cache.rdb',
		]);

		// Buckets and exports are mirrored across, run by the receiving project.
		const jobs = Object.values(world.transfers).map((t) => `${t.project}: ${t.src} -> ${t.dst}`);
		expect(jobs).toEqual([
			'old: gs://three-ws-avatars -> gs://three-ws-avatars-mirror',
			'old: gs://three-ws-env-backups-111/data/20261204t120000z/ -> gs://three-ws-env-backups-222/data/20261204t120000z/from-new/',
			'new: gs://three-ws-forge -> gs://three-ws-forge-mirror',
			'new: gs://three-ws-env-backups-222/data/20261204t120000z/ -> gs://three-ws-env-backups-111/data/20261204t120000z/from-old/',
		]);
		expect(world.buckets['not-ours-mirror']).toBeUndefined();

		// Every bucket written to is private and locked.
		for (const name of ['three-ws-avatars-mirror', 'three-ws-forge-mirror', 'three-ws-env-backups-111', 'three-ws-env-backups-222']) {
			const bk = world.buckets[name];
			expect(bk.pap).toBe('enforced');
			expect(bk.ubla).toBe(true);
			expect(bk.versioning).toBe(true);
			expect(bk.policy.bindings.flatMap((x) => x.members)).not.toContain('allUsers');
		}
		expect(world.buckets['three-ws-avatars-mirror'].project).toBe('old');
		expect(world.buckets['three-ws-avatars-mirror'].cls).toBe('ARCHIVE');

		// The receiving project's transfer agent reads the source and writes the mirror.
		const agentOld = 'serviceAccount:project-222@storage-transfer-service.iam.gserviceaccount.com';
		expect(world.buckets['three-ws-avatars'].policy.bindings).toContainEqual({ role: 'roles/storage.objectViewer', members: [agentOld] });
		expect(world.buckets['three-ws-avatars-mirror'].policy.bindings).toContainEqual({ role: 'roles/storage.objectAdmin', members: [agentOld] });

		// Firestore and Redis agents may write to their own project's backup bucket.
		expect(world.buckets['three-ws-env-backups-111'].policy.bindings).toContainEqual({ role: 'roles/storage.objectAdmin', members: ['serviceAccount:service-111@gcp-sa-firestore.iam.gserviceaccount.com'] });
		expect(world.buckets['three-ws-env-backups-222'].policy.bindings).toContainEqual({ role: 'roles/storage.objectAdmin', members: ['serviceAccount:service-222@cloud-redis.iam.gserviceaccount.com'] });
		expect(world.buckets['three-ws-env-backups-222'].policy.bindings).toContainEqual({ role: 'roles/storage.legacyBucketReader', members: ['serviceAccount:service-222@cloud-redis.iam.gserviceaccount.com'] });

		// Each receiving project's transfer agent was created through the API, with that project's own login, once.
		expect(world.agentLookups).toEqual([
			{ project: 'old', auth: 'Bearer token-old' },
			{ project: 'new', auth: 'Bearer token-new' },
		]);

		expect(dataReport(r)).toMatch(/COMPLETE: every disk/);
		for (const c of [...a.calls, ...b.calls]) expect(c).not.toMatch(/\bdelete\b/);
	});

	it('uses the storage class asked for in a project', async () => {
		const { world, targets } = setup();
		await runDataBackup({ targets, stamp: 's1', sleep: noSleep, timeouts, fetch: fakeFetch(world), mirrorClass: { old: 'COLDLINE' } });
		expect(world.buckets['three-ws-avatars-mirror'].cls).toBe('COLDLINE');
		expect(world.buckets['three-ws-forge-mirror'].cls).toBe('ARCHIVE');
	});

	it('is NOT COMPLETE when a disk could only be snapshotted inside its own project', async () => {
		const { world, targets } = setup({ b: { crossSnapshot: false } });
		const r = await runDataBackup({ targets, stamp: 's2', sleep: noSleep, timeouts, fetch: fakeFetch(world) });
		const vm = r.snapshots.find((s) => s.disk === 'vm-disk');
		expect(vm).toMatchObject({ project: 'new', crossProject: false });
		expect(r.complete).toBe(false);
		expect(r.problems.join('\n')).toMatch(/vm-disk is only in its own project new/);
	});

	it("snapshots a disk across with its own project's login when the other login cannot read it", async () => {
		const { world, targets } = setup({ b: { crossSnapshot: false } });
		const bridges = [];
		const runnerFor = (project, account) => {
			bridges.push(`${project} as ${account}`);
			return fakeProject(world, { project, number: world.numbers[project] }).run;
		};
		targets[0].account = 'owner@new';
		targets[1].account = 'owner@old';
		const r = await runDataBackup({ targets, stamp: 's6', sleep: noSleep, timeouts, fetch: fakeFetch(world), runnerFor });
		expect(r.snapshots.find((s) => s.disk === 'vm-disk')).toMatchObject({ project: 'old', crossProject: true, status: 'READY' });
		expect(bridges).toContain('old as owner@new');
		expect(r.problems).toEqual([]);
		expect(r.complete).toBe(true);
	});

	it('names billing, not access, when the receiving project is on the free trial', async () => {
		const { world, targets } = setup({ a: { trialBilling: true } });
		targets[0].account = 'owner@new';
		targets[1].account = 'owner@old';
		// The disk's own login acting in the trial project is refused for another reason.
		const runnerFor = () => async () => {
			throw Object.assign(new Error('x'), { stderr: "ERROR: HTTPError 403: Required 'compute.snapshots.create' permission" });
		};
		const r = await runDataBackup({ targets, stamp: 's7', sleep: noSleep, timeouts, fetch: fakeFetch(world), runnerFor });
		const gpu = r.snapshots.find((s) => s.disk === 'gpu-disk');
		expect(gpu).toMatchObject({ project: 'old', crossProject: false });
		const line = r.problems.find((p) => p.includes('gpu-disk'));
		expect(line).toMatch(/new is on the free trial/);
		expect(line).not.toMatch(/grant the other project/);
		expect(r.complete).toBe(false);
	});

	it('reports a refused Storage Transfer API call on one line, with its message', async () => {
		const { world, targets } = setup();
		const bare = async (url, init) => fakeFetch(world)(url, { headers: { Authorization: init.headers.Authorization } });
		const r = await runDataBackup({ targets, stamp: 's8', sleep: noSleep, timeouts, fetch: bare });
		const line = r.problems.find((p) => p.includes('Storage Transfer agent'));
		expect(line).toMatch(/HTTP 403: The storagetransfer.googleapis.com API requires a quota project/);
		expect(line).not.toMatch(/\n/);
		expect(r.complete).toBe(false);
	});

	it('is NOT COMPLETE when a transfer fails', async () => {
		const { world, targets } = setup({ a: { transferResult: 'FAILED' } });
		const r = await runDataBackup({ targets, stamp: 's3', sleep: noSleep, timeouts, fetch: fakeFetch(world) });
		expect(r.complete).toBe(false);
		expect(r.problems.join('\n')).toMatch(/transfer old\/three-ws-forge -> new\/three-ws-forge-mirror: FAILED/);
		expect(dataReport(r)).toMatch(/NOT COMPLETE/);
	});

	it('refuses to copy into a backup bucket that has a public binding', async () => {
		const world = newWorld();
		world.buckets['three-ws-env-backups-111'] = { project: 'new', pap: 'enforced', ubla: true, versioning: true, policy: { bindings: [{ role: 'roles/storage.objectViewer', members: ['allUsers'] }] } };
		const a = fakeProject(world, { project: 'new', number: '111', firestore: ['(default)'] });
		const b = fakeProject(world, { project: 'old', number: '222' });
		const r = await runDataBackup({ targets: [a, b], stamp: 's4', sleep: noSleep, timeouts, fetch: fakeFetch(world) });
		expect(world.exports).toEqual([]);
		expect(r.problems.join('\n')).toMatch(/new backup bucket: gs:\/\/three-ws-env-backups-111 has a public binding/);
		expect(r.complete).toBe(false);
	});

	it('never claims COMPLETE without waiting', async () => {
		const { world, targets } = setup();
		const r = await runDataBackup({ targets, stamp: 's5', sleep: noSleep, timeouts, fetch: fakeFetch(world), wait: false });
		expect(r.complete).toBe(false);
		expect(dataReport(r)).toMatch(/NOT CONFIRMED/);
	});

	it('takes exactly two projects', async () => {
		await expect(runDataBackup({ targets: [{ project: 'x', run: async () => [] }], stamp: 's', sleep: noSleep, timeouts, fetch: fakeFetch(newWorld()) })).rejects.toThrow(/exactly two/);
	});
});
