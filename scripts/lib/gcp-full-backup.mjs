// Everything else in a Google Cloud project that could be lost, backed up into
// BOTH projects and never public. scripts/lib/env-backup.mjs seals the env vars
// and secrets; this module covers the rest:
//
//   inventory  the full configuration of every resource, as gcloud returns it:
//              Cloud Run services and jobs, Scheduler jobs, IAM, service
//              accounts, secret and KMS key policies, buckets and their
//              policies, VMs (with their metadata), disks, snapshots, network,
//              load balancer pieces, Redis, Firestore, registries, build
//              triggers, Pub/Sub, Cloud Tasks, monitoring, log sinks, DNS,
//              enabled APIs. It goes inside the sealed env bundle, because VM
//              metadata and service configs can carry values.
//   data       Firestore databases and Memorystore Redis exported into the
//              project's own private backup bucket; every disk snapshotted
//              into the OTHER project (so losing one project loses no disk).
//   mirror     the contents of every three.ws bucket, and each project's data
//              exports, copied into private ARCHIVE-class buckets in the other
//              project by Storage Transfer Service (server side, keeps running
//              if this machine goes away, never deletes anything).
//
// Every write here is additive: new buckets, new snapshots, new exports, new
// bucket-level grants to Google's own transfer, Firestore and Redis agents.
// Nothing is deleted, overwritten in place, or made public. Every gcloud call
// goes through an injected runner (gcloudRunner in ./env-backup.mjs) so tests
// drive it without a session.

import { mapLimit } from './env-backup.mjs';

const PUBLIC_MEMBERS = new Set(['allUsers', 'allAuthenticatedUsers']);

// "This API is not enabled" means the project has none of that resource. It is
// recorded as absent, not as a read error, so it cannot fail a backup.
export function isApiDisabled(err) {
	return /SERVICE_DISABLED|has not been used in project|is not enabled|accessNotConfigured|API has not been enabled/i.test(
		String(err?.stderr || err?.message || err),
	);
}

const errText = (err) => String(err?.stderr || err?.message || err).trim().split('\n')[0];

// Project-wide lists. Each entry: key, gcloud args.
const GLOBAL_LISTS = [
	['run.services', ['run', 'services', 'list']],
	['run.jobs', ['run', 'jobs', 'list']],
	['iam.serviceAccounts', ['iam', 'service-accounts', 'list']],
	['secrets', ['secrets', 'list']],
	['storage.buckets', ['storage', 'buckets', 'list']],
	['compute.instances', ['compute', 'instances', 'list']],
	['compute.disks', ['compute', 'disks', 'list']],
	['compute.snapshots', ['compute', 'snapshots', 'list']],
	['compute.images', ['compute', 'images', 'list', '--no-standard-images']],
	['compute.addresses', ['compute', 'addresses', 'list']],
	['compute.networks', ['compute', 'networks', 'list']],
	['compute.subnets', ['compute', 'networks', 'subnets', 'list']],
	['compute.firewallRules', ['compute', 'firewall-rules', 'list']],
	['compute.routers', ['compute', 'routers', 'list']],
	['compute.forwardingRules', ['compute', 'forwarding-rules', 'list']],
	['compute.urlMaps', ['compute', 'url-maps', 'list']],
	['compute.backendServices', ['compute', 'backend-services', 'list']],
	['compute.backendBuckets', ['compute', 'backend-buckets', 'list']],
	['compute.targetHttpsProxies', ['compute', 'target-https-proxies', 'list']],
	['compute.targetHttpProxies', ['compute', 'target-http-proxies', 'list']],
	['compute.sslCertificates', ['compute', 'ssl-certificates', 'list']],
	['compute.sslPolicies', ['compute', 'ssl-policies', 'list']],
	['compute.healthChecks', ['compute', 'health-checks', 'list']],
	['compute.negs', ['compute', 'network-endpoint-groups', 'list']],
	['compute.securityPolicies', ['compute', 'security-policies', 'list']],
	['compute.resourcePolicies', ['compute', 'resource-policies', 'list']],
	['firestore.databases', ['firestore', 'databases', 'list']],
	['artifacts.repositories', ['artifacts', 'repositories', 'list']],
	['builds.triggers', ['builds', 'triggers', 'list']],
	['pubsub.topics', ['pubsub', 'topics', 'list']],
	['pubsub.subscriptions', ['pubsub', 'subscriptions', 'list']],
	['monitoring.uptime', ['monitoring', 'uptime', 'list-configs']],
	['monitoring.policies', ['monitoring', 'policies', 'list']],
	['monitoring.channels', ['beta', 'monitoring', 'channels', 'list']],
	['logging.sinks', ['logging', 'sinks', 'list']],
	['logging.metrics', ['logging', 'metrics', 'list']],
	['dns.zones', ['dns', 'managed-zones', 'list']],
	['services.enabled', ['services', 'list', '--enabled']],
	['sql.instances', ['sql', 'instances', 'list']],
];

