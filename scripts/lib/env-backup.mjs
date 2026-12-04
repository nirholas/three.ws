// Encrypted backup of every environment variable and secret three.ws
// runs on, across its Google Cloud projects.
//
// Why this exists: custodial wallets are stored in the database as ciphertext.
// What opens them lives only in env and Secret Manager: WALLET_ENCRYPTION_KEY
// (and its retired keys in WALLET_ENCRYPTION_KEY_PREVIOUS), JWT_SECRET (the key
// for the oldest records), the treasury and signer keys, and the KMS key names.
// Lose those and every user wallet is unreadable while the money stays on chain.
// Infrastructure changes touch exactly the places they live, so one sealed
// copy of every project's values is stored privately in EACH project
// (storePrivately): losing either project still leaves a full copy in the
// other, and neither copy can ever be made public.
//
// What a bundle holds, per project:
//   - every Cloud Run service and job in every region: each container's env,
//     literal values as they are and Secret Manager references as references
//   - every Secret Manager secret and EVERY enabled version of it, not only
//     latest, because retired keys still open older records
//   - the KMS key inventory (names, purpose, version states, destroy hold): key
//     material cannot be exported, so the names are what must not be lost
// plus the operator machine's .env and .env.local.
//
// The bundle is gzipped and sealed with AES-256-GCM under a key derived from a
// passphrase with scrypt. Only node:crypto is needed to open it, so the backup
// does not depend on Google Cloud, a KMS key or any installed tool to be read.
//
// Every gcloud call goes through an injected runner so tests drive the whole
// collection without a network or a session.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes, scryptSync, createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import './gcloud-path.mjs';

const execFileAsync = promisify(execFile);

export const FORMAT = 'three-ws-env-backup/1';
const MAGIC = Buffer.from('THREEWS-ENVBAK1\n');

// Names that open user funds or the platform's own wallets. A backup that is
// missing a REQUIRED one is reported as failed: restoring from it could leave
// custodial wallets unreadable. The rest are checked and listed when present.
export const FUND_CRITICAL = Object.freeze({
	required: ['WALLET_ENCRYPTION_KEY', 'JWT_SECRET', 'DATABASE_URL'],
	ifPresent: [
		'WALLET_ENCRYPTION_KEY_PREVIOUS',
		'WALLET_KMS_KEY',
		'WALLET_KMS_KEY_PREVIOUS',
		'WALLET_KMS_WRITES',
		'X402_WALLET_BACKUP_KMS_KEY',
		'WALLET_CAPABILITY_SECRET',
		'PERSONA_WALLET_SECRET',
		'AGENT_MARKET_ESCROW_SECRET',
		'AVATAR_WALLET_SECRET',
		'TREASURY_KEYPAIR',
		'PLATFORM_TREASURY_KEYPAIR',
		'ECONOMY_MASTER_SECRET_BASE58',
		'MARKETPLACE_PAYER_KEYPAIR',
		'CLUB_SOLANA_TREASURY_SECRET_KEY_B64',
		'COIN_TREASURY_SECRET_KEY_B64',
		'COSMETIC_SPLIT_TREASURY_SECRET_KEY_B64',
		'EVM_TREASURY_PRIVATE_KEY',
		'SPLITS_SIGNER_PRIVATE_KEY',
		'ATTEST_AGENT_SECRET_KEY',
		'VANITY_BOUNTY_PAYOUT_KEY',
		'VANITY_DROP_FUNDING_KEY',
		'X402_SEED_SOLANA_SECRET_BASE58',
	],
});

// KMS has no "list every location" call; these are the locations three.ws has
// ever created key rings in, plus the multi-regions a future ring could use.
export const KMS_LOCATIONS = ['us-central1', 'global', 'us', 'europe-west4', 'us-east4'];

/**
 * The real runner: gcloud with an explicit project and account, JSON or raw out.
 * Never interactive: gcloud otherwise stops to ask "enable this API? (y/N)" on a
 * disabled API and waits forever. With prompts off it answers no and fails,
 * which callers record as "API off". Every call also has a time limit (reads
 * 10 minutes; raw calls, which include exports, 3 hours).
 */
