// One status check of an editing-tool job (Optimize, Split into parts), read the
// way the panels need it.
//
// A tool panel polls its job until the job is done or failed. What the status
// endpoint itself answers matters as much as the job's state:
//   - a usable answer (2xx with a `status` string) resets the failure count;
//   - the job is gone (404, invalid_job, missing_job, job_not_found): stop now,
//     with the authored "no longer available" copy, since no retry can find it;
//   - throttled (429): wait what the server asks, capped, without counting it;
//   - anything else (5xx, a non-JSON answer, a dropped connection) counts as a
//     failed check, and after `maxFailures` in a row the panel stops with the
//     tool's own "status_failed" copy instead of implying work for minutes.
// `unconfigured` is handed back to the caller, which owns that state.

import { forgeErrorFromResponse } from './forge-errors.js';

const LOST = new Set(['invalid_job', 'missing_job', 'job_not_found']);
const MAX_WAIT_MS = 30_000;

export function createToolStatusCheck({ statusFailedCode, maxFailures = 4, pollMs = 2500 }) {
	let failures = 0;
	return async function check(url, init) {
		let res = null;
		let data = {};
		try {
			res = await fetch(url, init);
			data = (await res.json().catch(() => ({}))) || {};
		} catch {
			res = null;
		}
		if (data.error === 'unconfigured') return { data };
		if (res && (res.status === 404 || LOST.has(data.error))) {
			throw forgeErrorFromResponse(404, { error: LOST.has(data.error) ? data.error : 'invalid_job' });
		}
		if (res && (res.status === 429 || data.error === 'rate_limited')) {
			const fromBody = Number(data.retry_after);
			const fromHeader = Number(res.headers?.get?.('retry-after'));
			const secs = fromBody > 0 ? fromBody : fromHeader > 0 ? fromHeader : pollMs / 1000;
			return { data: null, waitMs: Math.min(MAX_WAIT_MS, Math.max(pollMs, secs * 1000)) };
		}
		if (res && res.ok && typeof data.status === 'string') {
			failures = 0;
			return { data };
		}
		failures += 1;
		if (failures >= maxFailures) {
			throw res ? forgeErrorFromResponse(502, { error: statusFailedCode }) : forgeErrorFromResponse(0, {});
		}
		return { data: null };
	};
}
