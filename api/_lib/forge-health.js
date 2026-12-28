// Live forge backend health — the truth behind the catalog's `configured` flag.
//
// `configured: true` only means "the env var exists". Two production outages
// hid behind it (a Replicate account throttle and a misrouted Hunyuan3D
// worker), so this module probes each platform backend's upstream with a
// cheap, zero-cost request and reports what a generation would actually hit.
//
// Statuses:
//   ok           — auth + quota gates passed; a generation should start.
//   degraded     — upstream is throttling (transient 429); retries may work.
//   down         — auth/billing failure or worker unreachable; will not work.
//   byok         — needs the caller's own key; probed at request time, not here.
//   unconfigured — required env absent on this deployment.
//
// Probes never spend vendor money: Replicate is probed with an invalid
// version (the 4xx arrives after the auth/quota gates), NVIDIA with a status
// lookup of a synthetic request id, GCP workers with a bare authenticated GET.
//
// Results are cached briefly per lambda instance so the UI and uptime checks
// can poll without hammering vendors.

import { BACKENDS, backendIsConfigured } from './forge-tiers.js';
import { forgeToolAvailability } from './forge-tool-availability.js';
import { isWorkerWarm } from './worker-warmth.js';
import { env } from './env.js';
import { isWorldRetired, WORLD_RETIRED_DETAIL } from './world-retirement.js';
import { getRedisBurn } from './redis-usage.js';
import { probeLlmHealth } from './llm-health.js';
import { readGenerationMetrics, readSubmitOutcomes } from './forge-events.js';
import { providersInCooldown, providerCooldownEntry } from './provider-health.js';
import { nimLastFailure } from './nvcf-lane-health.js';
import { handoverBudget, handoverCounts } from './forge-failover.js';
import { hfLaneCooling, laneCooldownKey, laneBreakerKeys, laneUnreachable, noteFrontEndRefusal } from './forge-lane-health.js';
import { freeLaneOutage, notePaidLaneProbe, spokenWait } from './forge-capacity.js';
import { describeImageLadder } from './image-rung-breaker.js';
import { describeBackground } from './forge-background-budget.js';
import { metricsByLane } from './forge-lane-ids.js';
import { freeForgeStatus } from './forge-free-status.js';

const PROBE_TIMEOUT_MS = 4_000;
const CACHE_TTL_MS = 60_000;

// A real, stable, cheap model — this pipeline's own default text→image model
// (see text-to-image.js DEFAULT_TXT2IMG_MODEL) — used to probe Replicate's
// actual billing/quota gate. See the long comment on probeReplicate() below
// for why a real model is required here (a fake version/model short-circuits
// on request-shape or version-lookup validation before billing is ever
// checked, hiding a real out-of-credit account behind a false "ok").
const REPLICATE_PROBE_MODEL_URL = 'https://api.replicate.com/v1/models/black-forest-labs/flux-schnell/predictions';
// The model the paid 3D lane really runs, asked only when the billing gate above
// answers a 5xx (see probeReplicate). Not the configured override: this one is
// known to require an image, so an empty input can never start a run.
const REPLICATE_TRELLIS_MODEL_URL = 'https://api.replicate.com/v1/models/firtoz/trellis';
const REPLICATE_PREDICTIONS_URL = 'https://api.replicate.com/v1/predictions';
const NVCF_STATUS_URL = 'https://api.nvcf.nvidia.com/v2/nvcf/pexec/status';
// Valid UUID shape that no real NVCF request will ever have — auth is checked
// before the id is resolved, so 404 proves the key works.
const NVCF_PROBE_ID = '00000000-0000-4000-8000-000000000000';
// Must match NIM_TRELLIS_COOLDOWN_KEY in api/forge.js — the flag its real
// generation path sets (markProviderCooldown) when an actual text→3D submit to
// the NVIDIA invoke endpoint fails. See probeNvidia() below for why this probe
// cross-checks it.
const NVIDIA_LANE_COOLDOWN_KEY = 'forge-nim-trellis';

function readEnv(name) {
	if (typeof process !== 'undefined' && process.env?.[name]) return process.env[name];
	return null;
}

function result(id, status, message, extra = {}) {
	return { id, status, message, ...extra };
}