export function gcloudRunner({ project, account, timeoutMs = null }) {
	return async (args, { raw = false } = {}) => {
		const full = [...args, `--project=${project}`, '--quiet'];
		if (account) full.push(`--account=${account}`);
		if (!raw) full.push('--format=json');
		const { stdout } = await execFileAsync('gcloud', full, {
			encoding: raw ? 'buffer' : 'utf8',
			maxBuffer: 256 * 1024 * 1024,
			timeout: timeoutMs ?? (raw ? 3 * 3600e3 : 600e3),
			killSignal: 'SIGKILL',
			env: { ...process.env, CLOUDSDK_CORE_DISABLE_PROMPTS: '1' },
		});
		return raw ? stdout : JSON.parse(stdout || 'null');
	};
}

/** Run `fn` over `items` with at most `limit` in flight, keeping order. */
export async function mapLimit(items, limit, fn) {
	const out = new Array(items.length);
	let next = 0;
	async function worker() {
		while (next < items.length) {
			const i = next++;
			out[i] = await fn(items[i], i);
		}
	}
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
	return out;
}

function containersOf(spec) {
	// Secrets mounted as files rather than env vars still open things, so the
	// mount table is kept too (the secret's own versions are in `secrets`).
	const volumes = new Map(
		(spec?.volumes || []).filter((v) => v.secret).map((v) => [v.name, { secret: v.secret.secretName, items: v.secret.items || [] }]),
	);
	return (spec?.containers || []).map((c) => ({
		name: c.name || null,
		image: c.image || null,
		env: (c.env || []).map((e) =>
			e.valueFrom?.secretKeyRef
				? { name: e.name, secret: e.valueFrom.secretKeyRef.name, version: e.valueFrom.secretKeyRef.key || 'latest' }
				: { name: e.name, value: e.value ?? '' },
		),
		secretMounts: (c.volumeMounts || [])
			.filter((m) => volumes.has(m.name))
			.map((m) => ({ path: m.mountPath, ...volumes.get(m.name) })),
	}));
}

function regionOf(obj) {
	return obj?.metadata?.labels?.['cloud.googleapis.com/location'] || obj?.metadata?.namespace || null;
}

/** Collect one project. `run` is a gcloudRunner (or a test double with the same shape). */
export async function collectProject({ project, account, run, concurrency = 8, log = () => {} }) {
	const errors = [];
	const attempt = async (what, fn, fallback) => {
		try {
			return await fn();
		} catch (err) {
			errors.push({ what, error: String(err?.stderr || err?.message || err).trim().split('\n')[0] });
			return fallback;
		}
	};

	log(`[${project}] Cloud Run services`);
	const services = (await attempt('run services list', () => run(['run', 'services', 'list']), [])) || [];
	log(`[${project}] Cloud Run jobs`);
	const jobs = (await attempt('run jobs list', () => run(['run', 'jobs', 'list']), [])) || [];

	log(`[${project}] Secret Manager`);
	const secretList = (await attempt('secrets list', () => run(['secrets', 'list']), [])) || [];
	const secrets = await mapLimit(secretList, concurrency, async (s) => {
		const name = String(s.name || '').split('/').pop();
		const versions =
			(await attempt(`secrets versions list ${name}`, () =>
				run(['secrets', 'versions', 'list', name, '--filter=state=ENABLED']),
			[])) || [];
		const values = await mapLimit(versions, concurrency, async (v) => {
			const version = String(v.name || '').split('/').pop();
			const payload = await attempt(`secrets versions access ${name}/${version}`, () =>
				run(['secrets', 'versions', 'access', version, `--secret=${name}`], { raw: true }),
			null);
			return payload == null
				? null
				: { version, created: v.createTime || null, value_b64: Buffer.from(payload).toString('base64') };
		});
		return { name, labels: s.labels || {}, versions: values.filter(Boolean) };
	});

	log(`[${project}] KMS inventory`);
	const kms = [];
	for (const location of KMS_LOCATIONS) {
		const rings = (await attempt(`kms keyrings ${location}`, () => run(['kms', 'keyrings', 'list', `--location=${location}`]), [])) || [];
		for (const ring of rings) {
			const ringId = String(ring.name || '').split('/').pop();
			const keys =
				(await attempt(`kms keys ${ringId}`, () =>
					run(['kms', 'keys', 'list', `--keyring=${ringId}`, `--location=${location}`]),
				[])) || [];
			for (const key of keys) {
				const keyId = String(key.name || '').split('/').pop();
				const versions =
					(await attempt(`kms versions ${keyId}`, () =>
						run(['kms', 'keys', 'versions', 'list', `--key=${keyId}`, `--keyring=${ringId}`, `--location=${location}`]),
					[])) || [];
				kms.push({
					name: key.name,
					purpose: key.purpose || null,
					destroyScheduledDuration: key.destroyScheduledDuration || null,
					primary: key.primary?.name || null,
					versions: versions.map((v) => ({ name: v.name, state: v.state, algorithm: v.algorithm || null })),
				});
			}
		}
	}

	return {
		project,
		account: account || null,
		services: services.map((s) => ({
			name: s.metadata?.name,
			region: regionOf(s),
			containers: containersOf(s.spec?.template?.spec),
		})),
		jobs: jobs.map((j) => ({
			name: j.metadata?.name,
			region: regionOf(j),
			containers: containersOf(j.spec?.template?.spec?.template?.spec),
		})),
		secrets,
		kms,
		errors,
	};
}

