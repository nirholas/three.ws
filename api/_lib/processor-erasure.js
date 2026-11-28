// @ts-check
// Erasure at third-party processors, the GDPR Article 17(2) half of an account
// purge. api/_lib/account-purge.js queues one processor_erasure_requests row per
// processor inside the purge transaction; this module sends the deletions and
// removes each row once the processor accepts it. Run daily by
// api/cron/purge-deleted-accounts.js, right after the purge.
//
// PostHog is the one processor that holds data keyed by the account: the browser
// identifies a signed-in visitor by account id (src/analytics.js identifyUser),
// so events, person properties and session recordings for anyone who accepted
// analytics cookies sit under that id. Its bulk delete removes the person, every
// distinct id merged into it (the anonymous pre-sign-in id included), its events
// and its recordings.
//
// Needs a PostHog personal API key with the person:write scope
// (POSTHOG_PERSONAL_API_KEY, "phx_..."), the numeric project id
// (POSTHOG_PROJECT_ID) and optionally POSTHOG_API_HOST (default
// https://us.posthog.com, the private API host for US cloud; the public
// us.i.posthog.com capture host does not serve it). Until both are set every
// request stays queued, nothing is lost, and the cron reports the backlog.

import { sql } from './db.js';

export const POSTHOG = 'posthog';
const BATCH = 100;
const TIMEOUT_MS = 20_000;

class ErasureError extends Error {
	/** @param {string} code */
	constructor(code) {
		super(code);
		this.code = code;
	}
}

/** @param {NodeJS.ProcessEnv} [env] */
export function posthogConfig(env = process.env) {
	const key = String(env.POSTHOG_PERSONAL_API_KEY || '').trim();
	const project = String(env.POSTHOG_PROJECT_ID || '').trim();
	if (!key || !project) return null;
	const host = String(env.POSTHOG_API_HOST || 'https://us.posthog.com').trim().replace(/\/+$/, '');
	return { key, project, host };
}

/**
 * Ask PostHog to delete the people behind these distinct ids, with their events
 * and recordings. Resolves on acceptance (PostHog deletes in the background);
 * throws an ErasureError with a code on anything else. A distinct id PostHog has
 * never seen (the owner never accepted analytics) is a success: nothing is held.
 * @param {string[]} distinctIds
 * @param {{ key: string, project: string, host: string }} cfg
 * @param {typeof fetch} [fetchImpl]
 */
export async function posthogBulkDelete(distinctIds, cfg, fetchImpl = fetch) {
	let res;
	try {
		res = await fetchImpl(`${cfg.host}/api/projects/${encodeURIComponent(cfg.project)}/persons/bulk_delete/`, {
			method: 'POST',
			headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
			body: JSON.stringify({ distinct_ids: distinctIds, delete_events: true, delete_recordings: true }),
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});
	} catch (err) {
		throw new ErasureError(err?.name === 'TimeoutError' ? 'posthog_timeout' : 'posthog_unreachable');
	}
	if (!res.ok) throw new ErasureError(`posthog_http_${res.status}`);
	const body = await res.json().catch(() => ({}));
	const errors = body?.deletion_errors;
	if ((Array.isArray(errors) && errors.length) || (typeof errors === 'number' && errors > 0)) {
		throw new ErasureError('posthog_deletion_errors');
	}
	return {
		found: Number(body?.persons_found ?? 0),
		queued: Number(body?.persons_queued_for_deletion ?? body?.persons_deleted ?? 0),
	};
}

/**
 * Send every queued PostHog erasure, oldest and least-attempted first. A request
 * the processor accepts is deleted; one it refuses keeps its row with the error
 * code and is retried next run. The result carries counts and codes only.
 * @param {{ env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, limit?: number }} [opts]
 */
export async function processErasureQueue({ env = process.env, fetchImpl = fetch, limit = 500 } = {}) {
	const cfg = posthogConfig(env);
	const [{ n: queued }] = await sql`select count(*)::int as n from processor_erasure_requests where processor = ${POSTHOG}`;
	const result = { processor: POSTHOG, configured: Boolean(cfg), erased: 0, failed: 0, pending: queued, error: null };
	if (!cfg || !queued) return result;

	const rows = await sql`
		select id, subject from processor_erasure_requests
		where processor = ${POSTHOG}
		order by attempts asc, requested_at asc
		limit ${Math.max(1, Math.min(5000, Math.floor(limit)))}
	`;
	for (let i = 0; i < rows.length; i += BATCH) {
		const batch = rows.slice(i, i + BATCH);
		const ids = batch.map((r) => r.id);
		try {
			await posthogBulkDelete(batch.map((r) => r.subject), cfg, fetchImpl);
			await sql`delete from processor_erasure_requests where id = any(${ids}::bigint[])`;
			result.erased += batch.length;
		} catch (err) {
			const code = String(err?.code || 'erasure_failed').slice(0, 200);
			result.failed += batch.length;
			result.error = code;
			await sql`
				update processor_erasure_requests
				set attempts = attempts + 1, last_error = ${code}, last_attempt_at = now()
				where id = any(${ids}::bigint[])
			`;
		}
	}
	result.pending = queued - result.erased;
	return result;
}
