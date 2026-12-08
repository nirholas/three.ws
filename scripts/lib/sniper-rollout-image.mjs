// Which image `scripts/deploy-sniper.mjs` rolls onto an existing agent-sniper
// service. The rollout uses `gcloud run services update --image` so the running
// env survives, and the image it passes must be the one Cloud Build just pushed.
// Re-rolling the service's own current image (the pre-2026-11-19 behavior)
// ships a stale digest after every successful build: the fixed worker built
// green and the broken 2026-11-10 image went out again.

const DIGEST_RE = /sha256:[0-9a-f]{64}/;

// gcloud prints either a bare digest or a full `<repo>@sha256:...` reference.
export function parseImageDigest(stdout) {
	const m = String(stdout || '').match(DIGEST_RE);
	return m ? m[0] : null;
}

// Pin the freshly pushed digest rather than the moving :latest tag, so the log
// and the revision both name the exact bytes that shipped.
export function resolveRolloutImage({ imageRepo, latestDigest }) {
	const digest = parseImageDigest(latestDigest);
	if (!digest || digest !== latestDigest) {
		throw new Error(`cannot roll agent-sniper: no valid sha256 digest for ${imageRepo}:latest (got "${latestDigest}")`);
	}
	return `${imageRepo}@${digest}`;
}

// The worker holds a websocket feed and an in-process per-agent spend lock, so
// it runs exactly one always-on instance (deploy/sniper/README.md). The
// 2026-11-25 `services update --image` produced revision agent-sniper-00041
// with maxScale=1 and no minScale, and the worker scaled to zero minutes after
// boot. Every rollout therefore states the scaling it needs instead of
// trusting the previous revision's annotations to survive.
const CUSTODY_KEYS = ['WALLET_KMS_KEY', 'WALLET_KMS_KEY_PREVIOUS', 'WALLET_KMS_WRITES'];

export function rolloutUpdateArgs({ service, region, image, envUpdates = {} }) {
	const args = [
		'run', 'services', 'update', service,
		`--region=${region}`,
		`--image=${image}`,
		'--min-instances=1',
		'--max-instances=1',
		'--no-cpu-throttling',
	];
	const pairs = Object.entries(envUpdates).map(([k, v]) => `${k}=${v}`);
	if (pairs.length) args.push(`--update-env-vars=${pairs.join(',')}`);
	return args;
}

// secret-box refuses to open a kms1 envelope on a process without
// WALLET_KMS_KEY, so the sniper must run with the same custody settings as the
// API that seals agent keys (docs/ops/wallet-kms.md). Returns only the values
// the sniper is missing or holds differently.
export function custodyEnvToCarry({ api = {}, sniper = {} }) {
	if (!api.WALLET_KMS_KEY) return {};
	const out = {};
	for (const k of CUSTODY_KEYS) {
		if (api[k] && api[k] !== sniper[k]) out[k] = api[k];
	}
	return out;
}

// Read off a rolled revision's annotations: anything but exactly one
// always-on instance is a broken deploy.
export function scalingProblems(annotations = {}) {
	const problems = [];
	const min = annotations['autoscaling.knative.dev/minScale'];
	const max = annotations['autoscaling.knative.dev/maxScale'];
	if (!min) problems.push('minScale is unset (the worker scales to zero and stops trading and heartbeating)');
	else if (min !== '1') problems.push(`minScale is ${min}, not 1`);
	if (max !== '1') problems.push(`maxScale is ${max ?? 'unset'}, not 1 (two instances would each pass the daily budget check)`);
	return problems;
}