/** Parse a dotenv file's text into ordered [name, value] pairs, keeping values verbatim. */
export function parseDotenv(text) {
	const out = [];
	for (const line of String(text || '').split('\n')) {
		const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
		if (m) out.push({ name: m[1], value: m[2] });
	}
	return out;
}

/**
 * Where each fund-critical name can be recovered from in a bundle: a literal on
 * a service or job, a Secret Manager secret of the same name, a reference whose
 * secret the bundle holds, or a local env file.
 */
export function fundCriticalReport(bundle) {
	const where = new Map();
	const add = (name, place) => {
		if (!where.has(name)) where.set(name, new Set());
		where.get(name).add(place);
	};
	for (const p of bundle.projects || []) {
		const held = new Set(p.secrets.filter((s) => s.versions.length).map((s) => s.name));
		for (const s of held) add(s, `${p.project} secret ${s}`);
		for (const kind of ['services', 'jobs']) {
			for (const unit of p[kind]) {
				for (const c of unit.containers) {
					for (const e of c.env) {
						const secretName = e.secret ? String(e.secret).split('/').pop() : null;
						if (e.secret && held.has(secretName)) add(e.name, `${p.project} ${unit.name} -> secret ${secretName}`);
						else if (!e.secret && e.value) add(e.name, `${p.project} ${unit.name} literal`);
					}
				}
			}
		}
	}
	for (const f of bundle.local || []) for (const e of f.entries) if (e.value) add(e.name, `local ${f.file}`);

	const row = (name) => ({ name, found: where.has(name), sources: [...(where.get(name) || [])].sort() });
	const required = FUND_CRITICAL.required.map(row);
	const ifPresent = FUND_CRITICAL.ifPresent.map(row);
	return { ok: required.every((r) => r.found), required, ifPresent };
}

/** Counts and names only, never values: safe to print and to keep beside the sealed file. */
export function summarize(bundle) {
	const lines = [`${FORMAT} created ${bundle.created}`];
	for (const p of bundle.projects || []) {
		const envCount = (units) => units.reduce((n, u) => n + u.containers.reduce((m, c) => m + c.env.length, 0), 0);
		const versions = p.secrets.reduce((n, s) => n + s.versions.length, 0);
		lines.push(
			`${p.project}: ${p.services.length} services (${envCount(p.services)} env entries), ` +
				`${p.jobs.length} jobs (${envCount(p.jobs)} env entries), ` +
				`${p.secrets.length} secrets (${versions} enabled versions), ${p.kms.length} KMS keys, ` +
				`${p.errors.length} read errors`,
		);
		for (const e of p.errors) lines.push(`  error: ${e.what}: ${e.error}`);
		for (const k of p.kms) lines.push(`  kms: ${k.name} (${k.versions.map((v) => v.state).join(',')}) hold ${k.destroyScheduledDuration}`);
	}
	for (const inv of bundle.inventory || []) {
		const count = (v) => (Array.isArray(v) ? v.length : v && typeof v === 'object' ? Object.values(v).reduce((n, x) => n + (Array.isArray(x) ? x.length : 1), 0) : v ? 1 : 0);
		const kinds = Object.entries(inv.items || {}).filter(([, v]) => count(v));
		lines.push(
			`${inv.project} inventory: ${kinds.length} resource kinds, ${kinds.reduce((n, [, v]) => n + count(v), 0)} entries, ` +
				`${(inv.absent || []).length} APIs off, ${inv.errors.length} read errors`,
		);
		for (const e of inv.errors) lines.push(`  error: ${e.what}: ${e.error}`);
	}
	for (const f of bundle.local || []) lines.push(`local ${f.file}: ${f.entries.length} entries`);
	const report = fundCriticalReport(bundle);
	lines.push(`fund-critical: ${report.ok ? 'every required name is recoverable' : 'MISSING REQUIRED NAMES'}`);
	for (const r of [...report.required, ...report.ifPresent]) {
		lines.push(`  ${r.found ? 'ok     ' : report.required.includes(r) ? 'MISSING' : 'absent '} ${r.name}${r.found ? `  (${r.sources.length} sources)` : ''}`);
	}
	return lines.join('\n');
}