// Per-location lists.
const REGIONAL_LISTS = [
	['scheduler.jobs', (l) => ['scheduler', 'jobs', 'list', `--location=${l}`]],
	['tasks.queues', (l) => ['tasks', 'queues', 'list', `--location=${l}`]],
	['redis.instances', (l) => ['redis', 'instances', 'list', `--region=${l}`]],
	['vpcAccess.connectors', (l) => ['compute', 'networks', 'vpc-access', 'connectors', 'list', `--region=${l}`]],
	['functions', (l) => ['functions', 'list', `--regions=${l}`]],
];

export const DEFAULT_LOCATIONS = ['us-central1', 'us-east4', 'europe-west4', 'europe-west1'];

/**
 * Read the full configuration of everything in one project. Returns raw
 * gcloud JSON per key, the keys whose API is off (`absent`), and real read
 * failures (`errors`).
 */
export async function collectInventory({ project, run, locations = DEFAULT_LOCATIONS, concurrency = 8, log = () => {} }) {
	const items = {};
	const absent = [];
	const errors = [];
	const read = async (key, args) => {
		try {
			return await run(args);
		} catch (err) {
			if (isApiDisabled(err)) absent.push(key);
			else errors.push({ what: key, error: errText(err) });
			return null;
		}
	};

	log(`[${project}] inventory: project policy and ${GLOBAL_LISTS.length} resource lists`);
	items['project'] = await read('project', ['projects', 'describe', project]);
	items['project.iamPolicy'] = await read('project.iamPolicy', ['projects', 'get-iam-policy', project]);
	await mapLimit(GLOBAL_LISTS, concurrency, async ([key, args]) => {
		items[key] = await read(key, args);
	});

	const locs = new Set(locations);
	for (const s of items['run.services'] || []) {
		const l = s.metadata?.labels?.['cloud.googleapis.com/location'];
		if (l) locs.add(l);
	}
	// Every region a disk or VM lives in, so Redis, Scheduler and friends there are read too.
	for (const r of [...(items['compute.disks'] || []), ...(items['compute.instances'] || [])]) {
		const z = String(r.zone || r.region || '').split('/').pop();
		const region = r.zone ? z.replace(/-[a-z]$/, '') : z;
		if (region) locs.add(region);
	}
	log(`[${project}] inventory: ${REGIONAL_LISTS.length} regional lists in ${locs.size} locations`);
	for (const [key, argsFor] of REGIONAL_LISTS) {
		const byLocation = {};
		await mapLimit([...locs], concurrency, async (l) => {
			const v = await read(`${key} ${l}`, argsFor(l));
			if (Array.isArray(v) && v.length) byLocation[l] = v;
		});
		items[key] = byLocation;
	}

	log(`[${project}] inventory: per-resource IAM policies`);
	const policies = {};
	await mapLimit(items['run.services'] || [], concurrency, async (s) => {
		const name = s.metadata?.name;
		const region = s.metadata?.labels?.['cloud.googleapis.com/location'];
		policies[`run.service ${region}/${name}`] = await read(`iam run.service ${name}`, ['run', 'services', 'get-iam-policy', name, `--region=${region}`]);
	});
	await mapLimit(items['secrets'] || [], concurrency, async (s) => {
		const name = String(s.name || '').split('/').pop();
		policies[`secret ${name}`] = await read(`iam secret ${name}`, ['secrets', 'get-iam-policy', name]);
	});
	await mapLimit(items['storage.buckets'] || [], concurrency, async (b) => {
		const name = bucketName(b);
		policies[`bucket ${name}`] = await read(`iam bucket ${name}`, ['storage', 'buckets', 'get-iam-policy', `gs://${name}`]);
	});
	await mapLimit(items['iam.serviceAccounts'] || [], concurrency, async (a) => {
		policies[`serviceAccount ${a.email}`] = await read(`iam serviceAccount ${a.email}`, ['iam', 'service-accounts', 'get-iam-policy', a.email]);
	});
	items['iamPolicies'] = policies;

	return { project, items, absent: absent.sort(), errors };
}

