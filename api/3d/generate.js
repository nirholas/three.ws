// POST /api/3d/generate  +  GET /api/3d/generate?job=<id>
//
// The FREE, agent-first front door to three.ws text→3D. An autonomous agent
// building a game, a scene, an NFT, or any visual can turn a text prompt into a
// real textured GLB in one call with a free three.ws API key and no wallet.
// Making a model needs an account (api/_lib/creator-account.js): send the key as
// `Authorization: Bearer <key>` (create one at /dashboard/api-keys). An
// anonymous POST answers 401 sign_in_required. Polling stays open. This is the
// magnet that funnels to paid Forge Pro (quality tiers) and Rigged Avatars.
//
// This route does NOT re-implement generation. It wraps the existing free draft
// lane (NVIDIA NIM TRELLIS → self-host TRELLIS/Hunyuan3D → HuggingFace Spaces)
// through the SAME /api/forge submit/poll pipeline the forge_free MCP tool and
// /api/v1/ai/text-to-3d already use (api/_mcp-studio/forge-client.js). Only the
// wire contract is new: a clean, minimal agent shape.
//
//   POST { prompt, format?:'glb' }
//     → 200 { status:'done',  glbUrl, viewerUrl, arUrl, creationId, ... }   (draft finished inline)
//     → 200 { status:'pending', job, poll, etaSeconds, retryAfter, creationId, ... }  (queued: poll below)
//
//   GET ?job=<id>&title=<prompt>   (title optional: labels the AR/viewer pages)
//     → 200 { status:'pending', retryAfter }                   (still generating: wait retryAfter s, then poll)
//     → 200 { status:'done',  glbUrl, viewerUrl, arUrl }       (GLB ready)
//     → 200 { status:'error', error }                          (upstream failed; free = no charge)
//     → 503 { error:'not_configured' }                         (no 3D lane here; polling can never finish)
//     → 404 { error:'job_not_found' }                          (never issued here, or expired)
//
// The full contract (every field, error code, header and limit) is in
// docs/3d-api.md and in the OpenAPI document at /api/3d/openapi.json.
//
// Every pending/queued response carries a `retryAfter` (seconds) poll-cadence hint
// (ETA-derived on submit, echoed on each poll) and sets the standard Retry-After
// header. A well-behaved agent that honors it stays under the poll flood-guard
// (limits.mcp3dStatus) instead of tripping its 429, and spares the shared free GPU
// lane needless status traffic. `creationId` is the stable forge creation handle
// for correlating logs, dedup, and referencing the generation across calls.
//
// arUrl is the device-aware AR launch (api/ar.js): opened on a phone it places
// the model in the caller's real room (Scene Viewer on Android, Quick Look on
// iOS); on desktop it falls back to the WebGL viewer. Same lane as /forge and
// /ar: surface it to end users as "place it in your room".
//
// Free = the draft/NIM tier only, and we say so honestly: single-subject prompts,
// ~draft-fidelity geometry, no rigging. Higher quality + rigging live behind the
// paid Forge (/api/x402/forge) and Rigged Avatars, linked in every response.

import { cors, wrap, json, readJson, rateLimited, setRateLimitHeaders } from '../_lib/http.js';
import { limits, clientIp } from '../_lib/rate-limit.js';
import { startForge, originFromReq, viewerUrl, arLaunchUrl } from '../_mcp-studio/forge-client.js';
import { requireCreator, forwardCreatorAuth, SIGN_IN_REQUIRED, SIGN_IN_URL, API_KEYS_URL } from '../_lib/creator-account.js';
import { territoryRelayHeaders } from '../_lib/forge-territory.js';
import { withForgeIdempotency } from '../_lib/forge-idempotency.js';

const PROMPT_MIN = 3; // the draft lane needs a subject to condition on
const PROMPT_MAX = 1000; // matches /api/forge's own prompt ceiling
const MAX_BODY_BYTES = 8_000;

