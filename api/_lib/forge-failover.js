// Poll-time lane failover for /api/forge generation jobs.
//
// Submit-time failover (api/forge.js startJob) already walks the free-first
// lane chain when a SUBMIT is rejected. But a self-host worker can accept a
// task and then fail it asynchronously — the failure only surfaces on a later
// GET ?job=<id> poll, in a separate invocation that no longer holds the
// request. Before this module, that poll dead-ended: the user got a terminal
// "hit a snag" with the original inputs still sitting in forge_creations.
//
// This module closes that gap in two layers:
//   1. Automatic re-dispatch. The failed poll recovers the original inputs
//      (prompt + reference image) from the creation row, resubmits to the next
//      configured lane, and binds old-handle → new-handle in Redis. The client
//      keeps polling the SAME job id and simply sees status:"running" with a
//      new `backend` — the failure is invisible. Capped at MAX_FAILOVER_HOPS
//      successors, so a request tries at most 1 primary + 3 backup lanes.
//   2. Designed terminal failure. When no successor is possible (nothing
//      configured, cap reached, no stored inputs, Redis off), the failed
//      response carries `retryable: true` + `retry_backends: [...]` — the
//      ordered, configured lanes a client can one-click resubmit to — instead
//      of a bare error string.
//
// Ordering policy mirrors forge-tiers.js exactly: our own GPU workers first
// (zero vendor cost), then free external lanes, then the paid platform default,
// then the geometry-only TripoSG lane as the final rung. HuggingFace Spaces cannot be auto-redispatched from a poll (its
// provider blocks through the whole generation), so it appears only in the
// retry_backends suggestions, where the client's fresh POST can ride it.
//
// Everything here is best-effort and fail-open: without Redis the successor
// chain silently disables and callers fall back to the suggestion layer;
// without the DB store there are no recoverable inputs and only suggestions
// apply. A failover must never turn a clean failure into a hang — bind first,
// respond "running" only once the successor handle is durably chased.

import { getRedis } from './redis.js';
import { BACKENDS, backendIsConfigured, resolveTier } from './forge-tiers.js';
import { laneHealthSnapshot, markLaneUnhealthy, laneCooling, laneCooldownKey } from './forge-lane-health.js';
import { providerCooldownUntil } from './provider-health.js';
import { encodeJobToken } from './forge-job-token.js';
import { laneAllowedInTerritory } from './forge-territory.js';
import { providerSubmitAllowed } from './forge-scale.js';
import { decideStalledPoll } from './forge-job-deadline.js';
import { noteSubmitLane } from './forge-events.js';
import { notePaidLaneFailure, paidLaneDown, freeLaneOutage, freeTimeUsedUpMessage, spokenWait, isSpendLimited, spendLimitedAnswer } from './forge-capacity.js';
import { hfFullBody, HF_FULL_RETRY_S } from './forge-hf-admission.js';

const PREFIX = 'fr:successor:';
// Outlive the polling window of a slow cold-start generation, with margin.
const TTL_S = 2 * 3600;

// Successor hops per original job: primary lane + up to 3 automatic backups.
export const MAX_FAILOVER_HOPS = 3;

// Lanes that can be re-dispatched FROM A POLL: async submit/status providers
// only, ordered self-host free → paid → geometry-only last resort. HuggingFace
// is excluded (blocking submit, see module header); NVIDIA is excluded
// (text-only, and a poll-time redispatch always reconstructs from a stored
// reference image).
//
// TripoSG closes the chain. It returns an untextured mesh, so it only runs
// once every textured lane has failed or is marked down. Without it the
// 2026-09-18..28 worker outage, which took Hunyuan3D and TRELLIS self-host
// down together, ended roughly 400 photo jobs a day in a hard failure while
// the TripoSG worker sat healthy.
//
// The Modly lanes (workers/modly) are geometry-only too, so they sit with
// TripoSG at the tail, ahead of it: the Modly worker repairs the mesh and
// decimates it to the tier's budget, and it is a separate service, so it still
// serves when the TripoSG sketch worker is the one that is down.
//
// Pollinations (hosted, free, about one model a minute) comes after everything we
// run ourselves; the handover budget below matches that limit.
const ASYNC_REDISPATCH_ORDER = ['trellis2', 'trellis_selfhost', 'hunyuan3d', 'trellis', 'modly', 'modly_hunyuan', 'triposg', 'pollinations'];