// fetch with a hard timeout; resolves to the Response or null on network error.
async function probeFetch(url, options = {}) {
	try {
		return await fetch(url, { ...options, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
	} catch {
		return null;
	}
}

// Replicate (the `trellis` lane): an invalid-version prediction submit clears
// the auth and account-quota gates without creating billable work — a REAL
// model reference rejected on its input schema (422) means a real submit
// would have been accepted; that same rejection arrives instead as 402 when
// the account is out of credit, which is the signal this probe is for.
//
// Bug fixed 2026-07-08 (found live during a forge_free outage investigation):
// the previous probe posted `{ version: 'forge-health-probe-invalid-version' }`
// with NO `model`/`input` — Replicate's own request-shape validation ("input is
// required") rejects that with 422 BEFORE the billing/quota gate is ever
// reached, so a genuinely out-of-credit account still probed `ok`. Verified
// live against the real (currently out-of-credit) production token: the old
// probe body returned 422 "input is required"; the SAME token against a real
// model (`black-forest-labs/flux-schnell`, this pipeline's own default
// text→image model — see text-to-image.js DEFAULT_TXT2IMG_MODEL) with a
// deliberately-empty `input: {}` returned 402 "Insufficient credit" instantly,
// with no prediction id in the body — i.e. billing IS checked before input
// validation for a real model, and rejection there creates no billable work
// (confirmed: neither response contains a prediction id). So probing a real
// model with empty input reaches the actual gate this health check exists to
// verify, at zero cost either way.
//
// Since 2026-12-28 an account WITH credit gets HTTP 500 for that same empty
// input (9 of 9 tries on two machines, while a real flux-schnell image on the
// same key succeeded). Read as "down", it reported a funded account as broken
// and never cleared the credit trip. An empty account still answers 402 there,
// so a 5xx means the credit check passed and the model's own validation broke.
// To tell that from a Replicate outage, the probe then sends an empty input to
// the TRELLIS version the lane runs: 422 "images is required" is a pass and
// starts no run. That second question never runs alone: whether it checks
// credit before the input is unknown, so only the first can clear an account.
// Asking for a job that does not exist checks the key without starting anything.
async function probePollinations() {
	const id = 'pollinations';
	const key = readEnv('POLLINATIONS_API_KEY');
	if (!key) return result(id, 'unconfigured', 'POLLINATIONS_API_KEY is not set on this deployment.');
	const started = Date.now();
	const res = await probeFetch(`https://gen.pollinations.ai/v1/jobs/${'0'.repeat(64)}`, {
		headers: { authorization: `Bearer ${key}` },
	});
	const latency = Date.now() - started;
	if (!res) return result(id, 'down', 'Pollinations is unreachable.', { latency_ms: latency });
	if (res.status === 401 || res.status === 403) {
		return result(id, 'down', 'Pollinations rejected the platform key.', { http_status: res.status, latency_ms: latency });
	}
	if (res.status === 429) return result(id, 'degraded', 'Pollinations is limiting this key.', { http_status: res.status, latency_ms: latency });
	if (res.status >= 500) return result(id, 'down', `Pollinations returned HTTP ${res.status}.`, { http_status: res.status, latency_ms: latency });
	return result(id, 'ok', 'Pollinations accepted the key; about one model a minute.', { latency_ms: latency });
}

async function replicateRejectsEmptyTrellis(headers) {
	const model = await probeFetch(REPLICATE_TRELLIS_MODEL_URL, { headers });
	if (!model?.ok) return model;
	const version = (await model.json().catch(() => null))?.latest_version?.id;
	if (!version) return null;
	return probeFetch(REPLICATE_PREDICTIONS_URL, { method: 'POST', headers, body: JSON.stringify({ version, input: {} }) });
}

/**
 * `token` probes another account than this deployment's, and `record: false`
 * leaves the shared breaker alone: together they make the check read-only for
 * `npm run forge:env-audit`.
 */
export async function probeReplicate({ token = readEnv('REPLICATE_API_TOKEN'), record = true } = {}) {
	const id = 'trellis';
	if (!token) return result(id, 'unconfigured', 'REPLICATE_API_TOKEN is not set on this deployment.');
	const started = Date.now();
	const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
	let res = await probeFetch(REPLICATE_PROBE_MODEL_URL, { method: 'POST', headers, body: JSON.stringify({ input: {} }) });
	if (res?.status >= 500) {
		const second = await replicateRejectsEmptyTrellis(headers);
		// A 404 there means the model moved, which says nothing good about the lane.
		if (second && second.status >= 400 && second.status !== 404) res = second;
	}
	const latency = Date.now() - started;
	if (!res) return result(id, 'down', 'Replicate is unreachable.', { latency_ms: latency });
	// The probe's answer feeds the paid-lane breaker (forge-capacity.js): 401,
	// 402 or 403 takes the lane out of rotation before any person's request
	// finds out, and a passed probe returns a topped-up account to rotation at
	// once. Awaited so the rotation column of this same report reflects it.
	if (record) await notePaidLaneProbe(res.status).catch(() => {});
	if (res.status === 401 || res.status === 403) {
		return result(id, 'down', 'Replicate rejected the platform API token.', { http_status: res.status, latency_ms: latency });
	}
	if (res.status === 402) {
		return result(id, 'down', 'The Replicate account is out of credit.', { http_status: res.status, latency_ms: latency });
	}
	if (res.status === 429) {
		return result(id, 'degraded', 'Replicate is throttling this account — generations will be rejected until the quota clears (check billing).', { http_status: res.status, latency_ms: latency });
	}
	// 400/404/422 — the empty input was rejected on schema AFTER auth and
	// billing/quota, which is exactly what the probe wants to see.
	if (res.status >= 400 && res.status < 500) {
		return result(id, 'ok', 'Replicate accepted authentication; generations should start.', { latency_ms: latency });
	}
	return result(id, 'down', `Replicate returned an unexpected HTTP ${res.status}.`, { http_status: res.status, latency_ms: latency });
}

// NVIDIA NIM (the free `nvidia` lane): a status lookup of a synthetic request
// id authenticates without invoking the model — 404 proves the key is live.
async function probeNvidia() {
	const id = 'nvidia';
	const key = readEnv('NVIDIA_API_KEY');
	if (!key) return result(id, 'unconfigured', 'NVIDIA_API_KEY is not set on this deployment.');
	const started = Date.now();
	const res = await probeFetch(`${NVCF_STATUS_URL}/${NVCF_PROBE_ID}`, {
		headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
	});
	const latency = Date.now() - started;
	if (!res) return result(id, 'down', 'NVIDIA NIM is unreachable.', { latency_ms: latency });
	if (res.status === 401 || res.status === 403) {
		return result(id, 'down', 'NVIDIA rejected the platform API key.', { http_status: res.status, latency_ms: latency });
	}
	if (res.status === 429) {
		return result(id, 'degraded', 'NVIDIA NIM is throttling — the free lane may queue.', { http_status: res.status, latency_ms: latency });
	}
	// Auth passing only proves the key works — it says nothing about the actual
	// generate (invoke) endpoint, which is a separate NVCF route this cheap probe
	// deliberately never calls (probes here must never spend vendor money). Root
	// cause of a real incident (live 2026-07-08): the invoke endpoint was
	// returning 504 "errored" on every real submit while this status-lookup probe
	// stayed green the whole time, so `?health=1` reported the lane `ok` during a
	// full outage. Cross-check the SAME cooldown flag the real generation path
	// (api/forge.js runNvidiaTextLane) sets on a failed submit, so a currently
	// degraded invoke path shows up here too instead of only surfacing once a
	// caller's own request has already timed out.
	const cooling = await providersInCooldown([NVIDIA_LANE_COOLDOWN_KEY]).catch(() => new Map());
	// What the generate endpoint last answered, so the report names the fault and
	// not only that there was one.
	const last = await nimLastFailure();
	const failure = last ? { last_failure: last } : {};
	if (cooling.has(NVIDIA_LANE_COOLDOWN_KEY)) {
		return result(
			id,
			'degraded',
			'NVIDIA NIM authenticated, but a recent real generation failed and the free lane is cooling down — requests may fail over to a paid lane.',
			{ latency_ms: latency, ...failure },
		);
	}
	// 404 (synthetic id not found) or any 2xx means the key authenticated.
	return result(id, 'ok', 'NVIDIA NIM accepted authentication; the free lane is live.', { latency_ms: latency, ...failure });
}

// Hugging Face Spaces (the free `huggingface` image→3D lane): a whoami-v2
// lookup authenticates the token without touching a Space — no GPU, no queue,
// no billable work. 200 proves the token is live; 401/403 means a submit would
// be rejected. We can't cheaply probe Space queue depth, so an authenticated
// token reports ok with the honest caveat that queue waits vary.
const HF_WHOAMI_URL = 'https://huggingface.co/api/whoami-v2';

async function probeHuggingFace() {
	const id = 'huggingface';
	const token = readEnv('HF_TOKEN');
	if (!token) return result(id, 'unconfigured', 'HF_TOKEN is not set on this deployment.');
	const started = Date.now();
	const res = await probeFetch(HF_WHOAMI_URL, {
		headers: { authorization: `Bearer ${token}` },
	});
	const latency = Date.now() - started;
	if (!res) return result(id, 'down', 'Hugging Face is unreachable.', { latency_ms: latency });
	if (res.status === 401 || res.status === 403) {
		return result(id, 'down', 'Hugging Face rejected the platform token.', { http_status: res.status, latency_ms: latency });
	}
	if (res.status === 429) {
		return result(id, 'degraded', 'Hugging Face is rate-limiting — the free Spaces may queue.', { http_status: res.status, latency_ms: latency });
	}
	if (res.ok) {
		// whoami only proves the token. The Spaces behind the lane fail on their
		// own (GPU quota exhausted, Space errored) while the token stays valid, so
		// cross-check the pause the real generation path sets after a chain-wide
		// failure. Reported down, not degraded: the engine picker disables a down
		// lane and moves the user to a working one, which is the point.
		if (await hfLaneCooling()) {
			return result(
				id,
				'down',
				'Hugging Face accepted the token, but every free Space failed a real generation in the last few minutes; the lane is paused while they recover.',
				{ latency_ms: latency },
			);
		}
		// The lane's pause ends (to try again) long before a spent daily quota comes
		// back, so between the two it is in rotation on borrowed time: say so.
		const outage = await freeLaneOutage();
		if (outage?.usedUp) {
			return result(
				id,
				'degraded',
				`Hugging Face accepted the token, but the account's daily GPU time is used up for about ${spokenWait(outage.retryAfter)}; until then only the small anonymous allowance serves.`,
				{ latency_ms: latency, quota_resets_at: new Date(Date.now() + outage.retryAfter * 1000).toISOString() },
			);
		}
		return result(id, 'ok', 'Hugging Face accepted the token; the free Spaces lane is reachable (queue waits vary).', { latency_ms: latency });
	}
	return result(id, 'down', `Hugging Face returned an unexpected HTTP ${res.status}.`, { http_status: res.status, latency_ms: latency });
}

// Self-hosted Cloud Run workers (Hunyuan3D, TripoSG): an authenticated GET
// against the worker's own /health route.
//
// This probe used to GET the service ROOT and call anything under 500 "ok".
// That was wrong twice over. Routability is not readiness: every one of these
// workers binds its port and answers immediately, then loads multi-GiB weights
// in a background thread, so a worker whose model load has already FAILED
// (/health carries a populated load_error) still answered a root GET and still
// read green here: exactly the "misrouted Hunyuan3D worker" class of outage
// this module exists to catch. It was also pure noise: no worker serves the
// root, so each probe logged a 404 in the worker's own logs, once a minute,
// forever.
//
// /health is unauthenticated on these workers and reports the real state
// (ready / pipeline_loaded / model_loaded / load_error). The bearer header is
// still sent so the probe keeps working if a worker ever gates the route.
//
// Verdicts:
//   load_error populated        → down     (a generation cannot succeed)
//   ready/loaded flag is false  → degraded (up, weights still streaming in;
//                                           a submit queues until ready)
//   otherwise 2xx/3xx           → ok
// A 4xx means the worker is routable but exposes no health contract; that is
// still reachable, so it stays ok with the readiness caveat in the message.
// The exception is Google's front-end 404 (an HTML page, not the worker's JSON):
// the request never reached a container, so the lane is down and paused.
const unreachableMessage = (label) =>
	`This service cannot reach the ${label} worker: its URL answers with Google's front-end 404 (Cloud Run ingress is internal-only, or the service was removed).`;

function gcpWorkerProbe(id, urlEnv, labelOverride = null, altUrlEnv = null) {
	return async function probeGcpWorker() {
		const label = labelOverride || BACKENDS[id]?.label || id;
		// The address and key api/_providers/gcp.js calls: a tool's own CPU worker
		// first (texture-region), and a worker's own key before the shared one.
		const usedEnv = altUrlEnv && readEnv(altUrlEnv) ? altUrlEnv : urlEnv;
		const url = readEnv(usedEnv);
		const key = readEnv(usedEnv.replace(/_URL$/, '_KEY')) || readEnv('GCP_RECONSTRUCTION_KEY');
		if (!url || !key) {
			return result(id, 'unconfigured', `The ${label} worker is not configured on this deployment.`);
		}
		// A worker a probe already found unreachable (Google's front end refused
		// it) reads down, idle or not: zero instances there means nothing can
		// start one, not that the next job will.
		if (await laneUnreachable(id)) {
			return result(id, 'down', unreachableMessage(label));
		}
		// A sleeping worker is not probed: the GET would wake it and bill up to
		// 15 instance-minutes for nothing (see worker-warmth.js). A latched model
		// failure only exists on a running instance, and a real job that fails on
		// a fresh one still shows up in the lane cooldowns and generation metrics.
		if ((await isWorkerWarm(url)) === false) {
			return result(id, 'ok', `The ${label} worker is scaled to zero; the next job cold-starts it. Its /health is read while it is running, so this check never wakes it.`, { idle: true });
		}
		const started = Date.now();
		const res = await probeFetch(`${url.replace(/\/+$/, '')}/health`, {
			headers: { authorization: `Bearer ${key}` },
		});
		const latency = Date.now() - started;
		if (!res) return result(id, 'down', `The ${label} worker is unreachable.`, { latency_ms: latency });
		if (res.status >= 500) {
			return result(id, 'down', `The ${label} worker returned HTTP ${res.status}.`, { http_status: res.status, latency_ms: latency });
		}
		if (await noteFrontEndRefusal(id, res)) {
			return result(id, 'down', unreachableMessage(label), { http_status: res.status, latency_ms: latency });
		}
		if (res.status >= 400) {
			return result(id, 'ok', `The ${label} worker is reachable, but exposes no health contract.`, { http_status: res.status, latency_ms: latency });
		}
		const body = await res.json().catch(() => null);
		if (!body || typeof body !== 'object') {
			return result(id, 'ok', `The ${label} worker is reachable.`, { latency_ms: latency });
		}
		if (body.load_error) {
			return result(id, 'down', `The ${label} worker failed to load its model: ${body.load_error}`, { latency_ms: latency });
		}
		// Field name varies by worker generation: Hunyuan3D reports `ready` +
		// `pipeline_loaded`, TripoSG reports `model_loaded`. Read whichever the
		// worker actually publishes; a worker that publishes none is not held to
		// a readiness bar it never claimed.
		const readiness = [body.ready, body.pipeline_loaded, body.model_loaded].find((v) => typeof v === 'boolean');
		// The workers report the GPU they run on (torch.cuda.get_device_name), so
		// /nvidia can say which GPU type served a lane without a static fleet map.
		// They also name the checkpoint they serve (`model`), which is what /nvidia
		// shows as the lane's model id.
		const gpu = {
			...(typeof body.gpu_name === 'string' && body.gpu_name.trim() ? { gpu_name: body.gpu_name.trim().slice(0, 80) } : {}),
			...(typeof body.model === 'string' && body.model.trim() ? { worker_model: body.model.trim().slice(0, 80) } : {}),
		};
		if (readiness === false) {
			return result(id, 'degraded', `The ${label} worker is up but still loading its model; a generation will queue until it is ready.`, { latency_ms: latency, ...gpu });
		}
		return result(id, 'ok', `The ${label} worker is reachable.`, { latency_ms: latency, ...gpu });
	};
}

function byokResult(id) {
	const label = BACKENDS[id]?.label || id;
	return result(id, 'byok', `${label} uses your own API key — availability is checked when you generate.`);
}

const PROBES = {
	nvidia: probeNvidia,
	huggingface: probeHuggingFace,
	trellis: probeReplicate,
	pollinations: probePollinations,
	hunyuan3d: gcpWorkerProbe('hunyuan3d', 'GCP_HUNYUAN3D_URL'),
	triposg: gcpWorkerProbe('triposg', 'GCP_TRIPOSG_URL'),
	// The self-hosted TRELLIS worker is the DEFAULT image backend for the draft and
	// standard tiers, and it was the one platform lane with no live probe: it fell
	// through to the env-presence branch below and reported a flat "ok" whenever
	// MODEL_TRELLIS_URL happened to be set. That is exactly the blind spot this
	// report exists to close. On 2026-09-02 the worker latched a failed model load
	// and answered every job with "pipeline unavailable" for 12 hours while this
	// endpoint still called it healthy, so 70 of 219 generations went terminal with
	// nothing flagging it. It publishes the same /health contract the other GCP
	// workers do, load_error included, so the shared probe reads it as down.
	trellis_selfhost: gcpWorkerProbe('trellis_selfhost', 'MODEL_TRELLIS_URL'),
	// TRELLIS.2 is the default image lane for every tier. Same /health contract as
	// the other workers, so a latched model-load failure reads as down here too.
	trellis2: gcpWorkerProbe('trellis2', 'MODEL_TRELLIS2_URL'),
	// One Modly worker serves both Modly lanes, so both read the same /health.
	// The worker reports load_error per enabled model, so a latched bring-up
	// failure reads as down for both.
	modly: gcpWorkerProbe('modly', 'MODEL_MODLY_URL'),
	modly_hunyuan: gcpWorkerProbe('modly_hunyuan', 'MODEL_MODLY_URL'),
	// Pixal3D publishes the same /health contract (gpu_name and load_error
	// included), so it gets the live probe rather than the env-presence branch.
	pixal3d: gcpWorkerProbe('pixal3d', 'MODEL_PIXAL3D_URL'),
};

// The editing lanes: everything the result panel offers AFTER a mesh exists
// (remesh/retopo, stylize, segment, background removal, text-to-motion, auto-rig
// and region retexture). None of them were in this report, which is precisely
// how the retexture lane sat dead: `GCP_TEXTURE_URL` was never set on the
// service, /api/studio/retexture-region answered 501 to every caller, and the
// health endpoint said the forge was fine because it only ever looked at the
// generation backends. A tool the UI shows a button for is a lane a user can
// hit, so it is probed like any other upstream.
//
// They all speak the same worker contract the generation workers do (GET
// /health behind GCP_RECONSTRUCTION_KEY), so the shared probe reads them
// unchanged, including the load_error and readiness branches.
const EDITING_WORKERS = [
	{ id: 'remesh', env: 'GCP_REMESH_URL', label: 'Remesh / retopology' },
	{ id: 'lato2', env: 'MODEL_LATO2_URL', label: 'Artist-mesh retopology' },
	{ id: 'stylize', env: 'GCP_STYLIZE_URL', label: 'Stylize' },
	{ id: 'segment', env: 'GCP_SEGMENT_URL', label: 'Segment' },
	{ id: 'rembg', env: 'GCP_REMBG_URL', label: 'Background removal' },
	{ id: 'text2motion', env: 'GCP_TEXT2MOTION_URL', label: 'Text to motion' },
	{ id: 'rig', env: 'GCP_UNIRIG_URL', label: 'Auto-rig' },
	{ id: 'texture', env: 'GCP_TEXTURE_URL', altEnv: 'GCP_TEXTURE_REGION_URL', label: 'Retexture' },
];

async function probeEditingLanes() {
	const entries = await Promise.all(
		EDITING_WORKERS.map((w) => gcpWorkerProbe(w.id, w.env, w.label, w.altEnv)()),
	);
	// A tool with no worker can still run on its free Space (auto-rig, retopology).
	// The catalog offers those, so this report must not call them unconfigured.
	const tools = forgeToolAvailability();
	return Object.fromEntries(
		entries.map((e) => {
			if (e.status !== 'unconfigured' || !tools[e.id]?.available) return [e.id, e];
			return [e.id, { ...e, status: 'ok', message: 'No worker of its own; served by a hosted fallback lane.', served_by: 'fallback' }];
		}),
	);
}

// The distributed rate-limiter store gates every paid lane: when Redis is
// unreachable (or the Upstash account is over quota) the cost-protecting
// limiters fail closed and ALL standard/high/image generations 429 — while
// every backend above still reports ok. A June 2026 outage hid exactly there,
// so the store is probed like any other upstream: one PING over the same REST
// credentials the limiter uses.
async function probeLimiterStore() {
	const id = 'limiter';
	const url = env.UPSTASH_REDIS_REST_URL;
	const token = env.UPSTASH_REDIS_REST_TOKEN;
	const isProduction = env.NODE_ENV === 'production';
	if (!url || !token) {
		return isProduction
			? result(id, 'down', 'The rate-limiter store is unconfigured — paid generation lanes fail closed (every non-draft submit is denied).')
			: result(id, 'ok', 'No Redis configured; the permissive in-memory limiter is active outside production.');
	}
	const started = Date.now();
	const res = await probeFetch(url, {
		method: 'POST',
		headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
		body: JSON.stringify(['PING']),
	});
	const latency = Date.now() - started;
	if (!res) return result(id, 'down', 'The rate-limiter store is unreachable — paid generation lanes fail closed.', { latency_ms: latency });
	let body = null;
	try {
		body = await res.json();
	} catch {
		// fall through — a non-JSON body is judged by status code below
	}
	if (res.ok && body?.result === 'PONG') {
		return result(id, 'ok', 'The rate-limiter store answered PING; paid lanes are open.', { latency_ms: latency });
	}
	const detail = body?.error || `HTTP ${res.status}`;
	return result(id, 'down', `The rate-limiter store rejected commands (${detail}) — paid generation lanes fail closed.`, { http_status: res.status, latency_ms: latency });
}

// world.three.ws (Hyperfy multiplayer world) is a separate Cloud Run service,
// but a forge user who generates an avatar wants to walk it into the world — so
// the forge health report surfaces the world too. Two real outage modes:
// unprotected (every visitor can delete the scene) and a missing blueprint
// asset (the scene crashes on join — the 2026-06-12 void-fall). The patched
// /status enumerates blueprint assets with absolute URLs; we HEAD a bounded
// sample so this probe stays as cheap as the others.
const WORLD_STATUS_URL =
	(env.WORLD_URL ? env.WORLD_URL.replace(/\/+$/, '') : 'https://world.three.ws') + '/status';
const WORLD_ASSET_SAMPLE = 12;

async function probeWorld() {
	const id = 'world';
	if (await isWorldRetired()) return result(id, 'retired', WORLD_RETIRED_DETAIL);
	const started = Date.now();
	const res = await probeFetch(WORLD_STATUS_URL, {
		headers: { accept: 'application/json', 'user-agent': 'threews-forge-health/1.0' },
	});
	const latency = Date.now() - started;
	if (!res) return result(id, 'down', 'world.three.ws is unreachable.', { latency_ms: latency });
	if (!res.ok) {
		return result(id, 'down', `world.three.ws /status returned HTTP ${res.status}.`, { http_status: res.status, latency_ms: latency });
	}
	let status = null;
	try {
		status = await res.json();
	} catch {
		return result(id, 'down', 'world.three.ws /status returned an unparseable body.', { latency_ms: latency });
	}
	const isProtected = status?.protected === true;
	const blueprints = Array.isArray(status?.blueprints) ? status.blueprints : [];
	const assetUrls = blueprints
		.map((b) => b?.assetUrl)
		.filter((u) => typeof u === 'string' && /^https?:\/\//.test(u))
		.slice(0, WORLD_ASSET_SAMPLE);
	const heads = await Promise.all(
		assetUrls.map((u) => probeFetch(u, { method: 'HEAD', redirect: 'follow' })),
	);
	const missing = heads.filter((h) => !h || !h.ok).length;
	const extra = { protected: isProtected, blueprint_count: blueprints.length, latency_ms: latency };
	if (missing > 0) {
		return result(id, 'down', `${missing} blueprint asset(s) are missing — the scene will crash on join.`, extra);
	}
	if (!isProtected) {
		return result(id, 'degraded', 'The world is unprotected — ADMIN_CODE is unset, so every visitor has build rights.', extra);
	}
	return result(id, 'ok', 'The world is protected and all sampled blueprint assets are present.', extra);
}

let cache = null; // { at: epoch-ms, payload }

// Probe every backend in the registry, in parallel, with per-instance caching.
// Whether real generation outcomes say the forge is broken, independent of what
// the upstream probes report. Two signals, each over a meaningful sample (20 or
// more), below which a rate is too noisy to act on:
//   lane        the job success rate (jobs that reached a 3D lane) under 75%
//   end_to_end  the share of accepted requests that became a model under 75%.
//               Requests that died before a job existed pull this down while
//               the lane rate stays green; that gap is the outage it catches.
export function generationVerdict(metrics, preJob) {
	const lane = Boolean(
		metrics && metrics.total >= 20 && metrics.success_rate != null && metrics.success_rate < 0.75,
	);
	const day = preJob?.last_24h;
	const endToEnd = Boolean(
		day && day.accepted >= 20 && day.end_to_end_success_rate != null && day.end_to_end_success_rate < 0.75,
	);
	return { unhealthy: lane || endToEnd, lane, end_to_end: endToEnd };
}

// What the overall `status` means. Served in every payload as
// `status_definitions`, so a reader never has to guess.
export const HEALTH_STATUS_DEFINITIONS = Object.freeze({
	ok: 'Every configured platform 3D lane, editing lane, the limiter store, the LLM chain and the world answered healthy; no platform lane is cooling; no configured text-to-image rung is open; and real outcomes over the last 24 hours are at or above 75% (once there are at least 20 of them). reasons is empty.',
	degraded: 'A model can still be made: at least one platform 3D lane is configured, answering and in rotation. But some component is failing, throttled or cooling, or real outcomes are under 75%. reasons lists every cause.',
	down: 'No platform 3D lane (bring-your-own-key lanes aside) is configured, answering and in rotation, so a generation cannot start. reasons names each lane and why it is out.',
});

const OUTCOME_BAR = 0.75;
const pct = (x) => `${Math.round(x * 1000) / 10}%`;

// The pure verdict over everything probeForgeHealth gathered. Returns
// { status, reasons }; each reason is { component, status, evidence } with the
// status that component contributes. A non-ok status always has at least one
// reason (tests/api/forge-health-reasons.test.js holds it to that).
export function healthVerdict({ backends = {}, editing = {}, limiter, llm, world, redis, metrics, preJob, imageLadder } = {}) {
	const reasons = [];
	const add = (component, evidence, status = 'degraded') => reasons.push({ component, status, evidence });

	const platform = Object.values(backends).filter((b) => b && b.rotation !== 'byok' && b.status !== 'byok');
	const usable = platform.filter((b) => b.rotation === 'in_rotation' && (b.status === 'ok' || b.status === 'degraded'));
	for (const b of platform) {
		if (b.rotation === 'disabled' || b.status === 'unconfigured') continue;
		if (b.rotation === 'cooling') {
			const until = b.cooling_until ? ` until ${b.cooling_until}` : '';
			add(`lane:${b.id}`, `cooling (cause: ${b.cooling_reason || 'a recent failure'})${until}, so the router skips it; probe says ${b.status}: ${b.message}`);
		} else if (b.status === 'down' || b.status === 'degraded') {
			add(`lane:${b.id}`, `probe says ${b.status}: ${b.message}`);
		}
	}
	for (const e of Object.values(editing)) {
		if (e && (e.status === 'down' || e.status === 'degraded')) add(`editing:${e.id}`, `probe says ${e.status}: ${e.message}`);
	}
	if (limiter && (limiter.status === 'down' || limiter.status === 'degraded')) add('limiter', limiter.message);
	if (llm && (llm.overall === 'down' || llm.overall === 'degraded')) {
		// Only providers that were asked and failed. A provider the deployment
		// cannot reach by design (no credentials, or a key held by owner rule)
		// carries its own status and is not a failure.
		const failing = Object.entries(llm)
			.filter(([k, v]) => k !== 'overall' && v && v.status === 'error')
			.map(([k, v]) => `${k}: ${v.error || v.status}`);
		add('llm', `${llm.overall === 'down' ? 'every configured LLM provider failed' : 'some LLM providers failed'} (${failing.join('; ') || 'no detail'})`);
	}
	if (world && (world.status === 'down' || world.status === 'degraded')) add('world', world.message);
	if (redis?.status === 'critical') add('redis_budget', `Redis is on course to use ${redis.percentUsed}% of its daily command budget; the limiters fail closed when it runs out`);

	const verdict = generationVerdict(metrics, preJob);
	if (verdict.lane) {
		add('outcomes:jobs', `${pct(metrics.success_rate)} of ${metrics.total} jobs that reached a 3D lane in the last 24 hours succeeded (bar ${pct(OUTCOME_BAR)}, at least 20 jobs)`);
	}
	if (verdict.end_to_end) {
		const day = preJob.last_24h;
		const top = (day.by_cause || [])[0];
		const cause = top ? `; top cause before a job existed: ${top.stage}/${top.cause} (${top.count})` : '';
		add('outcomes:end_to_end', `${pct(day.end_to_end_success_rate)} of ${day.accepted} accepted requests in the last 24 hours became a model (bar ${pct(OUTCOME_BAR)}); ${day.failed_before_job ?? 'an unknown number'} ended before a job existed${cause}`);
	}

	if (Array.isArray(imageLadder)) {
		const configured = imageLadder.filter((r) => r.configured);
		const open = configured.filter((r) => r.state === 'open');
		for (const r of open) {
			const why = [r.last_failure_class, r.last_failure_status].filter((x) => x != null).join(' ');
			add(`image_rung:${r.rung}`, `breaker open after ${why || 'repeated failures'}${r.retry_at ? `, retried after ${r.retry_at}` : ''}`);
		}
		if (configured.length > 0 && open.length === configured.length) {
			add('image_ladder', `every configured text-to-image rung (${configured.map((r) => r.rung).join(', ')}) is open, so a text prompt cannot get its reference image; photo uploads still work`);
		}
	}

	if (usable.length === 0) {
		const out = platform.map((b) => `${b.id} (${b.rotation === 'disabled' || b.status === 'unconfigured' ? 'not configured' : b.rotation === 'cooling' ? 'cooling' : b.status})`);
		add('lanes', `no platform 3D lane is configured, answering and in rotation: ${out.join(', ') || 'none registered'}`, 'down');
		return { status: 'down', reasons };
	}
	return { status: reasons.length > 0 ? 'degraded' : 'ok', reasons };
}

export async function probeForgeHealth({ force = false } = {}) {
	if (!force && cache && Date.now() - cache.at < CACHE_TTL_MS) {
		return { ...cache.payload, cached: true, cache_age_s: Math.round((Date.now() - cache.at) / 1000) };
	}

	const [entries, editing, limiter, llm, world, redis, metrics, preJob, imageLadder] = await Promise.all([
		Promise.all(
			Object.values(BACKENDS).map(async (b) => {
				if (b.byok) return byokResult(b.id);
				const probe = PROBES[b.id];
				if (!probe) {
					// A platform backend with no live probe falls back to env presence —
					// weaker, but never silently absent from the report.
					return backendIsConfigured(b.id)
						? result(b.id, 'ok', 'Configured (env-presence check only).')
						: result(b.id, 'unconfigured', 'Required environment is not set on this deployment.');
				}
				return probe();
			}),
		),
		// Every post-generation tool lane, probed live rather than assumed.
		probeEditingLanes(),
		probeLimiterStore(),
		// LLM providers gate every AI-driven generation surface (prompt rewriting,
		// agent responses). A dead provider chain degrades the product the same way
		// a dead 3D backend does, so it folds into the same overall verdict.
		probeLlmHealth(),
		// The multiplayer world is downstream of the forge (generate → walk it in),
		// so a down/unprotected world degrades the overall verdict too.
		probeWorld(),
		// Quota-burn reading for the SAME store probeLimiterStore() pings. That
		// probe answers "is Redis reachable?"; this answers "is Redis about to run
		// out of quota?" — the slow failure that took the platform down in June
		// 2026 while every reachability check still read green.
		getRedisBurn(),
		// Real generation outcomes over the last 24h (success rate, latency, per-backend
		// load) from the rolling counters forge-events.js writes. This is what a probe
		// can't tell you: the upstream can authenticate fine while real user generations
		// are quietly failing. Null when Redis is absent — the block is then omitted
		// rather than shown as a misleading all-zero outage.
		readGenerationMetrics().catch(() => null),
		// Every generation POST by how it ended, including the ones that ended
		// before a job existed (a limiter, the reference image, a lane refusing the
		// submit). The metrics block above cannot see those: it counts jobs. Null
		// when Redis is absent, and then omitted like metrics.
		readSubmitOutcomes().catch(() => null),
		// Rung health of the text-to-image ladder a text prompt climbs before any
		// 3D lane sees a job. Read from the breaker records only, no provider call.
		// A text prompt that dies here never becomes a job, so this is the part of
		// the pre-job picture that exists even when the submit counters do not.
		describeImageLadder().catch(() => null),
	]);

	// Whether the router will use each lane right now, read from the same shared
	// cooldown flags the failover path writes. Read-only annotation.
	const platformIds = entries.filter((e) => !BACKENDS[e.id]?.byok).map((e) => e.id);
	// Every breaker a lane answers to: its lane key, plus the NIM breaker for the
	// hosted NVIDIA lane (laneBreakerKeys), which the router reads the same way.
	const breakerCooling = await providersInCooldown(platformIds.flatMap(laneBreakerKeys)).catch(() => new Map());
	const coolingKeyOf = (id) => laneBreakerKeys(id).find((key) => breakerCooling.has(key)) || null;
	const laneCooling = new Map(
		platformIds.filter((id) => coolingKeyOf(id)).map((id) => [laneCooldownKey(id), breakerCooling.get(coolingKeyOf(id))]),
	);
	// For a cooling lane: why it was cooled ('health' for a 5xx, timeout or
	// refusal, 'auth' for a rejected key or an empty account) and when it
	// rejoins rotation. With several breakers set, the one that ends last.
	const coolingEntries = new Map(
		await Promise.all(
			platformIds
				.filter((id) => coolingKeyOf(id))
				.map(async (id) => {
					const found = await Promise.all(laneBreakerKeys(id).filter((key) => breakerCooling.has(key)).map((key) => providerCooldownEntry(key)));
					const latest = found.filter(Boolean).sort((a, b) => b.until - a.until)[0] || null;
					return [id, latest];
				}),
		),
	);
	const backends = Object.fromEntries(
		entries.map((e) => {
			if (BACKENDS[e.id]?.byok) return [e.id, { ...e, rotation: 'byok', rotation_reason: 'Runs only on the user\'s own key, never in automatic rotation.' }];
			if (!backendIsConfigured(e.id)) {
				return [e.id, { ...e, rotation: 'disabled', rotation_reason: 'Required environment is not set on this deployment, so the lane is skipped without a network call.' }];
			}
			if (laneCooling.has(laneCooldownKey(e.id))) {
				const entry = coolingEntries.get(e.id);
				return [
					e.id,
					{
						...e,
						rotation: 'cooling',
						rotation_reason: 'Skipped after a recent failure; it is retried when the cooldown window ends.',
						cooling_reason: entry?.reason || laneCooling.get(laneCooldownKey(e.id)),
						...(entry ? { cooling_until: new Date(entry.until).toISOString() } : {}),
					},
				];
			}
			return [e.id, { ...e, rotation: 'in_rotation', rotation_reason: 'Configured and not cooling.' }];
		}),
	);
	// One verdict over every component; see HEALTH_STATUS_DEFINITIONS. A down
	// world, a degraded LLM chain or a critical Redis burn degrade the overall
	// status but never make it 'down': that is reserved for "no platform lane
	// can take a job".
	const { status: overall, reasons } = healthVerdict({ backends, editing, limiter, llm, world, redis, metrics, preJob, imageLadder });
	// Whether background generation (showcase seeds, the seed judge) runs, is
	// switched off, or is yielding to people right now, and how much of this
	// hour's background share it has used. Informational: background work
	// yielding is the system working, so it never moves the verdict.
	const background = await describeBackground({ imageLadder }).catch(() => null);
	const unavailable = [
		...(metrics ? [] : ['metrics']),
		...(preJob ? [] : ['pre_job']),
		...(imageLadder ? [] : ['image_ladder']),
		...(background ? [] : ['background']),
	];

	// How many mid-job handovers each platform lane may take per window, and how
	// many it took (this hour and the previous one; counts are null without
	// Redis). A lane past its budget is skipped for handovers so one bad hour on
	// the main lane cannot flood a small fallback. Read-only.
	const handover = {
		window_s: handoverBudget(platformIds[0]).windowS,
		budget: Object.fromEntries(platformIds.map((id) => [id, { limit: handoverBudget(id).limit }])),
		counts: await handoverCounts().catch(() => null),
	};

	const payload = {
		status: overall,
		reasons,
		status_definitions: HEALTH_STATUS_DEFINITIONS,
		generated_at: new Date().toISOString(),
		cache_ttl_s: CACHE_TTL_MS / 1000,
		// Reads that failed or have no store on this deployment. Their blocks are
		// omitted rather than shown as zeros.
		unavailable,
		backends,
		handover,
		editing,
		limiter,
		llm,
		world,
		redis,
		// Live generation outcomes (omitted when Redis is absent).
		// by_lane re-keys by_backend with lane ids (nvidia is trellis_nvcf, gcp is
		// avatar_reconstruction); by_backend keeps the stored keys.
		...(metrics ? { metrics: { ...metrics, by_lane: metricsByLane(metrics.by_backend) } } : {}),
		// Generation requests by how they ended, last hour and last 24h, with the
		// pre-job endings broken down by stage, cause and provider (omitted when
		// Redis is absent). See docs/ops/forge-error-triage.md.
		...(preJob ? { pre_job: preJob } : {}),
		...(imageLadder ? { image_ladder: imageLadder } : {}),
		// on, off (FORGE_BACKGROUND=off) or yielding, with the reasons and the
		// hourly budget. See docs/ops/forge-protected-lanes.md.
		...(background ? { background } : {}),
	};
	// The visitor's version of all this: is free generation up, and what to do.
	payload.free = freeForgeStatus(payload, { origin: env.APP_ORIGIN });
	cache = { at: Date.now(), payload };
	return { ...payload, cached: false, cache_age_s: 0 };
}

// Test hook — health is cached per lambda instance; tests need a clean slate.
// One lane's live probe, uncached: the same check ?health=1 runs, for callers
// that record lane health on their own schedule (api/cron/nvidia-lane-probes.js).
// Unknown ids resolve to null rather than a fabricated verdict.
export async function probeForgeLane(id) {
	const probe = PROBES[id];
	return probe ? probe() : null;
}

export function resetForgeHealthCache() {
	cache = null;
}