export function bucketName(b) {
	return b?.name || String(b?.storage_url || '').replace(/^gs:\/\//, '').replace(/\/$/, '');
}

/** Names of the disks in an inventory, with zone or region. */
export function disksOf(inventory) {
	return (inventory.items['compute.disks'] || []).map((d) => {
		const zone = d.zone ? String(d.zone).split('/').pop() : null;
		const region = !zone && d.region ? String(d.region).split('/').pop() : null;
		return { name: d.name, zone, region, sizeGb: Number(d.sizeGb) || 0 };
	});
}

const THREE_WS_BUCKET = /three-?ws|threews/i;
// Mirrors and backup buckets are copies already; _cloudbuild buckets hold build
// sources that are rebuilt from git.
const NOT_MIRRORED = /-mirror(-[0-9a-f]{6})?$|^three-ws-env-backups-|_cloudbuild$/;

/** The bucket a source bucket is mirrored into (global names, max 63 chars). */
export function mirrorBucketName(src) {
	const name = `${src}-mirror`;
	if (name.length <= 63) return name;
	let h = 0;
	for (const ch of src) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return `${src.slice(0, 63 - 14)}-mirror-${h.toString(16).padStart(6, '0').slice(0, 6)}`;
}

/**
 * Which buckets of a project get mirrored: every three.ws bucket plus any named
 * in `include` (three.ws data under another name), never a mirror, a backup
 * bucket or build sources.
 */
export function bucketsToMirror(inventory, { match = THREE_WS_BUCKET, include = [] } = {}) {
	const extra = new Set(include);
	return (inventory.items['storage.buckets'] || [])
		.map((b) => ({ name: bucketName(b), location: String(b.location || 'US').toLowerCase() }))
		.filter((b) => (match.test(b.name) || extra.has(b.name)) && !NOT_MIRRORED.test(b.name));
}

async function grant(run, url, member, roles) {
	for (const role of roles) {
		await run(['storage', 'buckets', 'add-iam-policy-binding', url, `--member=${member}`, `--role=${role}`], { raw: true });
	}
}

function bucketPolicyIsPrivate(policy) {
	for (const b of policy?.bindings || []) for (const m of b.members || []) if (PUBLIC_MEMBERS.has(m)) return false;
	return true;
}

/**
 * A private bucket to receive copies: public access prevention enforced,
 * uniform access, versioning on. ARCHIVE class by default (cold storage,
 * read back only on a restore). Created when missing, tightened when looser,
 * refused if it still is not private.
 */
export async function ensurePrivateBucket({ run, url, location, storageClass = 'ARCHIVE', log = () => {} }) {
	const describe = () => run(['storage', 'buckets', 'describe', url]);
	let desc;
	try {
		desc = await describe();
	} catch (err) {
		if (!/not ?found|404|does not exist/i.test(String(err?.stderr || err?.message || err))) throw err;
		log(`creating private bucket ${url} (${location}, ${storageClass})`);
		await run(
			['storage', 'buckets', 'create', url, `--location=${location}`, `--default-storage-class=${storageClass}`, '--uniform-bucket-level-access', '--public-access-prevention'],
			{ raw: true },
		);
		desc = await describe();
	}
	const flags = (d) => ({
		pap: d?.public_access_prevention ?? d?.iamConfiguration?.publicAccessPrevention ?? null,
		ubla: d?.uniform_bucket_level_access ?? d?.iamConfiguration?.uniformBucketLevelAccess?.enabled ?? false,
		versioning: d?.versioning_enabled ?? d?.versioning?.enabled ?? false,
	});
	let f = flags(desc);
	if (f.pap !== 'enforced' || !f.ubla || !f.versioning) {
		await run(['storage', 'buckets', 'update', url, '--public-access-prevention', '--uniform-bucket-level-access', '--versioning'], { raw: true });
		f = flags(await describe());
	}
	if (f.pap !== 'enforced' || !f.ubla) throw new Error(`${url} is not locked private; nothing copied into it`);
	if (!bucketPolicyIsPrivate(await run(['storage', 'buckets', 'get-iam-policy', url]))) {
		throw new Error(`${url} has a public binding; nothing copied into it`);
	}
}

/**
 * Export every Firestore database and every Memorystore Redis instance of a
 * project into its private backup bucket under data/<stamp>/. Google's own
 * Firestore and Redis agents get write access on that one bucket first.
 */
export async function exportProjectData({ project, projectNumber, run, inventory, bucket, stamp, log = () => {} }) {
	const url = `gs://${bucket}`;
	const done = [];
	const errors = [];

	const databases = inventory.items['firestore.databases'] || [];
	if (databases.length) {
		try {
			await grant(run, url, `serviceAccount:service-${projectNumber}@gcp-sa-firestore.iam.gserviceaccount.com`, ['roles/storage.objectAdmin']);
		} catch (err) {
			errors.push({ what: 'grant firestore agent', error: errText(err) });
		}
	}
	for (const db of databases) {
		const id = String(db.name || '').split('/').pop() || '(default)';
		const dest = `${url}/data/${stamp}/firestore/${id.replace(/[()]/g, '')}`;
		log(`[${project}] exporting Firestore ${id} -> ${dest}`);
		try {
			await run(['firestore', 'export', dest, `--database=${id}`], { raw: true });
			done.push(dest);
		} catch (err) {
			errors.push({ what: `firestore export ${id}`, error: errText(err) });
		}
	}

	const redis = Object.entries(inventory.items['redis.instances'] || {}).flatMap(([region, list]) => list.map((r) => ({ region, id: String(r.name).split('/').pop() })));
	if (redis.length) {
		try {
			// Memorystore also reads the bucket's metadata (storage.buckets.get)
			// before it writes, which objectAdmin alone does not grant.
			await grant(run, url, `serviceAccount:service-${projectNumber}@cloud-redis.iam.gserviceaccount.com`, ['roles/storage.objectAdmin', 'roles/storage.legacyBucketReader']);
		} catch (err) {
			errors.push({ what: 'grant redis agent', error: errText(err) });
		}
	}
	for (const r of redis) {
		const dest = `${url}/data/${stamp}/redis/${r.region}-${r.id}.rdb`;
		log(`[${project}] exporting Redis ${r.id} -> ${dest}`);
		try {
			await run(['redis', 'instances', 'export', dest, r.id, `--region=${r.region}`], { raw: true });
			done.push(dest);
		} catch (err) {
			errors.push({ what: `redis export ${r.id}`, error: errText(err) });
		}
	}
	return { project, done, errors };
}

/** A snapshot name: lowercase, starts with a letter, at most 63 chars, unique per disk. */
export function snapshotName(stamp, disk, where) {
	const base = `bak-${stamp}-${where || 'g'}-${disk}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
	if (base.length <= 63) return base.replace(/-+$/, '');
	let h = 0;
	for (const ch of base) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return `${base.slice(0, 55).replace(/-+$/, '')}-${h.toString(16).slice(0, 7)}`;
}

/**
 * Snapshot every disk of `source` into `dest` (the other project), so the disk
 * survives losing its own project. If the destination identity cannot read the
 * source disk, the snapshot is taken in the source project instead and that is
 * reported as not cross-project (with the grant that fixes it).
 */
export async function snapshotDisks({ source, dest, bridge = null, disks, stamp, log = () => {} }) {
	const results = [];
	for (const d of disks) {
		const where = d.zone || d.region;
		const name = snapshotName(stamp, d.name, where);
		const sourceDisk = `projects/${source.project}/${d.zone ? `zones/${d.zone}` : `regions/${d.region}`}/disks/${d.name}`;
		const args = (extra) => ['compute', 'snapshots', 'create', name, `--source-disk=${sourceDisk}`, '--async', ...extra];
		try {
			log(`[${dest.project}] snapshot of ${source.project}/${d.name} (${d.sizeGb} GB) -> ${name}`);
			await dest.run(args([]), { raw: true });
			results.push({ disk: d.name, snapshot: name, project: dest.project, crossProject: true });
		} catch (err) {
			let crossError = errText(err);
			if (bridge) {
				// The disk's own login, acting in the receiving project: it can
				// read the disk, and (with access there) create the snapshot.
				try {
					await bridge(args([]), { raw: true });
					results.push({ disk: d.name, snapshot: name, project: dest.project, crossProject: true, via: 'source login' });
					continue;
				} catch (err3) {
					crossError = `${crossError}; with the disk's own login: ${errText(err3)}`;
				}
			}
			try {
				await source.run(args([]), { raw: true });
				results.push({ disk: d.name, snapshot: name, project: source.project, crossProject: false, crossError });
			} catch (err2) {
				results.push({ disk: d.name, snapshot: null, project: null, crossProject: false, error: errText(err2), crossError });
			}
		}
	}
	return results;
}

