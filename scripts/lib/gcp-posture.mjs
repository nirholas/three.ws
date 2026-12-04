// Read-only security posture check across Google Cloud projects, built for the
// window where production moves from one project to another and both are live
// against the same database. It never changes anything: every call is a list,
// describe or get-iam-policy.
//
// What it flags (names only, never a value):
//   critical  scheduled crons enabled in more than one project at once (the
//             money sweeps would run twice against one database)
//   critical  allUsers / allAuthenticatedUsers on a secret or a KMS key
//   critical  a publicly readable bucket whose name says it holds backups or
//             secrets
//   critical  an enabled scheduler job in a project marked retired
//   warn      a public Cloud Run service that carries no credential-like env
//             var (KEY / TOKEN / SECRET / PASSWORD), so nothing gates a caller
//   warn      a service still open to the internet in a retired project
//   warn      user-managed service account keys (long-lived credentials)
//   info      other public buckets, and principals from outside the project
//             on secrets and KMS keys, listed for review
//
// Every gcloud call goes through an injected runner (the same shape as
// gcloudRunner in ./env-backup.mjs) so tests drive it without a session.

import { mapLimit } from './env-backup.mjs';

const PUBLIC = new Set(['allUsers', 'allAuthenticatedUsers']);
const CREDENTIAL_ENV = /(KEY|TOKEN|SECRET|PASSWORD|BEARER)/i;
const SENSITIVE_BUCKET = /(backup|secret|env|vault|key)/i;
const CRON_TARGET = /\/api\/cron\//;

function publicMembers(policy) {
	const out = [];
	for (const b of policy?.bindings || []) for (const m of b.members || []) if (PUBLIC.has(m)) out.push(`${m} as ${b.role}`);
	return out;
}

function outsideMembers(policy, project) {
	const out = new Set();
	for (const b of policy?.bindings || []) {
		for (const m of b.members || []) {
			if (PUBLIC.has(m)) continue;
			const email = m.split(':')[1] || '';
			const inProject = email.endsWith(`@${project}.iam.gserviceaccount.com`);
			// Google-managed service agents act for the project itself.
			const serviceAgent = /@gcp-sa-[a-z-]+\.iam\.gserviceaccount\.com$|@cloudservices\.gserviceaccount\.com$/.test(email);
			if (m.startsWith('serviceAccount:') && !inProject && !serviceAgent) out.add(m);
		}
	}
	return [...out];
}