// Every request field this endpoint reads. Anything else is refused by name: a
// caller who sends `tier: "high"` or `image_url` must learn the free lane does
// not take it, not receive a draft and believe the option applied.
export const REQUEST_FIELDS = Object.freeze(['prompt', 'format']);

// A forge job handle is either a signed f1.<b64url>.<b64url> token or a bare
// Replicate prediction id ([a-z0-9]{16,64}). Bound the poll param to that shape
// before forwarding: /api/forge does the authoritative validation, this just
// keeps obvious junk off the wire.
const JOB_HANDLE_RE = /^[A-Za-z0-9._-]{8,1024}$/;
// The structure of a signed forge token. One that has this structure and is
// still refused upstream was not signed by this deployment, or has expired.
const SIGNED_JOB_RE = /^f1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

// Response headers a browser on another origin needs to drive this API: the
// poll cadence, the free-lane budget, and whether an answer is a replay.
const EXPOSED_HEADERS =
	'retry-after, ratelimit-limit, ratelimit-remaining, ratelimit-reset, idempotent-replayed, www-authenticate';

// Every failure this endpoint writes: a stable machine code in `error`, one
// sentence a person can act on in `message`, never cached.
function fail(res, status, code, message, extra = {}) {
	return json(res, status, { error: code, message, ...extra }, { 'cache-control': 'no-store' });
}

// A throttle always carries the same wait in the Retry-After header and in the
// body, so a client reading either one backs off by the same amount.
function throttled(res, code, message, retryAfter, extra = {}) {
	const n = Math.round(Number(retryAfter));
	const wait = n > 0 ? n : 10;
	res.setHeader('retry-after', String(wait));
	return fail(res, 429, code, message, { retry_after: wait, ...extra });
}

const JOB_NOT_FOUND_MESSAGE =
	'No job with this id exists here, or it is no longer available. Start a new one with POST /api/3d/generate.';

// The upsell ladder every response carries: free draft here → paid Forge Pro
// quality tiers → rigged, animation-ready avatars. Not a paywall: a doorway.
const UPGRADE = Object.freeze({
	message:
		'This is the free draft tier (Microsoft TRELLIS, on NVIDIA NIM when available, otherwise on our own GPU worker): single-subject, draft-fidelity geometry, no rigging. ' +
		'For higher polygon budgets + PBR textures use paid Forge Pro; for animation-ready rigged characters use Rigged Avatars.',
	forgePro: '/api/x402/forge',
	riggedAvatars: '/api/forge?action=rig',
	docs: '/docs/3d-api',
});

// Derive a stable, opaque per-caller handle so the free-API lane stops writing
// anonymous rows into the forge_creations flywheel: its highest-growth surface.
// Two sources, in order of durability:
//   1) a caller-supplied stable id (x-forge-client, or x-agent-id for agent
//      frameworks): lets a repeat agent accrue a real, later-claimable body of
//      work under one handle, unifying with any direct /api/forge or SDK usage;
//   2) else the caller's own IP, so even fully anonymous traffic segments per
//      client instead of collapsing to a single 'anon' bucket.
// The raw value is forwarded only as x-forge-client (see startForge): forge
// salts+sha256s it into client_key, so nothing here reaches the DB in the clear,
// and the real IP never rides x-forwarded-for into forge's own per-IP limiter.
function pickHeader(req, name) {
	const raw = req.headers?.[name];
	const v = Array.isArray(raw) ? raw[0] : raw;
	return typeof v === 'string' ? v.trim() : '';
}
export function agentClientId(req, ip) {
	const supplied = pickHeader(req, 'x-forge-client') || pickHeader(req, 'x-agent-id');
	if (supplied) return supplied.slice(0, 200);
	return ip && ip !== '0.0.0.0' ? `ip:${ip}` : '';
}

