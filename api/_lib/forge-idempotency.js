// Idempotency-Key for the forge's create calls (POST /api/forge and
// POST /api/forge?action=rig).
//
// Both start GPU work. A client that loses the response and retries the same
// request, whether from an SDK retry policy, a dropped mobile connection or a
// proxy timeout, must get the first call's job back instead of starting a
// second generation.
// The record lives in the shared 24-hour store the v1 agents API and the MCP
// studio already use (./idempotency.js), scoped to the forge, the action and
// the caller, so one key never crosses surfaces or callers.
//
// Outcomes for a request carrying `Idempotency-Key`:
//   • first call      runs; a 2xx JSON answer is stored and returned as usual
//   • repeat, done    the stored answer, with `Idempotent-Replayed: true`
//   • repeat, running 409 idempotency_in_progress with Retry-After
//   • different body  422 idempotency_key_reused
//   • first call fails (non-2xx) the key is released so the retry can run
// A request without the header is untouched.
//
// Two duplicates can arrive at the same instant (a double submit, a retry that
// races its own original). Exactly one wins the store's atomic claim and runs;
// the other is told 409 and collects the winner's answer on its retry. A loser
// that cannot read the claim it lost (a read that failed over to an empty local
// fallback) is told to wait too, never run: the claim proves someone holds the
// key. The store being unreachable never fails the request (fail open), and a
// per-instance claim still holds back a duplicate that reaches the same
// instance while the first runs.

import { json, readBody } from './http.js';
import { actingForOf } from './acting-for.js';
import { resolveCreator } from './creator-account.js';
import { clientIp } from './rate-limit.js';
import {
	IDEMPOTENCY_KEY_MAX,
	IDEMPOTENCY_TTL_S,
	claimIdempotent,
	fingerprint,
	idempotencyStoreKey,
	normalizeIdempotencyKey,
	readIdempotent,
	releaseIdempotent,
	sha256Hex,
	writeIdempotent,
} from './idempotency.js';

// A running claim outlives the slowest synchronous forge hold, and expires on
// its own if the instance dies mid-run so the key is never stuck.
const RUNNING_TTL_S = 300;
const BODY_LIMIT = 8_000;

// Keys whose first call is running on this instance, with that call's body
// hash. Checked before the shared store and taken synchronously, so it holds
// whatever the store is doing: answering, degraded to memory, or throwing.
const runningHere = new Map();

const RUNNING = (bodyHash) => ({ state: 'running', bodyHash });

async function tryClaim(storeKey, bodyHash) {
	try {
		return await claimIdempotent(storeKey, RUNNING(bodyHash), RUNNING_TTL_S);
	} catch {
		// The store is unreachable: run (fail open). runningHere covers this instance.
		return true;
	}
}

function storeKeyFor(scope, caller, key) {
	return idempotencyStoreKey('forge', sha256Hex(caller).slice(0, 32), `${scope}:${key}`);
}

function answerExisting(res, record, bodyHash) {
	if (record.bodyHash !== bodyHash) {
		return json(res, 422, {
			error: 'idempotency_key_reused',
			message: 'This Idempotency-Key was already used with a different request body. Use a new key for a new request.',
		});
	}
	if (record.state === 'done') {
		return json(res, record.status, record.body, { 'idempotent-replayed': 'true' });
	}
	return json(
		res,
		409,
		{
			error: 'idempotency_in_progress',
			message: 'A request with this Idempotency-Key is still running. Retry shortly to collect its result.',
			retry_after: 2,
		},
		{ 'retry-after': '2' },
	);
}

// Capture what the wrapped handler writes, so a 2xx JSON answer can be stored
// verbatim. The response still goes to the client exactly as written.
function captureEnd(res) {
	const original = res.end;
	const captured = { chunk: undefined };
	res.end = function capturingEnd(chunk, ...rest) {
		if (chunk !== undefined && typeof chunk !== 'function') captured.chunk = chunk;
		return original.call(this, chunk, ...rest);
	};
	return {
		restore() {
			res.end = original;
		},
		json() {
			if (captured.chunk === undefined) return undefined;
			try {
				return JSON.parse(Buffer.isBuffer(captured.chunk) ? captured.chunk.toString('utf8') : String(captured.chunk));
			} catch {
				return undefined;
			}
		},
	};
}

/**
 * Run a forge create handler at most once per (caller, scope, Idempotency-Key).
 * @param {import('http').IncomingMessage & { body?: unknown }} req
 * @param {import('http').ServerResponse} res
 * @param {{ scope: string, caller: string | (() => Promise<string>), run: () => Promise<unknown>, bodyLimit?: number }} opts
 *   `caller` may be a function so a request without the header never pays to resolve it.
 *   `bodyLimit` is the wrapped handler's own body limit, so a body it accepts is never refused here.
 */