// Lanes a CLIENT can retry with a fresh POST, per input mode. A fresh POST may
// ride blocking lanes too, so HuggingFace joins here; NVIDIA only serves text.
// TripoSG is absent: its public lane is sketch-only, so a fresh photo POST
// naming it would be refused. It serves photos only as the poll-time rung.
// The Modly lanes are public image lanes, so they close both lists: untextured
// geometry is the last thing to suggest, never the first.
const SUGGESTION_ORDER_IMAGE = ['trellis2', 'trellis_selfhost', 'hunyuan3d', 'huggingface', 'trellis', 'modly', 'modly_hunyuan'];
const SUGGESTION_ORDER_TEXT = ['nvidia', 'trellis2', 'trellis_selfhost', 'hunyuan3d', 'huggingface', 'trellis', 'modly', 'modly_hunyuan'];

function client(override) {
	return override || getRedis();
}

// ── Handover budget ───────────────────────────────────────────────────────────
// The lanes behind the working one are small: the Hunyuan3D, TripoSG and Modly
// workers run one or two GPU containers each and take a job every minute or so.
// When the main lane has a bad hour, every job it fails would otherwise be handed
// to the next lane at once, queueing far more work on one GPU than it can finish
// and turning one outage into two. Each lane therefore accepts at most `limit`
// handovers per `windowS`, fleet-wide when Redis is wired. A lane over its budget
// is skipped for this job, as if it were busy: it is not cooled, because it has
// not failed, and the next lane in the order is asked instead.
//
// The defaults (10 per 10 minutes, one a minute on average with room for a short
// burst) sit far above normal traffic, so they only bind during an outage.
// FORGE_HANDOVER_LANE_LIMIT and FORGE_HANDOVER_WINDOW_S tune every lane;
// FORGE_HANDOVER_LIMIT_<LANE> (for example FORGE_HANDOVER_LIMIT_TRIPOSG) tunes one.
// The budget governs handovers only: a lane serving its own first-choice traffic
// never reads it.
export const HANDOVER_LANE_LIMIT_DEFAULT = 10;
export const HANDOVER_WINDOW_S_DEFAULT = 600;