// Recommended seconds a polling agent should wait between polls. Derived from the
// lane's ETA so a fast draft is polled promptly and a slow job sparingly: a
// well-behaved agent that honors this stays under the poll flood-guard
// (limits.mcp3dStatus) rather than tripping its 429, and the shared free GPU lane
// carries less status traffic. Bounded to [POLL_MIN_S, POLL_MAX_S]; falls back to
// the platform's own 3s cadence (forge-client DEFAULT_POLL_MS) when no ETA is known.
const POLL_MIN_S = 2;
const POLL_MAX_S = 10;
const POLL_DEFAULT_S = 3;
export function pollIntervalFromEta(etaSeconds) {
	if (!Number.isFinite(etaSeconds) || etaSeconds <= 0) return POLL_DEFAULT_S;
	return Math.max(POLL_MIN_S, Math.min(POLL_MAX_S, Math.round(etaSeconds / 4)));
}

// Shape a /api/forge draft-lane submit response into this route's agent contract.
// Pure + exported so the boundary is pinned in tests against real captured forge
// shapes (inline-done vs queued) without any network.
export function shapeSubmit(job, base, prompt) {
	const glbUrl = typeof job?.glb_url === 'string' ? job.glb_url : '';
	// forge stamps a durable creation handle on both the inline-done and queued
	// shapes; surface it so an agent can correlate, dedup, and reference the run.
	const creationId = typeof job?.creation_id === 'string' ? job.creation_id : null;
	if (job?.status === 'done' && glbUrl) {
		return {
			status: 'done',
			state: 'done',
			glbUrl,
			viewerUrl: viewerUrl(base, glbUrl),
			arUrl: arLaunchUrl(base, glbUrl, prompt),
			format: 'glb',
			tier: 'draft',
			free: true,
			...(creationId ? { creationId } : {}),
			upgrade: UPGRADE,
		};
	}
	const token = job?.job_id ?? null;
	// forge's queued response spreads its provenance, which carries the lane ETA;
	// turn it into a concrete poll-cadence hint (and echo the raw ETA for display).
	const etaSeconds = Number.isFinite(job?.eta_seconds) ? job.eta_seconds : null;
	// The poll URL carries the prompt as `title` so the eventual done response
	// labels the AR/viewer pages without the caller resending anything.
	const t =
		typeof prompt === 'string' && prompt.trim()
			? `&title=${encodeURIComponent(prompt.trim().slice(0, 80))}`
			: '';
	return {
		status: 'pending',
		state: pendingState(job?.status),
		job: token,
		poll: token ? `/api/3d/generate?job=${encodeURIComponent(token)}${t}` : null,
		retryAfter: pollIntervalFromEta(etaSeconds),
		...(etaSeconds != null ? { etaSeconds } : {}),
		...(creationId ? { creationId } : {}),
		format: 'glb',
		tier: 'draft',
		free: true,
		upgrade: UPGRADE,
	};
}

// `status` stays the three-value field every existing client branches on
// (pending | done | error). `state` adds the finer lifecycle an integrator can
// show: queued (waiting for a worker, possibly a cold boot) vs running.
function pendingState(upstreamStatus) {
	return upstreamStatus === 'queued' ? 'queued' : 'running';
}

// The timing facts /api/forge measures on a poll, renamed to this contract's
// camelCase. Each is present only when forge reported it: no lane reports a
// percentage, so none is invented here.
function timingFacts(data) {
	const n = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
	const elapsed = n(data?.elapsed_seconds);
	const remaining = n(data?.eta_remaining_seconds);
	const coldSeconds = n(data?.cold_start_seconds);
	return {
		...(elapsed != null ? { elapsedSeconds: elapsed } : {}),
		...(remaining != null ? { etaRemainingSeconds: remaining } : {}),
		...(data?.cold_start === true ? { coldStart: true } : {}),
		...(data?.cold_start === true && coldSeconds != null ? { coldStartSeconds: coldSeconds } : {}),
	};
}