/** Wait until every snapshot is READY (or FAILED, or the time runs out). */
export async function waitSnapshots({ runFor, snapshots, sleep, timeoutMs = 6 * 3600e3, pollMs = 30e3, log = () => {} }) {
	const pending = new Map(snapshots.filter((s) => s.snapshot).map((s) => [`${s.project}/${s.snapshot}`, s]));
	const deadline = Date.now() + timeoutMs;
	while (pending.size && Date.now() < deadline) {
		for (const [key, s] of [...pending]) {
			try {
				const d = await runFor(s.project)(['compute', 'snapshots', 'describe', s.snapshot]);
				if (d?.status === 'READY' || d?.status === 'FAILED') {
					s.status = d.status;
					pending.delete(key);
				}
			} catch (err) {
				s.lastError = errText(err);
			}
		}
		if (pending.size) {
			log(`snapshots: ${pending.size} still in progress`);
			await sleep(pollMs);
		}
	}
	for (const s of pending.values()) s.status = 'TIMEOUT';
	return snapshots;
}

/**
 * Make sure a project's Storage Transfer agent exists. Google creates it the
 * first time the Storage Transfer API is asked for it, and until then any IAM
 * grant to it fails with "does not exist". gcloud has no command for this
 * call, so it goes to the REST API with the project's own login.
 */