function positiveIntEnv(name) {
	const raw = typeof process !== 'undefined' ? process.env?.[name] : undefined;
	const n = raw == null || raw === '' ? NaN : Number(raw);
	return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

// The protected self-host TRELLIS lane (docs/ops/forge-protected-lanes.md) is the
// large working lane, not a small fallback, and how much it takes in is not
// changed here: it is unbudgeted unless its own FORGE_HANDOVER_LIMIT_ is set.
const HANDOVER_UNBUDGETED = new Set(['trellis_selfhost']);

/**
 * The handover budget that applies to `backend`: { limit, windowS }. A null
 * limit means the lane takes every handover.
 */
export function handoverBudget(backend) {
	const own = backend ? positiveIntEnv(`FORGE_HANDOVER_LIMIT_${String(backend).toUpperCase()}`) : null;
	const shared = HANDOVER_UNBUDGETED.has(backend)
		? null
		: (positiveIntEnv('FORGE_HANDOVER_LANE_LIMIT') ?? HANDOVER_LANE_LIMIT_DEFAULT);
	return {
		limit: own ?? shared,
		windowS: positiveIntEnv('FORGE_HANDOVER_WINDOW_S') ?? HANDOVER_WINDOW_S_DEFAULT,
	};
}

/**
 * Spend one of `backend`'s handover slots. True when the lane may take this
 * handover; false when it has taken its budget for the window. A counter that
 * cannot be read admits the handover (fail open), as every limiter here does.
 */
export async function handoverAdmitted(backend) {
	const budget = handoverBudget(backend);
	if (budget.limit == null) return true;
	const ok = await providerSubmitAllowed(`handover:${backend}`, budget).catch(() => true);
	if (!ok) {
		console.warn(`[forge] handover budget for ${backend} spent this window; skipping it for this job`);
		await recordHandover('budget_skipped', { to: backend });
	}
	return ok;
}

// ── Handover counters ─────────────────────────────────────────────────────────
// Every handover outcome is one structured log line (evt forge_handover) and one
// increment in an hourly Redis hash, so the health report can say how often the
// chain handed a job on, ran out of lanes, or held a lane back on its budget.
const HANDOVER_PREFIX = 'forge:handover:';
const HANDOVER_TTL_S = 2 * 24 * 3600;
export const HANDOVER_KINDS = Object.freeze(['handed_over', 'exhausted', 'budget_skipped']);

function handoverHourKey(now) {
	return `${HANDOVER_PREFIX}${new Date(now).toISOString().slice(0, 13)}`;
}

function safeLane(id) {
	return String(id || '').replace(/[^a-z0-9_-]/gi, '') || null;
}

/**
 * Count one handover outcome. `kind` is one of HANDOVER_KINDS; `from` is the
 * lane that failed, `to` the lane that took the job (or was held back), and
 * `lanesTried` every lane asked. Fire-and-forget: never throws.
 */
export async function recordHandover(kind, { from = null, to = null, lanesTried = [], stage = 'poll' } = {}, { redis } = {}) {
	if (!HANDOVER_KINDS.includes(kind)) return;
	try {
		console.log(JSON.stringify({ evt: 'forge_handover', kind, stage, from, to, lanes_tried: lanesTried }));
	} catch {
		/* logging is best-effort */
	}
	const r = client(redis);
	if (!r) return;
	const key = handoverHourKey(Date.now());
	const lane = safeLane(kind === 'exhausted' ? from : to);
	try {
		const pipe = r.pipeline();
		pipe.hincrby(key, kind, 1);
		if (lane) pipe.hincrby(key, `${kind}:${lane}`, 1);
		pipe.expire(key, HANDOVER_TTL_S);
		await pipe.exec();
	} catch {
		/* a lost counter never touches the job */
	}
}

/**
 * Handover counts for the current and the previous clock hour, for the health
 * report: { this_hour: {handed_over, exhausted, budget_skipped, by_lane},
 * previous_hour: {...} }, or null without Redis.
 */
export async function handoverCounts({ redis, now = Date.now() } = {}) {
	const r = client(redis);
	if (!r) return null;
	const read = async (at) => {
		const raw = (await r.hgetall(handoverHourKey(at)).catch(() => null)) || {};
		const out = { handed_over: 0, exhausted: 0, budget_skipped: 0, by_lane: {} };
		for (const [field, value] of Object.entries(raw)) {
			const n = Number(value) || 0;
			const [kind, lane] = field.split(':');
			if (!HANDOVER_KINDS.includes(kind)) continue;
			if (!lane) out[kind] += n;
			else (out.by_lane[lane] ||= {})[kind] = n;
		}
		return out;
	};
	const [thisHour, previousHour] = await Promise.all([read(now), read(now - 3600_000)]);
	return { this_hour: thisHour, previous_hour: previousHour };
}

/**
 * A poll whose lane still says "running" for a job that can no longer finish:
 * the finalizer already failed its row, or it has outlived the hard allowance
 * (forge-job-deadline.js). Returns a failed result the poll handler's failure
 * path can hand to the next lane, exactly like a failure the lane reported
 * itself, or null when the job is still within its allowance.
 *
 * `alreadyFailed` tells the caller the row is failed in the store (no second
 * write or refund), and `stalled` that the lane never reported a failure, so it
 * is not cooled for one slow job.
 */
export function stalledHandover({ pendingStatus, row, now = Date.now() }) {
	const stalled = decideStalledPoll({ pendingStatus, row, now });
	if (!stalled) return null;
	return {
		status: 'failed',
		error: stalled.storedError || stalled.error,
		publicError: stalled.error,
		alreadyFailed: !stalled.markFailed,
		stalled: true,
	};
}

/**
 * Durably record that `originalHandle`'s generation continues on a new lane.
 * Returns true only when the binding is confirmed written — the caller must
 * NOT report status:"running" for a successor that isn't chaseable, or the
 * client would poll a dead handle forever.
 */
export async function bindJobSuccessor(originalHandle, { handle, backend, hop, attempted }, { redis } = {}) {
	const r = client(redis);
	if (!r || !originalHandle || !handle) return false;
	try {
		await r.set(
			`${PREFIX}${originalHandle}`,
			JSON.stringify({ handle, backend, hop, attempted: attempted || [] }),
			{ ex: TTL_S },
		);
		return true;
	} catch {
		return false;
	}
}

// The paid lane while its account cannot run a job: asking it costs the caller up
// to 30 s of throttle retries before the same refusal.
async function withoutDeadPaidLane(ids) {
	return ids.includes('trellis') && (await paidLaneDown()) ? ids.filter((id) => id !== 'trellis') : ids;
}

async function successorFor(handle, redis) {
	try {
		const raw = await redis.get(`${PREFIX}${handle}`);
		if (!raw) return null;
		const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
		return value && typeof value.handle === 'string' ? value : null;
	} catch {
		return null;
	}
}

/**
 * Chase the successor chain from the handle the client is polling to the live
 * job. Returns null when no failover ever happened (the overwhelmingly common
 * case), else { handle, backend, hop, attempted } of the newest successor.
 */
export async function resolveLiveJob(originalHandle, { redis } = {}) {
	const r = client(redis);
	if (!r || !originalHandle) return null;
	let current = null;
	let cursor = originalHandle;
	// Cap chase depth defensively at one past MAX_FAILOVER_HOPS — the bind cap
	// makes deeper chains unwritable, this just bounds the loop against a
	// corrupt record.
	for (let i = 0; i <= MAX_FAILOVER_HOPS; i++) {
		const next = await successorFor(cursor, r);
		if (!next) break;
		current = next;
		cursor = next.handle;
	}
	return current;
}

/**
 * The next lane an automatic poll-time redispatch should try, or null. Skips
 * lanes already attempted for this job, lanes not configured on this
 * deployment, lanes the health snapshot marks down/cooled, and lanes that have
 * taken their handover budget for the window (see handoverAdmitted).
 */
export async function pickRedispatchLane({ attempted = [], country = null } = {}) {
	const configured = ASYNC_REDISPATCH_ORDER.filter(
		(id) =>
			!attempted.includes(id) &&
			BACKENDS[id] &&
			backendIsConfigured(id) &&
			laneAllowedInTerritory(id, country),
	);
	const candidates = await withoutDeadPaidLane(configured);
	if (!candidates.length) return null;
	let usable = candidates;
	try {
		const snap = await laneHealthSnapshot(candidates);
		usable = candidates.filter((id) => snap.byId?.[id]?.status !== 'down');
	} catch {
		// No telemetry → walk the configured order; a bad pick fails over again.
	}
	// A lane over its handover budget is passed over for this job, not cooled.
	for (const id of usable) {
		if (await handoverAdmitted(id)) return id;
	}
	return null;
}

/**
 * Poll-time redispatch: pick the next healthy lane and submit to it. A lane
 * that refuses the submit is cooled, marked attempted, and the next candidate
 * is tried, so one unreachable successor cannot end a job a later lane could
 * serve. Each lane is asked at most once, and at most MAX_LAST_RESORT_SUBMITS
 * submits are spent per poll. Lanes with no env never reach the network
 * (pickRedispatchLane filters them first).
 *
 * Returns { backend, extJobId, handle, attempted } or null. `attempted` also
 * carries the lanes that refused, so the chain never re-asks them. Every lane
 * asked is appended to `asked`, so a null result can still name them.
 */
export async function submitNextRedispatchLane({ attempted = [], country = null, imageUrl, prompt, tierId, path, asked = [] } = {}) {
	const tried = [...attempted];
	for (let i = 0; i < MAX_LAST_RESORT_SUBMITS; i++) {
		const backend = await pickRedispatchLane({ attempted: tried, country });
		if (!backend) return null;
		tried.push(backend);
		asked.push(backend);
		try {
			const { extJobId, handle } = await submitFailoverJob({ backend, imageUrl, prompt, tierId, path });
			// The serving lane joins `attempted` only if it fails later; refusers join now.
			if (extJobId && handle) return { backend, extJobId, handle, attempted: tried.filter((id) => id !== backend) };
			await markLaneUnhealthy(backend);
		} catch (err) {
			console.warn(`[forge] poll-time lane ${backend} refused the job: ${err?.message || err}`);
			if (backend === 'trellis') await notePaidLaneFailure(err);
			if (!isSpendLimited(err)) await markLaneUnhealthy(backend);
		}
	}
	return null;
}

// Submits a last-resort rung may spend before the request fails. Each self-host
// submit is an accept-and-queue call that answers in a second or two, so three
// stays well inside a caller's request budget.
export const MAX_LAST_RESORT_SUBMITS = 3;

/**
 * Last rung of a SUBMIT-time fallback, run after the handler's own chain (the
 * self-host lanes, Hunyuan3D, HuggingFace) found nothing to take the job.
 *
 * Walks every configured async lane the territory rule allows, in the
 * redispatch order, healthy ones first. Lanes the health snapshot marks down
 * are tried after them rather than dropped. The snapshot is advisory: a busy
 * TRELLIS self-host instance answers its probe too slowly to pass, yet accepts
 * and queues the job. With no geo header (every server-to-server studio call)
 * the territory rule removes both Tencent lanes, so dropping that one lane
 * failed every ChatGPT generation while the worker had capacity.
 *
 * Lanes another request cooled moments ago (a refused submit) are not asked,
 * and a lane over its handover budget is passed over, so a bad minute on the
 * main lane cannot pile every job onto one small fallback worker.
 *
 * Returns { backend, extJobId, handle } for the first lane that accepts the
 * job, or null when none does. A lane that rejects the submit is cooled so the
 * next request routes around it. Every lane asked is appended to `asked`, so
 * the caller can name them in its all-lanes-failed answer.
 */
export async function submitLastResortLane({ attempted = [], country = null, imageUrl, prompt, tierId, path, asked = [] } = {}) {
	if (!imageUrl) return null;
	const configured = ASYNC_REDISPATCH_ORDER.filter(
		(id) =>
			!attempted.includes(id) &&
			BACKENDS[id] &&
			backendIsConfigured(id) &&
			laneAllowedInTerritory(id, country),
	);
	const candidates = await withoutDeadPaidLane(configured);
	if (!candidates.length) return null;
	let down = new Set();
	let cooled = new Set();
	try {
		const snap = await laneHealthSnapshot(candidates);
		down = new Set(candidates.filter((id) => snap.byId?.[id]?.status === 'down'));
		cooled = new Set(candidates.filter((id) => snap.byId?.[id]?.cooled));
	} catch {
		// No telemetry: walk the configured order as is.
	}
	// A lane a probe called down is still worth a try at the tail; a lane that
	// refused a submit moments ago (cooled) is not, or every request in a bad
	// minute would ask it again.
	const ordered = [...candidates.filter((id) => !down.has(id)), ...candidates.filter((id) => down.has(id) && !cooled.has(id))];
	let spent = 0;
	for (const backend of ordered) {
		if (spent >= MAX_LAST_RESORT_SUBMITS) break;
		if (!(await handoverAdmitted(backend))) continue;
		spent++;
		asked.push(backend);
		noteSubmitLane(backend);
		try {
			const { extJobId, handle } = await submitFailoverJob({ backend, imageUrl, prompt, tierId, path });
			if (extJobId && handle) return { backend, extJobId, handle };
		} catch (err) {
			console.warn(`[forge] last-resort lane ${backend} refused the job: ${err?.message || err}`);
			if (backend === 'trellis') await notePaidLaneFailure(err);
			if (!isSpendLimited(err)) await markLaneUnhealthy(backend);
		}
	}
	return null;
}

/**
 * Ordered, configured lanes for the terminal-failure `retry_backends` hint.
 * `hasImage` scopes to reconstruct-capable lanes (NVIDIA's hosted preview is
 * text-only and would 4xx a photo).
 */
export function retryBackendSuggestions({ attempted = [], hasImage = false, country = null } = {}) {
	const order = hasImage ? SUGGESTION_ORDER_IMAGE : SUGGESTION_ORDER_TEXT;
	return order.filter(
		(id) =>
			!attempted.includes(id) &&
			BACKENDS[id] &&
			backendIsConfigured(id) &&
			laneAllowedInTerritory(id, country),
	);
}

/**
 * Resubmit a failed generation to `backend` from its stored inputs. Returns
 * { extJobId, handle } — `handle` is what polling routes on (a gcp/replicate
 * job token, or Replicate's bare prediction id for the paid default lane).
 * Providers are dynamic-imported so an unused SDK never loads in the poll path.
 */
export async function submitFailoverJob({ backend, imageUrl, prompt, tierId, path }) {
	if (!imageUrl) throw new Error('failover needs a stored reference image');
	const tier = resolveTier(tierId);

	if (backend === 'trellis2') {
		const { createRegenProvider } = await import('../_providers/gcp.js');
		const job = await createRegenProvider().submit({
			mode: 'trellis2',
			sourceUrl: imageUrl,
			params: { images: [imageUrl], tier: tier.id },
		});
		return { extJobId: job.extJobId, handle: encodeJobToken({ provider: 'gcp', kind: null, taskId: job.extJobId }) };
	}

	if (backend === 'modly' || backend === 'modly_hunyuan') {
		const { createRegenProvider } = await import('../_providers/gcp.js');
		// The Modly worker (workers/modly); the mode picks TripoSG or Hunyuan3D 2
		// Mini Turbo, and the poly budget becomes its decimate target.
		const job = await createRegenProvider().submit({
			mode: backend,
			sourceUrl: imageUrl,
			params: { images: [imageUrl], tier: tier.id, target_polycount: tier.polycount },
		});
		return { extJobId: job.extJobId, handle: encodeJobToken({ provider: 'gcp', kind: null, taskId: job.extJobId }) };
	}

	if (backend === 'trellis_selfhost') {
		const { createRegenProvider } = await import('../_providers/gcp.js');
		const job = await createRegenProvider().submit({
			mode: 'trellis',
			sourceUrl: imageUrl,
			params: { images: [imageUrl], prompt: prompt || undefined },
		});
		return { extJobId: job.extJobId, handle: encodeJobToken({ provider: 'gcp', kind: null, taskId: job.extJobId }) };
	}

	if (backend === 'hunyuan3d') {
		const { createRegenProvider } = await import('../_providers/gcp.js');
		// The Hunyuan3D worker speaks the standard /infer + /tasks/:id task shape
		// (gcp provider mode 'hunyuan'), not the avatar controller's /reconstruct.
		const job = await createRegenProvider().submit({
			mode: 'hunyuan',
			sourceUrl: imageUrl,
			params: {
				images: [imageUrl],
				prompt: prompt || undefined,
				target_polycount: tier.polycount,
			},
		});
		return { extJobId: job.extJobId, handle: encodeJobToken({ provider: 'gcp', kind: null, taskId: job.extJobId }) };
	}

	if (backend === 'triposg') {
		const { createRegenProvider } = await import('../_providers/gcp.js');
		// The photo pipeline (gcp provider mode 'triposg'), not the scribble one:
		// the stored input is a reference photo and it takes no text prompt.
		const job = await createRegenProvider().submit({
			mode: 'triposg',
			sourceUrl: imageUrl,
			params: { target_polycount: tier.polycount },
		});
		return { extJobId: job.extJobId, handle: encodeJobToken({ provider: 'gcp', kind: null, taskId: job.extJobId }) };
	}

	if (backend === 'trellis') {
		const { createRegenProvider } = await import('../_providers/replicate.js');
		const job = await createRegenProvider().submit({
			mode: 'reconstruct',
			sourceUrl: imageUrl,
			params: { images: [imageUrl], prompt: prompt || undefined },
		});
		// The paid default lane keeps Replicate's bare prediction id as its handle.
		return { extJobId: job.extJobId, handle: job.extJobId };
	}

	if (backend === 'pollinations') {
		const { createRegenProvider } = await import('../_providers/pollinations.js');
		const job = await createRegenProvider().submit({ sourceUrl: imageUrl, params: { prompt } });
		return { extJobId: job.extJobId, handle: encodeJobToken({ provider: 'pollinations', kind: null, taskId: job.extJobId }) };
	}

	throw new Error(`lane ${backend} cannot be redispatched from a poll`);
}

/**
 * Whether the submit chain may hand a request to `backendId`: wired on this
 * deployment, allowed in the caller's territory, not already asked for this
 * request, not cooled by a failure another request just saw, and not over its
 * handover budget. Every check is local or one shared-cache read, so a lane
 * that cannot serve costs the caller no worker request. Ask it only right
 * before submitting: a true answer spends one handover slot.
 */
export async function submitLaneUsable(backendId, { attempted = [], country = null } = {}) {
	if (attempted.includes(backendId)) return false;
	if (!BACKENDS[backendId] || !backendIsConfigured(backendId)) return false;
	if (!laneAllowedInTerritory(backendId, country)) return false;
	if (await laneCooling(backendId)) return false;
	return handoverAdmitted(backendId);
}

/**
 * The configured lanes a request can still go to after the free Spaces lane could
 * not serve it, in redispatch order. Cooling lanes, and the paid lane while its
 * account cannot run a job, are left out. `paid: false` leaves the paid lane out
 * altogether (our own background jobs). Spends no handover slot.
 */
export async function lanesAfterFreeLane({ country = null, paid = true } = {}) {
	const configured = ASYNC_REDISPATCH_ORDER.filter(
		(id) => (paid || id !== 'trellis') && BACKENDS[id] && backendIsConfigured(id) && laneAllowedInTerritory(id, country),
	);
	const cooling = await Promise.all(configured.map((id) => laneCooling(id).catch(() => false)));
	return withoutDeadPaidLane(configured.filter((_, i) => !cooling[i]));
}

/**
 * What a response adds when the caller picked the free engine by name and another
 * one made the model: the page and the assistants show the note, so the change of
 * engine is never silent. Empty when nothing was swapped.
 */
export function freePickFallback(requested, served) {
	if (requested !== 'huggingface' || !served || served === 'huggingface') return {};
	return {
		failover_from: 'huggingface',
		failover_note: 'The free engine you picked could not take this one, so another engine made it.',
	};
}

export const ALL_LANES_FAILED = 'all_lanes_failed';

// What a polling client is told when its job failed on its lane and no other
// lane would take the handover. Names no vendor, worker or raw error.
export const ALL_LANES_FAILED_POLL_MESSAGE =
	'Every 3D engine that could take this job failed or is busy right now. Start it again in a minute; your prompt and reference are kept.';

/**
 * The error the submit chain throws once every lane it could reach refused.
 * It reads as upstream-unavailable (providerStatus 503), so a text prompt still
 * gets the free NIM text lane before the handler answers with it.
 */
export function allLanesFailedError(cause, lanesTried = [], { freeLaneFull = false } = {}) {
	return Object.assign(new Error(`every forge lane refused the job (${lanesTried.join(', ') || 'none'})`), {
		code: ALL_LANES_FAILED,
		providerStatus: 503,
		lanesTried: [...new Set(lanesTried)],
		// The free engine was healthy with every slot taken: it never refused.
		freeLaneFull,
		cause,
	});
}

// The wait the answer states: when the soonest cooled lane comes back, inside
// sane bounds, so a retry lands on a lane that can take it.
const ALL_FAILED_MIN_WAIT_S = 15;
const ALL_FAILED_DEFAULT_WAIT_S = 30;
const ALL_FAILED_MAX_WAIT_S = 300;

/**
 * The response for an all-lanes-failed submit: status 503, a stated wait, the
 * lanes tried, and any configured lane the caller could still pick. `reason`
 * is what the submit counters record as the cause.
 */
export async function allLanesFailedAnswer(err, { country = null, hasImage = true } = {}) {
	const lanesTried = Array.isArray(err?.lanesTried) ? err.lanesTried : [];
	if (err?.freeLaneFull) {
		const tried = lanesTried.filter((id) => id !== 'huggingface');
		return {
			status: 503,
			retryAfter: HF_FULL_RETRY_S,
			body: { ...hfFullBody(), lanes_tried: tried, retry_backends: retryBackendSuggestions({ attempted: lanesTried, hasImage, country }) },
		};
	}
	const now = Date.now();
	const until = await Promise.all(lanesTried.map((id) => providerCooldownUntil(laneCooldownKey(id)).catch(() => null)));
	const soonest = until.filter((t) => Number.isFinite(t) && t > now).sort((a, b) => a - b)[0];
	const wait = soonest ? Math.ceil((soonest - now) / 1000) : ALL_FAILED_DEFAULT_WAIT_S;
	// The free engine out of its daily GPU time, and nothing behind it but the paid
	// account: only the clock helps, so the wait is the real one, however long.
	const free = lanesTried.includes('huggingface') && lanesTried.every((id) => id === 'huggingface' || id === 'trellis') ? await freeLaneOutage(now) : null;
	// The limit that refused the paid engine resets before the free one is back.
	if (free?.usedUp && isSpendLimited(err.cause)) {
		const { result, message, extra } = spendLimitedAnswer(err.cause, now);
		const wait = Math.ceil((result.reset - now) / 1000);
		if (wait < free.retryAfter) {
			return { status: 429, retryAfter: wait, body: { error: 'rate_limited', error_description: message, retry_after: wait, ...extra } };
		}
	}
	const retryAfter = free?.usedUp ? free.retryAfter : Math.min(ALL_FAILED_MAX_WAIT_S, Math.max(ALL_FAILED_MIN_WAIT_S, wait));
	const message = free?.usedUp
		? freeTimeUsedUpMessage(retryAfter)
		: `Every 3D engine that could take this generation is busy or restarting. Try again in about ${spokenWait(retryAfter)}; your prompt and settings are kept.`;
	return {
		status: 503,
		retryAfter,
		body: {
			error: 'generation_unavailable',
			reason: ALL_LANES_FAILED,
			message,
			lanes_tried: lanesTried,
			retry_after: retryAfter,
			retryable: true,
			retry_backends: retryBackendSuggestions({ attempted: lanesTried, hasImage, country }),
		},
	};
}