// Shape a /api/forge poll response into { status:'pending'|'done'|'error', ... }.
// Pure + exported for the same reason as shapeSubmit.
export function shapePoll(data, base, jobId, title) {
	const glbUrl = typeof data?.glb_url === 'string' ? data.glb_url : '';
	const creationId = typeof data?.creation_id === 'string' ? data.creation_id : null;
	if (data?.status === 'done' && glbUrl) {
		return {
			status: 'done',
			state: 'done',
			job: jobId,
			glbUrl,
			viewerUrl: viewerUrl(base, glbUrl),
			arUrl: arLaunchUrl(base, glbUrl, title),
			format: 'glb',
			tier: 'draft',
			free: true,
			...(creationId ? { creationId } : {}),
			...timingFacts(data),
		};
	}
	if (data?.status === 'failed') {
		return {
			status: 'error',
			state: 'failed',
			job: jobId,
			// Free lane: an upstream failure costs the caller nothing, so say so and let
			// them simply retry. The message is already sanitized by /api/forge.
			error: data?.error || '3D generation hit a snag upstream, no charge; try again.',
			free: true,
			upgrade: UPGRADE,
		};
	}
	// queued / running / anything transient → still pending; keep the title on the
	// poll URL so it survives to the done response, and echo the poll-cadence hint
	// (ETA-derived when forge's poll shape carries one, else the default cadence).
	const etaSeconds = Number.isFinite(data?.eta_seconds) ? data.eta_seconds : null;
	const t =
		typeof title === 'string' && title.trim()
			? `&title=${encodeURIComponent(title.trim().slice(0, 80))}`
			: '';
	return {
		status: 'pending',
		state: pendingState(data?.status),
		job: jobId,
		poll: `/api/3d/generate?job=${encodeURIComponent(jobId)}${t}`,
		retryAfter: pollIntervalFromEta(etaSeconds),
		...(etaSeconds != null ? { etaSeconds } : {}),
		...timingFacts(data),
		...(creationId ? { creationId } : {}),
		free: true,
	};
}

// Map a startForge lane failure to an honest boundary response. A well-formed
// prompt must NEVER 500: every code has a designed status + actionable message.
// Lane wording is never relayed: /api/forge's unconfigured message names env
// vars, and a transport error carries socket addresses. The operator log keeps
// the raw detail; the caller gets a fixed sentence.
function failFromLane(res, err) {
	switch (err?.code) {
		case SIGN_IN_REQUIRED:
			res.setHeader('www-authenticate', 'Bearer realm="three.ws", error="invalid_token"');
			return fail(res, 401, SIGN_IN_REQUIRED, err.message || 'Sign in to make a 3D model. A three.ws account is free.', {
				sign_in_url: err.signInUrl || SIGN_IN_URL,
				api_keys_url: err.apiKeysUrl || API_KEYS_URL,
			});
		case 'not_configured':
			console.warn('[3d/generate] lane unconfigured:', err?.message);
			return fail(
				res,
				503,
				'not_configured',
				'Free text-to-3D is not available on this deployment right now. Try again later.',
			);
		case 'busy':
			// GPU lane saturated upstream: surface the wait the lane handed back.
			return throttled(
				res,
				'rate_limited',
				'The free 3D GPU lane is momentarily saturated. Try again after the Retry-After wait.',
				err.retryAfter || 10,
			);
		case 'timeout':
			res.setHeader('retry-after', '10');
			return fail(res, 503, 'lane_timeout', 'The 3D lane took too long to accept the job. Try again.', {
				retry_after: 10,
			});
		default:
			// Upstream provider blip: a free-lane failure, not a server fault. Answer
			// with a designed 502 (never a raw 500) so the agent can retry.
			console.warn('[3d/generate] lane start failed:', err?.code, err?.message);
			return fail(
				res,
				502,
				'generation_failed',
				'The 3D lane could not start this job. Nothing was charged; try again in a minute.',
			);
	}
}

