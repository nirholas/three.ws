// Lightweight liveness/warmth for the self-host GPU lanes — the signal the
// health-aware router consults so a cold or down worker is skipped BEFORE submit.
//
// forge-health.js already runs a heavy, everything-at-once health report (every
// backend + the limiter + the world + LLM providers, 60s cache) for the status
// dashboard. The router needs something cheaper and tighter: just "can our own
// GPU workers serve a generation right now, and are they warm?" — answered from
// a short per-instance cache so the hot generation path pays no probe latency in
// the common case.
//
// Two independent signals fold into each lane's status:
//   1. A recent submit failure recorded a cooldown in the SHARED cache
//      (provider-health.js) — cross-instance memory that a lane just failed, so
//      every instance skips it until the window expires. This is authoritative:
//      a cooled lane is reported `down` without spending a probe.
//   2. A cheap authenticated GET against the worker root. Cloud Run answers
//      anything <500 the moment a container is up and routable; unreachable /
//      timeout / 5xx means a submit would fail. Round-trip latency doubles as a
//      warmth signal — a scale-to-zero container that just spun up answers slowly.
//
// Only self-host (provider === 'gcp') lanes are probed; the free external lanes
// (NVIDIA NIM, HuggingFace) carry their own circuit breakers in the handler and
// are reported `unknown` here unless a cooldown marks them down, so the router
// never blocks on telemetry it doesn't have.
//
// Everything is best-effort and fail-open: a probe error or cache miss degrades
// to `unknown`, which the router treats as usable — exactly the pre-health
// behaviour.

import { BACKENDS, isSelfHostBackend } from './forge-tiers.js';
import { providersInCooldown, markProviderCooldown, providerCooldownUntil, providerCooldownEntry } from './provider-health.js';
import { NIM_TRELLIS_COOLDOWN_KEY } from './nvcf-lane-health.js';

// Self-host worker URLs are env-gated; the URL env is the lane's first requiresEnv
// entry, the bearer is the shared GCP_RECONSTRUCTION_KEY (second entry).
function readEnv(name) {
	if (typeof process !== 'undefined' && process.env?.[name]) return process.env[name];
	return null;
}

// Cooldown key for a lane's recent-failure breaker. Distinct namespace from the
// LLM/NIM keys so a self-host worker outage can't collide with another lane's.
export function laneCooldownKey(backendId) {
	return `forge-lane:${backendId}`;
}

// Breakers a lane keeps under its own name rather than its lane key. The hosted
// NVIDIA TRELLIS lane is cooled by nvcf-lane-health.js under
// NIM_TRELLIS_COOLDOWN_KEY, which the handler consults right before it submits;
// the router's snapshot never read it, so a lane answering 504 to every call
// (199 of 199 on 2026-12-27) stayed the pick for text prompts and each one paid
// its ~32 s gateway timeout before the free Hugging Face lane was asked.
const LANE_BREAKER_KEYS = Object.freeze({ nvidia: [NIM_TRELLIS_COOLDOWN_KEY] });

/** Every cooldown key that takes `backendId` out of rotation while it is set. */
export function laneBreakerKeys(backendId) {
	return [laneCooldownKey(backendId), ...(LANE_BREAKER_KEYS[backendId] || [])];
}

// Record that a self-host lane just failed at submit, so subsequent requests on
// any instance skip it until the window expires. Fire-and-forget; never throws.
const LANE_COOLDOWN_SECONDS = 90;
//
// A failure never shortens a pause that is already standing: a quota pause of
// half an hour must not be cut to ninety seconds by the next ordinary failure
// landing on the same lane.
export async function markLaneUnhealthy(backendId, seconds = LANE_COOLDOWN_SECONDS, reason = 'health') {
	if (!backendId) return;
	const key = laneCooldownKey(backendId);
	// This instance's cached snapshot may still hold the `ok` it probed before the
	// failure; it must read down now, not when the 20s window lapses, or the very
	// next submit on this instance goes straight back to the lane that refused.
	forgetCachedLane(backendId);
	const standing = await providerCooldownUntil(key);
	if (standing && standing >= Date.now() + seconds * 1000) return;
	await markProviderCooldown(key, seconds, reason).catch(() => {});
}

// A worker URL this service cannot reach at all. When a Cloud Run service will
// not take a request (ingress set to internal only, or the service removed),
// Google's front end answers with its own HTML 404 and the container never sees
// it. A worker's own 404 is JSON, so the front end's page is the tell. Nothing
// changes that until someone reconfigures the service, so one refused probe
// pauses the lane for half an hour, and the health report reads the pause even
// while the worker is idle (it never probes an idle worker, to avoid waking it).
export const UNREACHABLE_COOLDOWN_SECONDS = 1800;
export const UNREACHABLE_REASON = 'unreachable';