export async function ensureTransferAgent({ run, project, fetch = globalThis.fetch }) {
	const token = String(await run(['auth', 'print-access-token'], { raw: true })).trim();
	const res = await fetch(`https://storagetransfer.googleapis.com/v1/googleServiceAccounts/${encodeURIComponent(project)}`, {
		// A user login must name the project to bill, or the API refuses it.
		headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': project },
	});
	if (!res.ok) {
		const body = typeof res.text === 'function' ? await res.text() : '';
		let message = body;
		try {
			message = JSON.parse(body)?.error?.message || body;
		} catch {
			// not JSON: keep the raw body
		}
		throw new Error(`HTTP ${res.status}: ${String(message).replace(/\s+/g, ' ').trim()}`);
	}
	const { accountEmail } = await res.json();
	return accountEmail;
}

/** IAM can take a minute to see a service account that was just created. */
async function grantWhenVisible(run, url, member, roles, sleep, tries = 8, waitMs = 15e3) {
	for (let i = 1; ; i++) {
		try {
			return await grant(run, url, member, roles);
		} catch (err) {
			if (i >= tries || !/does not exist/i.test(errText(err))) throw err;
			await sleep(waitMs);
		}
	}
}

/**
 * Copy src (bucket or bucket/prefix/) into dst with Storage Transfer Service,
 * run by the destination project. The destination project's transfer agent
 * gets read on the source bucket (granted by the source project's identity)
 * and write on the destination bucket. The job never deletes anything.
 */