// Read and check the request body. Returns `{ prompt }` or `{ refuse }`, where
// `refuse` is the [status, code, message, field] of the first problem found.
async function readRequest(req) {
	let body;
	try {
		body = await readJson(req, MAX_BODY_BYTES);
	} catch (err) {
		if (err?.status === 415) {
			return { refuse: [415, 'unsupported_media_type', 'Send the body as JSON with Content-Type: application/json.', null] };
		}
		if (err?.status === 413) {
			return { refuse: [413, 'payload_too_large', `The request body must be ${MAX_BODY_BYTES} bytes or fewer.`, 'body'] };
		}
		return { refuse: [400, 'bad_request', 'The request body is not valid JSON. Send { "prompt": "..." }.', 'body'] };
	}
	if (!body || typeof body !== 'object' || Array.isArray(body)) {
		return { refuse: [400, 'invalid_body', 'The request body must be a JSON object, e.g. { "prompt": "a small wooden chair" }.', 'body'] };
	}
	const unknown = Object.keys(body).find((k) => !REQUEST_FIELDS.includes(k));
	if (unknown) {
		return {
			refuse: [
				400,
				'unknown_field',
				`"${unknown.slice(0, 64)}" is not a field of this endpoint. Accepted fields: ${REQUEST_FIELDS.join(', ')}.`,
				unknown.slice(0, 64),
			],
		};
	}
	if (body.prompt == null) {
		return { refuse: [400, 'invalid_prompt', `"prompt" is required: describe one subject in ${PROMPT_MIN} to ${PROMPT_MAX} characters, e.g. "a small ceramic robot figurine".`, 'prompt'] };
	}
	if (typeof body.prompt !== 'string') {
		return { refuse: [400, 'invalid_prompt', `"prompt" must be a string of ${PROMPT_MIN} to ${PROMPT_MAX} characters.`, 'prompt'] };
	}
	const prompt = body.prompt.trim();
	if (prompt.length < PROMPT_MIN) {
		return { refuse: [400, 'invalid_prompt', `"prompt" must be at least ${PROMPT_MIN} characters: describe one subject, e.g. "a small ceramic robot figurine".`, 'prompt'] };
	}
	if (prompt.length > PROMPT_MAX) {
		return { refuse: [400, 'invalid_prompt', `"prompt" must be ${PROMPT_MAX} characters or fewer.`, 'prompt'] };
	}
	// Only GLB is offered on the free lane. Accept the default and an explicit
	// 'glb'; reject anything else plainly rather than silently ignoring it.
	if (body.format != null && (typeof body.format !== 'string' || body.format.toLowerCase() !== 'glb')) {
		return { refuse: [400, 'unsupported_format', 'The free lane returns GLB only. Omit "format" or pass "glb".', 'format'] };
	}
	return { prompt };
}

async function generate(req, res) {
	// Account first: before parsing, rate-limit spend or the self-call, so an
	// anonymous agent learns the one thing it can act on (get a free key).
	const who = await requireCreator(req, res, { action: 'make a 3D model' });
	if (!who) return;

	// A retried request with the same Idempotency-Key gets the first job back
	// instead of a second generation, scoped to this account (see
	// api/_lib/forge-idempotency.js for the replay, in-progress and reuse answers).
	return withForgeIdempotency(req, res, {
		scope: '3d-generate',
		caller: who.user?.id ? `user:${who.user.id}` : `platform:${clientIp(req)}`,
		run: () => submit(req, res, who),
	});
}