/** True when a response is Google's front-end 404 rather than the worker's own. */
export function isFrontEndRefusal(status, contentType, bodyText) {
	return (
		status === 404 &&
		/text\/html/i.test(String(contentType || '')) &&
		/was not found on this server/i.test(String(bodyText || ''))
	);
}

/** Read a probe response and, when the front end refused it, pause the lane. */
export async function noteFrontEndRefusal(backendId, res) {
	if (res?.status !== 404) return false;
	const text = await res.text().catch(() => '');
	if (!isFrontEndRefusal(res.status, res.headers?.get?.('content-type'), text)) return false;
	await markLaneUnhealthy(backendId, UNREACHABLE_COOLDOWN_SECONDS, UNREACHABLE_REASON);
	return true;
}

/**
 * Cool a self-host lane after its submit failed. A submit Google's front end
 * refused (err.frontEndRefusal, set by the gcp provider) gets the same half-hour
 * unreachable pause a refused probe gets, so health reads the lane as down and
 * the picker stops offering it. Any other failure is a passing one: 90 seconds.
 */
export async function coolLaneAfterSubmitFailure(backendId, err) {
	// One caller's spending limit says nothing about the lane: pausing it would
	// take the engine away from everyone who is still inside theirs.
	if (err?.code === 'spend_limited') return;
	if (err?.frontEndRefusal) return markLaneUnhealthy(backendId, UNREACHABLE_COOLDOWN_SECONDS, UNREACHABLE_REASON);
	return markLaneUnhealthy(backendId);
}

/** True while a probe found `backendId` unreachable from this service. */
export async function laneUnreachable(backendId) {
	const entry = await providerCooldownEntry(laneCooldownKey(backendId));
	return entry?.reason === UNREACHABLE_REASON;
}

// Drop one lane from the per-instance snapshot so the next read re-checks the
// shared cooldown (which short-circuits the probe) instead of a stale verdict.
function forgetCachedLane(backendId) {
	if (!snapshotCache || !(backendId in snapshotCache.byId)) return;
	const byId = { ...snapshotCache.byId };
	delete byId[backendId];
	snapshotCache = { at: snapshotCache.at, byId };
}

// The free HuggingFace Spaces lane fails as a whole: every Space in its chain
// sits GPU-quota-exhausted or errored for long stretches of the day, and each
// attempt still costs the caller 3-15s of Space round trips before it gives up.
// On 2026-10-08 a user who had picked that engine retried it four times in six
// minutes, each one a 502, while our own TRELLIS worker finished jobs alongside.
// One chain-wide failure therefore pauses the lane fleet-wide for this long:
// the free-first path skips straight to the next lane, the health report reads
// the lane as down so the engine picker stops offering it, and the first
// request after the window re-tests the Spaces for real.
export const HF_LANE_COOLDOWN_SECONDS = 300;

// When every Space in the chain failed on GPU quota, the cause is the quota, not
// a blip: it stays exhausted for hours, so the lane is paused for much longer
// and costs one caller a probe every half hour instead of every five minutes.
export const HF_QUOTA_COOLDOWN_SECONDS = 1800;

/** True while a recent failure has `backendId` cooled, on any instance. */
export async function laneCooling(backendId) {
	const keys = laneBreakerKeys(backendId);
	const cooling = await providersInCooldown(keys).catch(() => new Map());
	return keys.some((key) => cooling.has(key));
}

/** True while a recent chain-wide HuggingFace failure has the lane paused. */
export function hfLaneCooling() {
	return laneCooling('huggingface');
}

const PROBE_TIMEOUT_MS = 2_500;
// A reachable worker that answers within this is warm; slower means it is most
// likely a scale-to-zero container spinning up, so the lane is reported cold and
// the caller widens the ETA by the lane's cold-start budget.
const WARM_LATENCY_MS = 1_200;
// Per-instance snapshot cache — short enough that a worker coming back is picked
// up within a poll cycle, long enough that a burst of generations shares one probe.
const SNAPSHOT_TTL_MS = 20_000;

let snapshotCache = null; // { at, byId }