export async function withForgeIdempotency(req, res, { scope, caller, run, bodyLimit = BODY_LIMIT }) {
	let key;
	try {
		key = normalizeIdempotencyKey(req.headers?.['idempotency-key']);
	} catch {
		return json(res, 400, {
			error: 'invalid_idempotency_key',
			message: `Idempotency-Key must be at most ${IDEMPOTENCY_KEY_MAX} characters.`,
		});
	}
	if (!key) return run();

	// Read the body once, and leave the request so the wrapped handler can read
	// exactly the same thing again: the bytes go on req.rawBody, which readBody()
	// replays, and a read that failed (too large, a stream error) is kept on
	// req.bodyReadError, which readBody() raises again. Without this a raw stream
	// (local dev, serverless) arrives at the handler already drained, and a body
	// that is malformed or too large reads as empty or never finishes.
	let raw;
	try {
		raw = await readBody(req, bodyLimit);
	} catch (err) {
		req.bodyReadError = err;
		return run();
	}
	req.rawBody = raw;
	let body;
	try {
		body = JSON.parse(raw.toString('utf8'));
	} catch {
		return run();
	}
	if (!body || typeof body !== 'object' || Array.isArray(body)) return run();
	req.body = body;

	const who = typeof caller === 'function' ? await caller() : caller;
	const storeKey = storeKeyFor(scope, who, key);
	const bodyHash = fingerprint(body);

	const here = runningHere.get(storeKey);
	if (here !== undefined) return answerExisting(res, RUNNING(here), bodyHash);
	const existing = await readIdempotent(storeKey);
	if (existing) return answerExisting(res, existing, bodyHash);
	// Another request on this instance may have claimed while the read was out.
	const raced = runningHere.get(storeKey);
	if (raced !== undefined) return answerExisting(res, RUNNING(raced), bodyHash);
	runningHere.set(storeKey, bodyHash);

	try {
		if (!(await tryClaim(storeKey, bodyHash))) {
			const record = await readIdempotent(storeKey);
			if (record) return answerExisting(res, record, bodyHash);
			// The key is held, but its record cannot be read. It may have just been
			// released by a first call that failed, so claim once more; if it is
			// still held, the holder is running: wait for it rather than start a
			// second generation beside it.
			if (!(await tryClaim(storeKey, bodyHash))) return answerExisting(res, RUNNING(bodyHash), bodyHash);
		}

		const capture = captureEnd(res);
		try {
			await run();
		} catch (err) {
			await releaseIdempotent(storeKey).catch(() => {});
			throw err;
		} finally {
			capture.restore();
		}

		const status = res.statusCode;
		const answer = capture.json();
		if (status >= 200 && status < 300 && answer !== undefined) {
			await writeIdempotent(storeKey, { state: 'done', bodyHash, status, body: answer }, IDEMPOTENCY_TTL_S).catch(() => {});
		} else {
			await releaseIdempotent(storeKey).catch(() => {});
		}
	} finally {
		runningHere.delete(storeKey);
	}
}

/**
 * The caller a forge key is scoped to: the signed-in account (session, API key,
 * OAuth bearer, or the person a platform job names), else the client IP.
 * Resolved once per request (resolveCreator caches it), so the handler's own
 * sign-in check costs nothing more.
 * @param {import('http').IncomingMessage} req
 */
export async function forgeCaller(req) {
	const who = await resolveCreator(req);
	return forgeCallerKey(who.user?.id ? `user:${who.user.id}` : `ip:${clientIp(req)}`, req);
}

/**
 * A service account acting for an X user (acting-for.js) is many people behind
 * one account, so its keys are scoped to the subject as well: two X users whose
 * requests happen to reuse a key never get each other's job. PURE given req.
 * @param {string} base the caller as `user:<id>` or `ip:<addr>`
 */
export function forgeCallerKey(base, req) {
	const subject = actingForOf(req);
	return subject ? `${base}|for:${subject}` : base;
}

/**
 * Run a forge GPU tool's create handler at most once per Idempotency-Key, scoped
 * to the caller and to the tool (`tool:<name>`), so a repeated press, a client
 * retry or a duplicate submit returns the first job instead of a second one.
 * @param {import('http').IncomingMessage} req
 * @param {import('http').ServerResponse} res
 * @param {string} tool
 * @param {(req: any, res: any) => Promise<unknown>} startJob
 * @param {{ bodyLimit?: number }} [opts] the handler's own body limit when it reads more than 8 KB
 */
export function withToolIdempotency(req, res, tool, startJob, { bodyLimit } = {}) {
	return withForgeIdempotency(req, res, {
		scope: `tool:${tool}`,
		caller: () => forgeCaller(req),
		run: () => startJob(req, res),
		...(bodyLimit ? { bodyLimit } : {}),
	});
}