async function submit(req, res, who) {
	const ip = clientIp(req);
	const checked = await readRequest(req);
	if (checked.refuse) {
		const [status, code, message, field] = checked.refuse;
		return fail(res, status, code, message, field ? { field } : {});
	}
	const { prompt } = checked;

	// Per-account guard on the free GPU lane. Reuses the existing free-lane bucket
	// (mcp3d:generate:free): the SAME counter /api/forge draws from: so this is a
	// generous shared ceiling protecting one GPU allocation, and the check here
	// rejects a flood before the self-call round-trip. The GLOBAL concurrency guard
	// (HuggingFace slot lease + platform submit throttle) lives inside /api/forge and
	// is inherited automatically by routing through it: no new limiter invented.
	const rl = await limits.mcp3dGenerateFree(who.user?.id ? `user:${who.user.id}` : ip);
	if (!rl.success) {
		const message = 'Free 3D generation limit reached for this account. Try again after the Retry-After wait, or use paid Forge Pro.';
		return rateLimited(res, rl, message, { message, upgrade: UPGRADE });
	}
	setRateLimitHeaders(res, rl);

	const base = originFromReq(req);
	let job;
	try {
		// Pin the free draft lane: backend 'nvidia' tries NVIDIA NIM TRELLIS first and,
		// when NIM is cooling down or fails, /api/forge degrades to our own GPU TRELLIS
		// worker (job token prefix p:gcp), then HuggingFace Spaces. Image path, draft tier.
		// The 240s is the max time /api/forge may take to ACCEPT the job (vs the 90s
		// default), not a promise to wait for completion: GPU-worker lanes hand back a
		// queued handle within seconds, only blocking lanes (NIM, HF) finish inline, and
		// the HF queue + inference can legitimately run past 90s. Consumers of this endpoint poll anyway, so a
		// slower inline completion strictly beats aborting the self-call at 90s,
		// 503ing the caller, and finishing the GPU work for nobody (the 2026-07-18
		// lane_timeout window: every one of those 503s was exactly 90s old).
		job = await startForge(base, {
			prompt,
			backend: 'nvidia',
			path: 'image',
			tier: 'draft',
			submitTimeoutMs: 240_000,
			// Attribute the durable creation to this caller so the flywheel isn't
			// blind on the free lane (and a repeat agent can later claim its work).
			clientKey: agentClientId(req, ip),
			// The caller's own key or session, so /api/forge owns the model to
			// the same account and applies its own gate to the same person.
			auth: forwardCreatorAuth(req),
		});
	} catch (err) {
		return failFromLane(res, err);
	}

	return sendShaped(res, shapeSubmit(job, base, prompt));
}

// Emit a shaped response, attaching the standard Retry-After header whenever the
// body carries a poll-cadence hint so HTTP-aware clients honor it without parsing
// the JSON. Non-pending shapes (done/error) carry no retryAfter and pass through.
function sendShaped(res, shaped) {
	if (shaped?.status === 'pending' && shaped.retryAfter)
		res.setHeader('retry-after', String(shaped.retryAfter));
	return json(res, 200, shaped);
}