/** Collect one project's posture. Read errors are kept, never swallowed. */
export async function collectPosture({ project, run, concurrency = 8 }) {
	const errors = [];
	const attempt = async (what, fn, fallback) => {
		try {
			return await fn();
		} catch (err) {
			errors.push({ what, error: String(err?.stderr || err?.message || err).trim().split('\n')[0] });
			return fallback;
		}
	};

	const rawServices = (await attempt('run services list', () => run(['run', 'services', 'list']), [])) || [];
	const services = await mapLimit(rawServices, concurrency, async (s) => {
		const name = s.metadata?.name;
		const region = s.metadata?.labels?.['cloud.googleapis.com/location'] || null;
		const policy = await attempt(`run services get-iam-policy ${name}`, () =>
			run(['run', 'services', 'get-iam-policy', name, `--region=${region}`]),
		null);
		const envNames = (s.spec?.template?.spec?.containers || []).flatMap((c) => (c.env || []).map((e) => e.name));
		return {
			name,
			region,
			ingress: s.metadata?.annotations?.['run.googleapis.com/ingress'] || 'all',
			public: publicMembers(policy).some((m) => m.includes('roles/run.invoker')),
			hasCredentialEnv: envNames.some((n) => CREDENTIAL_ENV.test(n)),
		};
	});

	const locations = [...new Set(['us-central1', ...services.map((s) => s.region).filter(Boolean)])].sort();
	const scheduler = [];
	for (const location of locations) {
		const jobs = (await attempt(`scheduler jobs list ${location}`, () => run(['scheduler', 'jobs', 'list', `--location=${location}`]), [])) || [];
		for (const j of jobs) {
			scheduler.push({ name: String(j.name || '').split('/').pop(), location, state: j.state, uri: j.httpTarget?.uri || null });
		}
	}

	const rawBuckets = (await attempt('storage buckets list', () => run(['storage', 'buckets', 'list']), [])) || [];
	const buckets = await mapLimit(rawBuckets, concurrency, async (b) => {
		const name = b.name || String(b.storage_url || '').replace(/^gs:\/\//, '').replace(/\/$/, '');
		const policy = await attempt(`storage buckets get-iam-policy ${name}`, () =>
			run(['storage', 'buckets', 'get-iam-policy', `gs://${name}`]),
		null);
		return { name, publicAccessPrevention: b.public_access_prevention || null, public: publicMembers(policy) };
	});

	const rawSecrets = (await attempt('secrets list', () => run(['secrets', 'list']), [])) || [];
	const secrets = await mapLimit(rawSecrets, concurrency, async (s) => {
		const name = String(s.name || '').split('/').pop();
		const policy = await attempt(`secrets get-iam-policy ${name}`, () => run(['secrets', 'get-iam-policy', name]), null);
		return { name, public: publicMembers(policy), outside: outsideMembers(policy, project) };
	});

	const kms = [];
	for (const location of ['us-central1', 'global', 'us']) {
		const rings = (await attempt(`kms keyrings ${location}`, () => run(['kms', 'keyrings', 'list', `--location=${location}`]), [])) || [];
		for (const ring of rings) {
			const ringId = String(ring.name || '').split('/').pop();
			const keys = (await attempt(`kms keys ${ringId}`, () => run(['kms', 'keys', 'list', `--keyring=${ringId}`, `--location=${location}`]), [])) || [];
			for (const key of keys) {
				const keyId = String(key.name || '').split('/').pop();
				const policy = await attempt(`kms get-iam-policy ${keyId}`, () =>
					run(['kms', 'keys', 'get-iam-policy', keyId, `--keyring=${ringId}`, `--location=${location}`]),
				null);
				kms.push({ name: `${ringId}/${keyId}`, public: publicMembers(policy), outside: outsideMembers(policy, project) });
			}
		}
	}

	const accounts = (await attempt('iam service-accounts list', () => run(['iam', 'service-accounts', 'list']), [])) || [];
	const saKeys = [];
	for (const a of accounts) {
		const keys = (await attempt(`keys list ${a.email}`, () =>
			run(['iam', 'service-accounts', 'keys', 'list', `--iam-account=${a.email}`, '--managed-by=user']),
		[])) || [];
		for (const k of keys) saKeys.push({ account: a.email, id: String(k.name || '').split('/').pop(), since: k.validAfterTime || null });
	}

	return { project, services, scheduler, buckets, secrets, kms, saKeys, errors };
}

/** Turn collected posture into findings. `retired` names projects that should be serving nothing. */
export function assess(postures, { retired = [] } = {}) {
	const findings = [];
	const add = (severity, project, what) => findings.push({ severity, project, what });
	const retiredSet = new Set(retired);

	const cronProjects = postures.filter((p) => p.scheduler.some((j) => j.state === 'ENABLED' && j.uri && CRON_TARGET.test(j.uri)));
	if (cronProjects.length > 1) {
		add('critical', cronProjects.map((p) => p.project).join(' + '), 'scheduled crons are enabled in more than one project: pause one side before the other fires');
	}

	for (const p of postures) {
		const isRetired = retiredSet.has(p.project);
		for (const s of p.secrets) {
			if (s.public.length) add('critical', p.project, `secret ${s.name} is public (${s.public.join(', ')})`);
			for (const m of s.outside) add('info', p.project, `secret ${s.name} grants ${m}`);
		}
		for (const k of p.kms) {
			if (k.public.length) add('critical', p.project, `KMS key ${k.name} is public (${k.public.join(', ')})`);
			for (const m of k.outside) add('info', p.project, `KMS key ${k.name} grants ${m}`);
		}
		for (const b of p.buckets) {
			if (!b.public.length) continue;
			add(SENSITIVE_BUCKET.test(b.name) ? 'critical' : 'info', p.project, `bucket ${b.name} is public (${b.public.join(', ')})`);
		}
		for (const s of p.services) {
			if (s.public && !s.hasCredentialEnv) add('warn', p.project, `service ${s.name} (${s.region}) is public and carries no credential-like env var`);
			if (isRetired && s.ingress === 'all') add('warn', p.project, `service ${s.name} (${s.region}) is still open to the internet in a retired project`);
		}
		if (isRetired) {
			for (const j of p.scheduler) if (j.state === 'ENABLED') add('critical', p.project, `scheduler job ${j.name} is enabled in a retired project`);
		}
		for (const k of p.saKeys) add('warn', p.project, `user-managed key ${k.id} on ${k.account} (since ${k.since})`);
		for (const e of p.errors) add('warn', p.project, `could not read: ${e.what}: ${e.error}`);
	}

	const order = { critical: 0, warn: 1, info: 2 };
	findings.sort((a, b) => order[a.severity] - order[b.severity] || a.project.localeCompare(b.project));
	return { ok: !findings.some((f) => f.severity === 'critical'), findings };
}

export function report(postures, assessment) {
	const lines = [];
	for (const p of postures) {
		const enabled = p.scheduler.filter((j) => j.state === 'ENABLED').length;
		lines.push(
			`${p.project}: ${p.services.length} services (${p.services.filter((s) => s.public).length} public), ` +
				`${enabled}/${p.scheduler.length} scheduler jobs enabled, ${p.buckets.length} buckets, ` +
				`${p.secrets.length} secrets, ${p.kms.length} KMS keys, ${p.saKeys.length} user-managed SA keys`,
		);
		const api = p.services.filter((s) => s.name === 'three-ws-api');
		for (const s of api) lines.push(`  three-ws-api (${s.region}) ingress=${s.ingress}`);
	}
	lines.push('');
	for (const f of assessment.findings) lines.push(`${f.severity.padEnd(8)} ${f.project}: ${f.what}`);
	lines.push('', assessment.ok ? 'no critical findings' : 'CRITICAL FINDINGS: fix before continuing the move');
	return lines.join('\n');
}