export async function startTransfer({ srcRun, dstRun, dstNumber, src, dst, jobName, sleep = async () => {} }) {
	const agent = `serviceAccount:project-${dstNumber}@storage-transfer-service.iam.gserviceaccount.com`;
	const bucketOf = (u) => u.replace(/^(gs:\/\/[^/]+).*$/, '$1');
	await grantWhenVisible(srcRun, bucketOf(src), agent, ['roles/storage.objectViewer', 'roles/storage.legacyBucketReader'], sleep);
	await grantWhenVisible(dstRun, bucketOf(dst), agent, ['roles/storage.objectAdmin', 'roles/storage.legacyBucketWriter'], sleep);
	await dstRun(['transfer', 'jobs', 'create', src, dst, `--name=${jobName}`, `--description=three.ws backup copy`], { raw: true });
	return jobName;
}

/** Reduce a job's operations to one status: any failure wins, then running, then success. */
export function transferStatus(ops) {
	const all = (ops || []).map((o) => o.metadata?.status || o.status).filter(Boolean);
	if (!all.length) return 'PENDING';
	if (all.some((s) => s === 'FAILED' || s === 'ABORTED')) return 'FAILED';
	if (all.some((s) => s !== 'SUCCESS')) return 'IN_PROGRESS';
	return 'SUCCESS';
}

/** Wait for each one-off transfer job to finish. Five read failures in a row end the wait for that job. */
export async function waitTransfers({ run, jobNames, sleep, timeoutMs = 12 * 3600e3, pollMs = 60e3, log = () => {} }) {
	const status = Object.fromEntries(jobNames.map((j) => [j, 'PENDING']));
	const failures = Object.fromEntries(jobNames.map((j) => [j, 0]));
	const deadline = Date.now() + timeoutMs;
	const open = () => jobNames.filter((j) => status[j] === 'PENDING' || status[j] === 'IN_PROGRESS');
	while (open().length && Date.now() < deadline) {
		for (const j of open()) {
			try {
				status[j] = transferStatus(await run(['transfer', 'operations', 'list', `--job-names=${j}`]));
				failures[j] = 0;
			} catch (err) {
				if (++failures[j] >= 5) status[j] = `ERROR ${errText(err)}`;
			}
		}
		if (open().length) {
			log(`transfers: ${open().length} still running`);
			await sleep(pollMs);
		}
	}
	for (const j of open()) status[j] = 'TIMEOUT';
	return status;
}

/** The bucket each project keeps its own backups in (shared with the sealed env backup). */
export const dataBucketName = (projectNumber) => `three-ws-env-backups-${projectNumber}`;

/** A transfer job name: transferJobs/ plus letters, digits and hyphens. */
export function transferJobName(stamp, i) {
	return `transferJobs/three-ws-backup-${String(stamp).toLowerCase().replace(/[^a-z0-9]/g, '')}-${i}`;
}