async function poll(req, res, jobId, title) {
	if (!JOB_HANDLE_RE.test(jobId)) {
		return fail(res, 400, 'invalid_job', 'Malformed job id. Pass the "job" value from the generate response.', {
			field: 'job',
		});
	}

	// Cheap, high-frequency poll: reuse the forge status limiter (per-instance,
	// flood-guard only) so a polling loop can't be turned into a hammer.
	const rl = await limits.mcp3dStatus(clientIp(req));
	if (!rl.success) {
		const message = 'Polling too fast. Wait for the Retry-After seconds, then poll again.';
		return rateLimited(res, rl, message, { message });
	}

	const base = originFromReq(req);
	let upstream;
	try {
		upstream = await fetch(`${base}/api/forge?job=${encodeURIComponent(jobId)}`, {
			// The poll can move a stalled job to another lane; the relay keeps that
			// lane inside what the caller's region allows (forge-territory.js).
			headers: { accept: 'application/json', ...territoryRelayHeaders(req) },
			signal: AbortSignal.timeout(15_000),
		});
	} catch {
		// A transient network blip on the self-call is not a job failure: tell the
		// caller it's still pending so its poll loop retries.
		return sendShaped(res, shapePoll({ status: 'running' }, base, jobId, title));
	}

	const data = await upstream.json().catch(() => ({}));
	const signed = SIGNED_JOB_RE.test(jobId);
	// A job this deployment never issued (or one that expired) answers one fixed
	// 404. Forge's own reasons (bad signature, expired token, which provider the
	// id would route to) stay on this side, so the answer does not help anyone
	// probe or forge handles.
	if (upstream.status === 404 || upstream.status === 410) {
		return fail(res, 404, 'job_not_found', JOB_NOT_FOUND_MESSAGE);
	}
	if (upstream.status === 400) {
		if (signed) return fail(res, 404, 'job_not_found', JOB_NOT_FOUND_MESSAGE);
		return fail(res, 400, 'invalid_job', 'Malformed job id. Pass the "job" value from the generate response.', {
			field: 'job',
		});
	}
	// A deployment that cannot serve this job AT ALL (the lane behind the handle is
	// unconfigured here) is not the transient blip the pending fallback below is
	// for: answering 'pending' would hand the agent a poll loop that can never
	// finish. Surface the same designed not_configured the submit path returns.
	// A bare id is not a handle this endpoint issues (every free-lane job is a
	// signed f1 token), so "unconfigured" there only means forge routed a random
	// string to a lane it has no key for: that is a job that does not exist.
	if (
		(upstream.status === 503 || upstream.status === 501) &&
		(data?.error === 'unconfigured' || data?.error === 'backend_unconfigured')
	) {
		if (!signed) return fail(res, 404, 'job_not_found', JOB_NOT_FOUND_MESSAGE);
		return fail(
			res,
			503,
			'not_configured',
			'The 3D lane that holds this job is not available on this deployment right now, so it cannot be polled here.',
		);
	}
	if (upstream.status === 429) {
		return throttled(
			res,
			'rate_limited',
			'Polling is rate-limited. Wait for the Retry-After seconds, then poll again.',
			Number(data?.retry_after) || 5,
		);
	}
	if (!upstream.ok) {
		// Upstream hiccup mid-poll: keep the job alive as pending so the loop retries.
		return sendShaped(res, shapePoll({ status: 'running' }, base, jobId, title));
	}

	return sendShaped(res, shapePoll(data, base, jobId, title));
}

// CORS is deliberate: this is a public developer API, so any origin may call it
// from a browser (ACAO *). Credentials are never shared with another origin: a
// wildcard origin forbids credentialed requests, so a third-party page cannot
// ride a visitor's three.ws cookie and must send its own API key as a bearer.
// No x402 payment headers are advertised: this endpoint is free.
export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,HEAD,POST,OPTIONS', origins: '*', payments: false })) return;
	res.setHeader('access-control-expose-headers', EXPOSED_HEADERS);

	if (req.method === 'POST') return generate(req, res);
	if (req.method !== 'GET' && req.method !== 'HEAD') {
		res.setHeader('allow', 'GET, HEAD, POST, OPTIONS');
		return fail(
			res,
			405,
			'method_not_allowed',
			'Use POST /api/3d/generate to start a model and GET /api/3d/generate?job=<id> to poll it.',
		);
	}

	const url = new URL(req.url, 'http://localhost');
	const jobId = (url.searchParams.get('job') || '').trim();
	if (!jobId) {
		return fail(res, 400, 'missing_job', 'Pass ?job=<id> to poll a generation, or POST { prompt } to start one.', {
			field: 'job',
		});
	}
	const title = (url.searchParams.get('title') || '').trim().slice(0, 120);
	return poll(req, res, jobId, title);
});

// A blocking free lane (NIM, HuggingFace) can finish inside the submit window,
// which startForge holds open for up to 240s. GPU-worker lanes answer with a
// queued handle in seconds instead, and the caller polls. Give the function headroom beyond that window so a
// slow draft returns done in one call instead of a gateway timeout.
export const config = { maxDuration: 300 };
