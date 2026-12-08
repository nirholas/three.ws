// One iterate request per thing the person asked for.
//
// Both iterate pages (src/forge-conversational-refine.js and
// src/forge-studio/forge-iterate.js) build a request object when the person
// asks for a change, and their Retry button resends that same object. Keying on
// the object gives the rule /api/forge-iterate needs to build one model per
// request: a resend carries the same Idempotency-Key (the server answers with
// the first result, or the same job it already started), and every changed
// request ("Generate anyway", "Rebuild the shape", "Do that again") is a new
// object, so it gets a new key.

import { newIdempotencyKey } from '../forge-inflight.js';

const keys = new WeakMap();

/** The Idempotency-Key for this request object, minted on first use. */
export function iterateKey(request) {
	let key = keys.get(request);
	if (!key) {
		key = newIdempotencyKey();
		keys.set(request, key);
	}
	return key;
}

// An iteration runs for up to about four minutes on the server (a held submit,
// then the poll), so a send that finds it still running can wait that long.
const MAX_WAIT_MS = 300_000;

/**
 * POST /api/forge-iterate under `key`. A 409 idempotency_in_progress means the
 * same request is still running from an earlier send (a double press, a retry
 * after a dropped connection): wait as the server asks and send again to
 * collect its result, while this is still the run the person is watching.
 */
export async function postIterate({
	body,
	key,
	headers = {},
	fetchImpl = (...args) => fetch(...args),
	sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
	now = () => Date.now(),
	isCurrent = () => true,
	maxWaitMs = MAX_WAIT_MS,
}) {
	const init = {
		method: 'POST',
		headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': key },
		body: JSON.stringify(body),
	};
	const started = now();
	for (;;) {
		const res = await fetchImpl('/api/forge-iterate', init);
		const data = await res.json().catch(() => ({}));
		if (!(res.status === 409 && data?.error === 'idempotency_in_progress')) return { res, data };
		const waitMs = Math.max(1000, (Number(data.retry_after) || 2) * 1000);
		if (!isCurrent() || now() - started + waitMs > maxWaitMs) return { res, data };
		await sleep(waitMs);
		if (!isCurrent()) return { res, data };
	}
}