// Probe one self-host worker: authenticated GET against its /health route.
// Returns a status record. The URL/key being absent is reported `unknown`
// (env-gating already keeps an unconfigured lane out of routing) rather than
// `down`.
//
// This probed the service ROOT until 2026-08-11 and read anything under 500 as
// a healthy lane. No worker serves its root, so the probe scored a 404 as "ok"
// and logged a warning in the worker's own log on every generation; worse, a
// worker whose weight load had FAILED answered that 404 identically to a
// working one, so routing kept sending generations at a lane that could only
// fail them. /health carries the real state, at the same cost.
async function probeSelfHostLane(backendId) {
	const meta = BACKENDS[backendId];
	const urlEnv = meta?.requiresEnv?.[0];
	const url = urlEnv ? readEnv(urlEnv) : null;
	const key = readEnv('GCP_RECONSTRUCTION_KEY');
	if (!url || !key) return { id: backendId, status: 'unknown', warm: false };

	const started = Date.now();
	let res;
	try {
		res = await fetch(`${url.replace(/\/+$/, '')}/health`, {
			headers: { authorization: `Bearer ${key}` },
			signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		});
	} catch {
		return { id: backendId, status: 'down', warm: false };
	}
	const latencyMs = Date.now() - started;
	if (res.status >= 500) return { id: backendId, status: 'down', warm: false, latencyMs };
	if (await noteFrontEndRefusal(backendId, res)) return { id: backendId, status: 'down', warm: false, latencyMs, unreachable: true };
	const warm = latencyMs <= WARM_LATENCY_MS;
	// A worker that publishes no health body is still routable: fail open on the
	// old "reachable means ok" rule rather than dropping a working lane.
	const body = res.status < 400 ? await res.json().catch(() => null) : null;
	if (!body || typeof body !== 'object') return { id: backendId, status: 'ok', warm, latencyMs };
	// A failed model load is terminal for this revision: every generation routed
	// here would come back failed.
	if (body.load_error) return { id: backendId, status: 'down', warm: false, latencyMs };
	// Field name varies by worker generation (Hunyuan3D: ready/pipeline_loaded,
	// TripoSG: model_loaded). Still-loading is reachable but never warm: the
	// caller widens its ETA by the lane's cold-start budget instead of promising
	// a fast turnaround the worker cannot deliver.
	const readiness = [body.ready, body.pipeline_loaded, body.model_loaded].find((v) => typeof v === 'boolean');
	if (readiness === false) return { id: backendId, status: 'ok', warm: false, latencyMs };
	return { id: backendId, status: 'ok', warm, latencyMs };
}

// Health snapshot for a set of candidate lane ids. Self-host lanes are probed
// (cooldown short-circuits the probe); other lanes are reported from cooldown
// state only. Cached per instance for SNAPSHOT_TTL_MS so a burst of generations
// shares one probe round and the hot path usually pays nothing.
//
// Returns { byId: { [id]: { status, warm, latencyMs? } }, statusMap: { [id]: status } }.
// `statusMap` is the shape resolveBackendIdWithHealth() consumes directly.
export async function laneHealthSnapshot(candidateIds = [], { force = false } = {}) {
	const ids = [...new Set(candidateIds)].filter((id) => BACKENDS[id]);
	if (!ids.length) return { byId: {}, statusMap: {} };

	if (!force && snapshotCache && Date.now() - snapshotCache.at < SNAPSHOT_TTL_MS) {
		// Serve cached entries; probe only ids we haven't seen this window.
		const missing = ids.filter((id) => !(id in snapshotCache.byId));
		if (!missing.length) return project(ids, snapshotCache.byId);
		const fresh = await probeMany(missing);
		snapshotCache = { at: snapshotCache.at, byId: { ...snapshotCache.byId, ...fresh } };
		return project(ids, snapshotCache.byId);
	}

	const byId = await probeMany(ids);
	snapshotCache = { at: Date.now(), byId };
	return project(ids, byId);
}

async function probeMany(ids) {
	// One shared cooldown read covers every candidate (the cache layer coalesces).
	const cooling = await providersInCooldown(ids.flatMap(laneBreakerKeys)).catch(() => new Map());
	const entries = await Promise.all(
		ids.map(async (id) => {
			// A cooled lane is authoritatively down — skip the probe entirely.
			if (laneBreakerKeys(id).some((key) => cooling.has(key))) return [id, { id, status: 'down', warm: false, cooled: true }];
			if (isSelfHostBackend(id)) return [id, await probeSelfHostLane(id)];
			// External free lane (NVIDIA/HF): no cheap warmth probe here (they have
			// their own breakers in the handler) — report unknown so the router never
			// blocks on it.
			return [id, { id, status: 'unknown', warm: false }];
		}),
	);
	return Object.fromEntries(entries);
}

function project(ids, byId) {
	const out = {};
	const statusMap = {};
	for (const id of ids) {
		const rec = byId[id] || { id, status: 'unknown', warm: false };
		out[id] = rec;
		statusMap[id] = rec.status;
	}
	return { byId: out, statusMap };
}

// Test hook — the snapshot is cached per instance; tests need a clean slate.
export function resetLaneHealthCache() {
	snapshotCache = null;
}