/**
 * Back up the data of exactly two projects into each other:
 *   1. inventory each project (to find disks, databases, Redis and buckets),
 *   2. lock each project's own backup bucket private,
 *   3. export Firestore and Redis into it,
 *   4. snapshot every disk into the other project,
 *   5. mirror every three.ws bucket, and the fresh exports, into private
 *      buckets in the other project with Storage Transfer Service,
 *   6. wait for snapshots and transfers (unless wait is false).
 * Returns a report; `complete` is true only when every piece landed in the
 * other project. Every failure is kept in `problems`, never swallowed.
 */
export async function runDataBackup({ targets, stamp, sleep, wait = true, timeouts = {}, mirrorClass = {}, include = [], runnerFor = null, fetch = globalThis.fetch, log = () => {} }) {
	if (targets.length !== 2) throw new Error('data backup copies two projects into each other: pass exactly two targets');
	const problems = [];
	const note = (what, err) => problems.push(`${what}: ${typeof err === 'string' ? err : errText(err)}`);
	const runFor = (project) => targets.find((t) => t.project === project).run;

	const sides = [];
	for (const t of targets) {
		let number = null;
		try {
			number = String((await t.run(['projects', 'describe', t.project]))?.projectNumber || '') || null;
		} catch (err) {
			note(`${t.project} project number`, err);
		}
		const inventory = await collectInventory({ project: t.project, run: t.run, log });
		for (const e of inventory.errors) note(`${t.project} inventory ${e.what}`, e.error);
		sides.push({ ...t, number, inventory, bucket: number ? dataBucketName(number) : null });
	}
	const [a, b] = sides;
	const other = (s) => (s === a ? b : a);

	for (const s of sides) {
		s.bucketReady = false;
		if (!s.bucket) continue;
		try {
			await ensurePrivateBucket({ run: s.run, url: `gs://${s.bucket}`, location: 'us-central1', storageClass: 'STANDARD', log });
			s.bucketReady = true;
		} catch (err) {
			note(`${s.project} backup bucket`, err);
		}
	}

	const exports = [];
	for (const s of sides) {
		if (!s.bucketReady) continue;
		const r = await exportProjectData({ project: s.project, projectNumber: s.number, run: s.run, inventory: s.inventory, bucket: s.bucket, stamp, log });
		for (const e of r.errors) note(`${s.project} ${e.what}`, e.error);
		exports.push(r);
	}

	const snapshots = [];
	for (const s of sides) {
		const disks = disksOf(s.inventory);
		if (!disks.length) continue;
		const bridge = runnerFor && s.account ? runnerFor(other(s).project, s.account) : null;
		const r = await snapshotDisks({ source: s, dest: other(s), bridge, disks, stamp, log });
		snapshots.push(...r);
	}

	// A project's transfer agent is created the first time something is copied
	// into that project, so a project that receives nothing needs no API on.
	const agentReady = async (side) => {
		if (side.agent === undefined) {
			try {
				side.agent = await ensureTransferAgent({ run: side.run, project: side.project, fetch });
				log(`[${side.project}] Storage Transfer agent ${side.agent}`);
			} catch (err) {
				side.agent = null;
				note(`${side.project} Storage Transfer agent`, err);
			}
		}
		return Boolean(side.agent);
	};

	const transfers = [];
	let n = 0;
	const transfer = async (src, dstSide, dst, what) => {
		if (!(await agentReady(dstSide))) return;
		const srcSide = other(dstSide);
		const jobName = transferJobName(stamp, n++);
		try {
			await startTransfer({ srcRun: srcSide.run, dstRun: dstSide.run, dstNumber: dstSide.number, src, dst, jobName, sleep });
			transfers.push({ what, src, dst, project: dstSide.project, jobName });
		} catch (err) {
			note(`transfer ${what}`, err);
		}
	};
	for (const s of sides) {
		const dstSide = other(s);
		if (!dstSide.number) continue;
		for (const bk of bucketsToMirror(s.inventory, { include })) {
			const mirror = mirrorBucketName(bk.name);
			try {
				await ensurePrivateBucket({ run: dstSide.run, url: `gs://${mirror}`, location: bk.location, storageClass: mirrorClass[dstSide.project] || 'ARCHIVE', log });
			} catch (err) {
				note(`${dstSide.project} mirror bucket ${mirror}`, err);
				continue;
			}
			await transfer(`gs://${bk.name}`, dstSide, `gs://${mirror}`, `${s.project}/${bk.name} -> ${dstSide.project}/${mirror}`);
		}
		const exp = exports.find((e) => e.project === s.project);
		if (exp?.done.length && dstSide.bucketReady) {
			await transfer(
				`gs://${s.bucket}/data/${stamp}/`,
				dstSide,
				`gs://${dstSide.bucket}/data/${stamp}/from-${s.project}/`,
				`${s.project} data exports -> ${dstSide.project}/${dstSide.bucket}`,
			);
		}
	}

	if (wait) {
		await waitSnapshots({ runFor, snapshots, sleep, log, ...(timeouts.snapshots ? { timeoutMs: timeouts.snapshots } : {}) });
		for (const s of sides) {
			const mine = transfers.filter((t) => t.project === s.project);
			if (!mine.length) continue;
			const status = await waitTransfers({ run: s.run, jobNames: mine.map((t) => t.jobName), sleep, log, ...(timeouts.transfers ? { timeoutMs: timeouts.transfers } : {}) });
			for (const t of mine) t.status = status[t.jobName];
		}
	}

	for (const s of snapshots) {
		if (!s.snapshot) note(`snapshot of ${s.disk}`, s.error);
		else if (!s.crossProject) {
			const receiver = sides.find((x) => x.project !== s.project).project;
			const hint = /free trial|enable billing/i.test(s.crossError || '')
				? `${receiver} is on the free trial, which refuses this disk; upgrade its billing account and run again`
				: `grant the other project's account compute access on this one and run again`;
			note(`snapshot of ${s.disk} is only in its own project ${s.project}`, `${s.crossError} (${hint})`);
		}
		else if (wait && s.status !== 'READY') note(`snapshot ${s.project}/${s.snapshot}`, s.status || 'unknown');
	}
	for (const t of transfers) if (wait && t.status !== 'SUCCESS') note(`transfer ${t.what}`, t.status || 'unknown');

	return {
		stamp,
		projects: sides.map((s) => ({ project: s.project, number: s.number, bucket: s.bucket, absent: s.inventory.absent })),
		exports,
		snapshots,
		transfers,
		problems,
		waited: wait,
		complete: wait && !problems.length,
	};
}