// scrypt N=2^17, r=8 is about 128 MiB and a fraction of a second: cheap once
// for the owner, expensive for anyone guessing the passphrase offline.
const DEFAULT_KDF = Object.freeze({ N: 131072, r: 8, p: 1 });
export const MIN_PASSPHRASE = 16;

export function seal(bundle, passphrase, { kdf = DEFAULT_KDF } = {}) {
	if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE) {
		throw new Error(`passphrase must be at least ${MIN_PASSPHRASE} characters`);
	}
	const salt = randomBytes(16);
	const iv = randomBytes(12);
	const key = scryptSync(passphrase, salt, 32, { ...kdf, maxmem: 512 * 1024 * 1024 });
	const header = { format: FORMAT, kdf: { name: 'scrypt', ...kdf, salt: salt.toString('base64') }, cipher: 'aes-256-gcm', iv: iv.toString('base64') };
	const headerBuf = Buffer.from(`${JSON.stringify(header)}\n`);
	const cipher = createCipheriv('aes-256-gcm', key, iv);
	// The header is authenticated too, so a tampered KDF or IV fails to open.
	cipher.setAAD(headerBuf);
	const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(bundle)))), cipher.final()]);
	return Buffer.concat([MAGIC, headerBuf, body, cipher.getAuthTag()]);
}

export function open(sealed, passphrase) {
	const buf = Buffer.from(sealed);
	if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('not a three.ws env backup');
	const nl = buf.indexOf(0x0a, MAGIC.length);
	const headerBuf = buf.subarray(MAGIC.length, nl + 1);
	const header = JSON.parse(headerBuf.toString('utf8'));
	if (header.format !== FORMAT) throw new Error(`unsupported backup format ${header.format}`);
	const { salt, name, ...kdf } = header.kdf;
	const key = scryptSync(passphrase, Buffer.from(salt, 'base64'), 32, { ...kdf, maxmem: 512 * 1024 * 1024 });
	const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(header.iv, 'base64'));
	decipher.setAAD(headerBuf);
	decipher.setAuthTag(buf.subarray(buf.length - 16));
	let plain;
	try {
		plain = Buffer.concat([decipher.update(buf.subarray(nl + 1, buf.length - 16)), decipher.final()]);
	} catch {
		throw new Error('wrong passphrase, or the file is damaged');
	}
	return JSON.parse(gunzipSync(plain).toString('utf8'));
}

const PUBLIC_MEMBERS = new Set(['allUsers', 'allAuthenticatedUsers']);

/** The private bucket a project keeps its sealed backups in. */
export function backupBucketName(projectNumber) {
	return `three-ws-env-backups-${projectNumber}`;
}

function bucketFlags(desc) {
	return {
		pap: desc?.public_access_prevention ?? desc?.iamConfiguration?.publicAccessPrevention ?? null,
		ubla: desc?.uniform_bucket_level_access ?? desc?.iamConfiguration?.uniformBucketLevelAccess?.enabled ?? false,
		versioning: desc?.versioning_enabled ?? desc?.versioning?.enabled ?? false,
	};
}

