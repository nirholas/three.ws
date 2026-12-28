// Which scheduled jobs are allowed to run. By default production runs only the
// crons that keep the essentials working (the site, avatars, the API, x402
// payments and Forge); every other cron is switched off until it is turned back
// on with the env below.
//
// The switch is enforced in two places so neither cron transport can bypass it:
//   1. server/index.mjs mounts cronProfileGate() right after the cron auth gate,
//      so a direct hit on /api/cron/<name> (the old project's one-job-per-cron
//      Cloud Scheduler setup, or an operator's curl) answers 200 skipped before
//      the handler is even imported.
//   2. api/cron/scheduler-tick.js drops disabled crons from the due list, so the
//      one-minute tick never spends a loopback request on them at all.
//
// Env (read per call, so `gcloud run services update --update-env-vars` takes
// effect on the next request of the new revision):
//   CRON_PROFILE=essentials  the default: only ESSENTIAL_CRONS (plus CRON_EXTRA) run
//   CRON_PROFILE=all         every cron in vercel.json runs, as before 2026-12-03
//   CRON_EXTRA=a,b           cron ids switched back on in essentials mode
//
// A cron id is the path segment under /api/cron/ ("forge-finalize"); a cron that
// lives elsewhere (/api/llm/health) is identified by its whole path.

export const ESSENTIAL_CRONS = Object.freeze(
	new Set([
		// Forge: finish jobs whose worker callback never arrived, refund paid
		// jobs that failed, and keep generated-file storage under its cap.
		'forge-finalize',
		'forge-paid-make-whole',
		'forge-storage-purge',
		// Teams and Copilot "Create a 3D model": settle a card whose run died, so
		// it ends with the model or a message instead of "generating" forever in
		// a shared channel. One cache read when no Teams job is active.
		'teams-forge-sweep',
		// x402 and payments: settle, reconcile and verify money rows against the
		// chain, expire and confirm purchases, and pay out withdrawals users
		// already requested. These hold real obligations to real users.
		'x402-settlement-reconcile',
		'settlement-verify',
		'x402-prepaid-settle',
		'x402-prepaid-reconcile',
		'x402-audit-drain',
		'payment-session-sweep',
		'confirm-pending-purchases',
		'expire-pending-purchases',
		'process-withdrawals',
		// Money held in escrow or already owed to someone. These cost a
		// database query and the occasional transaction, and switching them off
		// strands user funds: refunds of rejected or expired marketplace bids,
		// labor and human-task escrow, expired IRL drops, open hire checkouts,
		// creator shares and royalties, and subscription billing.
		'marketplace-escrow-sweep',
		'labor-escrow-sweep',
		'human-tasks-sweep',
		// Agent Tab: capture what visitors used and void the rest before the
		// escrow authorization expires. Free (no query) while Agent Tab is off.
		'agent-tab-sweep',
		'irl-drops-refund',
		'hire-blink-sweep',
		'creator-payout-distribute',
		'cosmetic-splits-sweep',
		'club-payouts',
		'settle-royalties',
		'process-subscriptions',
		// Avatars: finalize or reap a reconstruct job whose worker never called
		// back, so an avatar cannot sit in "rigging" forever.
		'reconstruct-sweep',
		// API: deliver the webhooks developers registered.
		'webhook-deliveries',
		// Account deletion (a legal obligation), security token and session
		// garbage collection, database size, usage metering, upload and content
		// safety, and the uptime monitor.
		'purge-deleted-accounts',
		'cleanup-csrf-tokens',
		'siwx-gc',
		'db-retention',
		'audit-log-cleanup',
		'flush-usage-events',
		'anon-upload-sweep',
		// Privacy: photos the teams studio was given and no finished job collected.
		'studio-teams-photo-sweep',
		'content-safety-sweep',
		'uptime-check',
		// The Grok-facing MCP connectors: a handshake that breaks is invisible to
		// every reachability check, and /status and /grok publish this probe's
		// history. It reads our own endpoints, writes one row each, spends nothing.
		'mcp-probe',
	]),
);

// The clock that fires everything else. Holding it off would hold off the
// essentials too, so no profile ever disables it.
const ALWAYS_ON = new Set(['scheduler-tick']);

/** "/api/cron/forge-finalize?x=1" → "forge-finalize"; "/api/llm/health" stays whole. */
// Segments are read the way the API dispatcher reads them (empty segments
// dropped, each percent-decoded), so `/api//cron/x` and `/api/%63ron/x` resolve
// to the same id as `/api/cron/x` instead of slipping past as unknown paths.
export function cronIdFromPath(path) {
	const bare = String(path || '').split('?')[0];
	let segments;
	try {
		segments = bare.split('/').filter(Boolean).map(decodeURIComponent);
	} catch {
		return bare;
	}
	if (segments.length > 2 && segments[0] === 'api' && segments[1] === 'cron') return segments.slice(2).join('/');
	return bare;
}

function list(value) {
	return String(value || '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean)
		.map(cronIdFromPath);
}

/** The active profile. Anything other than "all" is essentials: off is the safe default. */
export function readCronProfile(env = process.env) {
	const mode = String(env.CRON_PROFILE || '').trim().toLowerCase() === 'all' ? 'all' : 'essentials';
	return { mode, extra: new Set(list(env.CRON_EXTRA)) };
}

/** Is the cron at this path (or with this id) allowed to run right now? */
export function isCronEnabled(pathOrId, env = process.env) {
	const id = cronIdFromPath(pathOrId);
	if (ALWAYS_ON.has(id)) return true;
	const profile = readCronProfile(env);
	if (profile.mode === 'all') return true;
	return ESSENTIAL_CRONS.has(id) || profile.extra.has(id);
}

/** Split declared crons into the ones that may run and the ones the profile holds off. */
export function partitionCrons(crons, env = process.env) {
	const enabled = [];
	const disabled = [];
	for (const cron of crons || []) (isCronEnabled(cron?.path, env) ? enabled : disabled).push(cron);
	return { enabled, disabled };
}

/**
 * Express middleware, mounted after cronEdgeAuth so an unauthenticated caller
 * still gets the 401 and learns nothing about which crons are switched off.
 * `isCronPath` is passed in (server/cron-edge-auth.mjs owns the path rules) so
 * both gates agree on what counts as a cron request.
 */
export function cronProfileGate({ isCronPath, env = process.env } = {}) {
	return (req, res, next) => {
		let pathname;
		try {
			pathname = new URL(req.url, 'http://internal').pathname;
		} catch {
			next();
			return;
		}
		if (!isCronPath(pathname) || isCronEnabled(pathname, env)) {
			next();
			return;
		}
		res
			.status(200)
			.set('cache-control', 'no-store')
			.json({ ok: true, skipped: 'cron_profile', cron: cronIdFromPath(pathname), profile: readCronProfile(env).mode });
	};
}