/** Plain-text report: resource names and states only. */
export function dataReport(r) {
	const lines = [`data backup ${r.stamp}`];
	for (const p of r.projects) lines.push(`${p.project}: backup bucket ${p.bucket || '(unknown)'}, ${p.absent.length} APIs off`);
	for (const e of r.exports) for (const d of e.done) lines.push(`export   ${e.project}: ${d}`);
	for (const s of r.snapshots) {
		lines.push(`snapshot ${s.disk} -> ${s.snapshot ? `${s.project}/${s.snapshot}` : 'NONE'}${s.crossProject ? '' : ' (not cross-project)'}${s.status ? ` ${s.status}` : ''}`);
	}
	for (const t of r.transfers) lines.push(`mirror   ${t.what} ${t.status || 'started'} (${t.jobName})`);
	lines.push('');
	for (const p of r.problems) lines.push(`problem  ${p}`);
	if (r.complete) lines.push('COMPLETE: every disk, database, Redis instance and three.ws bucket is copied privately into the other project.');
	else if (!r.waited) lines.push('STARTED, NOT CONFIRMED: copies run server side but this run did not wait for them.');
	else lines.push(`NOT COMPLETE: ${r.problems.length} problems above. Fix them and run again; nothing was deleted.`);
	return lines.join('\n');
}