/**
 * Store sealed backup files inside one project, in a bucket that can never be
 * public: public access prevention enforced, uniform bucket-level access, no
 * allUsers / allAuthenticatedUsers binding, object versioning on so an
 * overwrite never loses a copy. The bucket is created when missing and
 * tightened when it exists but is looser. Upload is refused if the bucket
 * still is not private, and each object's MD5 is read back and compared with
 * the local file, so "stored" means the exact bytes are there.
 */
export async function storePrivately({ run, project, files, bucket, location = 'us-central1', log = () => {} }) {
	if (!bucket) {
		const info = await run(['projects', 'describe', project]);
		if (!info?.projectNumber) throw new Error(`could not read the project number of ${project}`);
		bucket = backupBucketName(info.projectNumber);
	}
	const url = `gs://${bucket}`;
	const describe = () => run(['storage', 'buckets', 'describe', url]);

	let desc;
	try {
		desc = await describe();
	} catch (err) {
		if (!/not ?found|404|does not exist/i.test(String(err?.stderr || err?.message || err))) throw err;
		log(`[${project}] creating private bucket ${url}`);
		await run(['storage', 'buckets', 'create', url, `--location=${location}`, '--uniform-bucket-level-access', '--public-access-prevention'], { raw: true });
		desc = await describe();
	}

	let flags = bucketFlags(desc);
	if (flags.pap !== 'enforced' || !flags.ubla || !flags.versioning) {
		log(`[${project}] tightening ${url}: public access prevention, uniform access, versioning`);
		await run(['storage', 'buckets', 'update', url, '--public-access-prevention', '--uniform-bucket-level-access', '--versioning'], { raw: true });
		flags = bucketFlags(await describe());
	}
	if (flags.pap !== 'enforced' || !flags.ubla) {
		throw new Error(`${url} is not locked private (public access prevention ${flags.pap}); nothing uploaded`);
	}
	const policy = await run(['storage', 'buckets', 'get-iam-policy', url]);
	const exposed = [];
	for (const b of policy?.bindings || []) for (const m of b.members || []) if (PUBLIC_MEMBERS.has(m)) exposed.push(`${m} as ${b.role}`);
	if (exposed.length) throw new Error(`${url} grants ${exposed.join(', ')}; nothing uploaded`);

	const objects = [];
	for (const f of files) {
		const dest = `${url}/${f.name}`;
		await run(['storage', 'cp', f.path, dest], { raw: true });
		const meta = await run(['storage', 'objects', 'describe', dest]);
		const remote = meta?.md5_hash ?? meta?.md5Hash ?? null;
		if (remote !== f.md5) throw new Error(`${dest} does not match the local file after upload (md5 ${remote} vs ${f.md5})`);
		objects.push(dest);
	}
	return { project, bucket, objects };
}

function latestValueHash(secret) {
	const latest = [...(secret.versions || [])].sort((a, b) => Number(b.version) - Number(a.version))[0];
	return latest ? createHash('sha256').update(latest.value_b64).digest('hex') : null;
}

/**
 * Names only, never values: for each project, which of its secrets and env
 * var names the other projects in the bundle do not hold, and which secrets
 * hold a different latest value. Shows what lives in one project only, so the
 * owner can decide what still has to be copied across.
 */
export function crossProjectParity(bundle) {
	const projects = bundle.projects || [];
	const view = projects.map((p) => {
		const secrets = new Map(p.secrets.filter((s) => s.versions.length).map((s) => [s.name, latestValueHash(s)]));
		const envNames = new Set();
		for (const kind of ['services', 'jobs']) for (const u of p[kind]) for (const c of u.containers) for (const e of c.env) envNames.add(e.name);
		return { project: p.project, secrets, envNames };
	});
	return view.map((a) => {
		const others = view.filter((b) => b !== a);
		const onlyHere = { secrets: [], env: [] };
		const differs = [];
		for (const [name, hash] of a.secrets) {
			const elsewhere = others.filter((b) => b.secrets.has(name));
			if (!elsewhere.length) onlyHere.secrets.push(name);
			else if (elsewhere.some((b) => b.secrets.get(name) !== hash)) differs.push(name);
		}
		for (const name of a.envNames) {
			if (!others.some((b) => b.envNames.has(name) || b.secrets.has(name))) onlyHere.env.push(name);
		}
		return { project: a.project, onlyHere: { secrets: onlyHere.secrets.sort(), env: onlyHere.env.sort() }, differs: differs.sort() };
	});
}
