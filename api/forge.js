/**
 * Forge: browser-facing text/image → 3D model generator + auto-rigger.
 *
 *   POST /api/forge   { prompt, aspect_ratio?, path?, tier?, backend? }  → text→3D
 *   POST /api/forge   { image_urls[], prompt?, path?, tier?, backend? }  → image→3D
 *   POST /api/forge   { image_urls[sketch], prompt, path: 'sketch' }     → sketch→3D
 *   POST /api/forge?action=rig  { glb_url }                              → auto-rig
 *   Both POSTs honour an `Idempotency-Key` header (_lib/forge-idempotency.js).
 *   GET  /api/forge?job=<id>                                             → poll a job
 *   GET  /api/forge?catalog                                              → tier/backend/cost matrix
 *   GET  /api/forge?territory                                            → engines this visitor's region excludes
 *
 * Two request axes select how a mesh is produced (see api/_lib/forge-tiers.js):
 *   • path : "image" (image-intermediate: text→image→mesh via FLUX + TRELLIS,
 *             the fast default; or Hunyuan3D self-host), "geometry" (geometry-
 *             first: native text→mesh / image→mesh via Meshy or Tripo, no
 *             synthesized intermediate view, higher geometric ceiling), or
 *             "sketch" (a drawing + a prompt naming it → TripoSG-scribble,
 *             self-host; untextured geometry).
 *   • tier : draft | standard | high: the target polygon budget + texture
 *             richness. The high tier yields a visibly denser mesh.
 * Every job result reports the path + tier + backend that produced it.
 *
 * The geometry providers are BYOK: the caller supplies their own Meshy/Tripo key
 * (request header `x-forge-provider-key`, or the signed-in user's stored key).
 * Without one, the geometry path returns a designed `needs_key` state.
 *
 * Optional output controls (every field off by default, see
 * api/_lib/forge-options.js: an old request that never sends any of these
 * behaves exactly as before):
 *   • seed             : integer, reproducible generation on lanes that expose one.
 *   • output_format     : "glb" (default) | "glb-draco" | "glb-meshopt": a real
 *     post-generation @gltf-transform compression pass (api/_lib/glb-compress.js).
 *   • texture_size / target_polycount: poly-aware backends only (Hunyuan3D,
 *     Meshy, Tripo, Rodin, TripoSG); ignored (never 422s) on TRELLIS.
 *   • director: false  : SKIPS the IBM Granite "art director" prompt rewrite
 *     that otherwise runs before a text prompt synthesizes its reference image
 *     (the same director the free MCP tools use). On by default, because it
 *     fails soft to the raw prompt and rides the free-first LLM chain, so it
 *     can only help. Documented at /docs/3d-api.
 *   • force_regenerate: true: skip the result cache read for this call (the
 *     cache still gets refreshed with the new result).
 * A finished generation's metadata carries `quality` (api/_lib/glb-quality.js
 *: valid/flag/score/reasons) and, when compression was requested,
 * `compression` (mode + before/after byte counts). A flagged degenerate/low
 * result is retried once automatically on the lanes that complete inline
 * within one request (free NVIDIA NIM, HuggingFace Spaces, BYOK-sync).
 * Identical text→3D requests on a platform-keyed (never BYOK), non-high-tier
 * lane are served from a short-lived result cache (api/_lib/forge-cache.js)
 * instead of re-running the GPU pipeline; the response carries `cached: true`.
 *
 * Every POST needs an account (a session cookie, an API key or OAuth bearer) or
 * a platform job's seed token, and answers 401 `sign_in_required` otherwise (see
 * api/_lib/creator-account.js). Polling a job, the catalog and health stay open.
 * This is the twin of the 3D Studio MCP server (api/mcp-3d.js).
 * No mock paths: if a selected backend isn't configured the endpoint returns a
 * clean 503/501 and the page renders a designed state, it never fabricates a
 * model.
 */

import { recordConversion } from './_lib/campaign-ledger.js';
import { randomUUID } from 'node:crypto';
import { cors, json as sendJson, method, readJson, wrap, rateLimited, setRateLimitHeaders, AIRTABLE_BLOCKS_ORIGIN, DESIGN_APP_ORIGINS } from './_lib/http.js';
import { withManageToken } from './_lib/forge-manage-token.js';
import { limits, clientIp, refundUnlessServed, refundIfTurnedAway } from './_lib/rate-limit.js';
import {
	noteGenerationCharge,
	bindChargeToJob,
	settleChargeWrites,
	refundFailedGeneration,
} from './_lib/forge-charge-ledger.js';
import { preflightRig, refundFailedRigJob } from './_lib/rig-preflight.js';
import { admitWorldForge, parseWorldId } from './_lib/forge-world-limits.js';
import { forgeCallerKey, withForgeIdempotency } from './_lib/forge-idempotency.js';
import { actingForOf, chargeSubjectGeneration, refundSubjectGeneration, subjectQuotaExceeded } from './_lib/acting-for.js';
import { textToImage, synthesizeTurnaroundViews } from './_mcp3d/text-to-image.js';
import { createRegenProvider } from './_providers/replicate.js';
import { createRegenProvider as createGcpProvider } from './_providers/gcp.js';
import { createHfToolProvider, isHfToolJob } from './_providers/hf-tools.js';
import { BYOK_PROVIDER_FACTORIES } from './_providers/byok-registry.js';
import { tripoModelVersion } from './_providers/tripo.js';
import {
	PATHS,
	DEFAULT_PATH,
	TIER_IDS,
	DEFAULT_TIER,
	BACKENDS,
	resolveTier,
	resolveBackendId,
	resolveBackendIdWithHealth,
	freeLaneCandidates,
	classifyForgeSubject,
	isSelfHostBackend,
	coldStartSecondsFor,
	estimateEtaSeconds,
	estimateCredits,
	preferFreeReconstruct,
	paidFirst,
	backendIsConfigured,
	laneAfterHfFailure,
	backendAcceptsInlineViews,
	buildCatalog,
	selfhostQualityForTier,
	MODLY_LANES,
	isSelfHostImageLane,
	selfHostLaneName,
	nextSelfHostImageLane,
	poseControlFor,
	DEFAULT_BACKEND_FOR_PATH,
} from './_lib/forge-tiers.js';
import {
	laneHealthSnapshot,
	markLaneUnhealthy,
	coolLaneAfterSubmitFailure,
	hfLaneCooling,
	laneUnreachable,
	UNREACHABLE_COOLDOWN_SECONDS,
	UNREACHABLE_REASON,
} from './_lib/forge-lane-health.js';
import { isInlineImageRef } from './_lib/image-persist.js';
import { resolveProviderKey, resolveProviderKeyWithSource } from './_lib/forge-provider-key.js';
import {
	KEY_SHAPES,
	byokFailureResponse,
	byokPollFailure,
	rejectedKeyBody,
} from './_lib/forge-byok-guard.js';
import { validateForgeImage } from './_lib/forge-image-validate.js';
import { findUnsafeUrl, verifyUploadedReferences } from './_lib/forge-input-guard.js';
import {
	extendWithTurnaroundViews,
	droppedViewsNote,
	narrowToSingleView,
	pruneMismatchedPhotos,
	viewsReport,
} from './_lib/forge-views.js';
import {
	SKETCH_FALLBACK_NOTE,
	SKETCH_UNREADABLE_MESSAGE,
	isUnusableInputError,
} from './_lib/forge-sketch-fallback.js';
import { encodeJobToken, decodeJobToken } from './_lib/forge-job-token.js';
import {
	hashClient,
	hashIp,
	createCreation,
	runWithCreationContext,
	ownerClientKey,
	materializeCreation,
	markFailed,
	markSupersededBy,
	findByJob,
} from './_lib/forge-store.js';
import { isStorageInfrastructureError } from './_lib/r2.js';
import { normalizeTraceId, recordForgeProgress, readForgeProgress } from './_lib/forge-progress.js';
import { markSubmitStage, noteSubmitError, noteSubmitLane } from './_lib/forge-events.js';
import { forgeFailureBody } from './_lib/forge-public-error.js';
import { observeForgeSubmit } from './_lib/forge-prejob.js';
import { requireCreator, resolveCreator } from './_lib/creator-account.js';
import { resolveForgeCreditPayer } from './_lib/forge-credit-payer.js';
import { constantTimeEquals } from './_lib/crypto.js';
import {
	forgeRequestHash,
	coalesceInFlight,
	registerInFlight,
	providerSubmitAllowed,
	dailyPaidAllowed,
	dailyPaidRefund,
	SCALE_LIMITS,
} from './_lib/forge-scale.js';
import { acquireHfSlot, hfLaneWasFull, hfFullBody, HF_FULL_RETRY_S } from './_lib/forge-hf-admission.js';
import {
	REFERENCE_LINE,
	backgroundThrottled,
	coalesceOwnerFor,
	gateReferenceRung,
	lineIdentityFor,
	lineLeave,
	lineStatus,
	lineStatusBody,
	needsReferenceRung,
	referenceServed,
	referenceThrottled,
	releaseLinePlace,
} from './_lib/forge-line.js';
import { env as _env } from './_lib/env.js';
import { requireFeatureAccess } from './_lib/require-three.js';
import { freeLaneMultiplier } from './_lib/forge-free-allowance.js';
import { priceForAction } from './_lib/pricing/catalog.js';
import {
	assertForgePayment,
	redeemForgePayment,
	releaseForgePayment,
} from './_lib/forge-high-payment.js';
import { withPaidGenerationScope, notePaidGeneration } from './_lib/forge-paid-generation.js';
import {
	chargeCreditsForAction,
	quoteCreditsForAction,
	getCreditAccount,
	refundCredits,
} from './_lib/credits.js';
import { providersInCooldown } from './_lib/provider-health.js';
import { forgeToolAvailabilityLive, toolFix } from './_lib/forge-tool-availability.js';
import {
	NIM_TRELLIS_COOLDOWN_KEY,
	nimFailureStreak,
	noteNimLaneFailure,
	noteNimLaneSuccess,
	noteNimPollOutcome,
	pollBackoffRemaining,
} from './_lib/nvcf-lane-health.js';
export { NIM_TRELLIS_COOLDOWN_KEY, nimCooldownSeconds } from './_lib/nvcf-lane-health.js';
import { acquireLock, releaseLock, cacheGet, cacheSet } from './_lib/cache.js';
import { sanitizeJobError } from './_lib/provider-job-error.js';
import { normalizeForgeOptions, providerReconstructParams, summarizeForgeOptions, poseDirective } from './_lib/forge-options.js';
import { bindJobToOptions, optionsForJob } from './_lib/forge-job-options.js';
import {
	forgeResultCacheKey,
	getCachedForgeResult,
	putCachedForgeResult,
	bindJobToCacheKey,
	cacheKeyForJob,
} from './_lib/forge-cache.js';
import { requestScope } from './_lib/forge-request-identity.js';
import { claimGeneration, awaitGeneration, publishGeneration, releaseGeneration } from './_lib/forge-stampede.js';
import { shouldEscalateToVisionQA } from './_lib/glb-quality.js';
import { noteAllowance } from './_lib/forge-quality-stage.js';
import {
	runSyncLaneQualityStage,
	admitNimQualityRetry,
	admitHfQualityRetry,
	qualityRetryField,
} from './_lib/forge-quality-lanes.js';
import {
	resolveLiveJob,
	bindJobSuccessor,
	submitNextRedispatchLane,
	retryBackendSuggestions,
	submitFailoverJob,
	MAX_FAILOVER_HOPS,
	submitLastResortLane,
	stalledHandover,
	recordHandover,
	ALL_LANES_FAILED,
	ALL_LANES_FAILED_POLL_MESSAGE,
	submitLaneUsable,
	lanesAfterFreeLane,
	freePickFallback,
	allLanesFailedError,
	allLanesFailedAnswer,
} from './_lib/forge-failover.js';
import {
	REPLICATE_PAID_COOLDOWN_KEY,
	isPaidCreditRefusal as isPaidCreditFailure,
	notePaidLaneFailure,
	paidLaneDown,
	paidLaneSkippedError,
	paidLaneReservedError,
	hfPauseSeconds,
	freeLaneOutage,
	freeTimeUsedUpMessage,
	spokenWait,
	isSpendLimited,
	spendLimitedAnswer,
} from './_lib/forge-capacity.js';
import {
	laneAllowedInTerritory,
	noEngineInRegionBody,
	requestTerritory,
	isTencentLane,
	territoryReport,
	regionRestrictedMessage,
} from './_lib/forge-territory.js';
import { decideSelfhostMissing } from './_lib/forge-selfhost-recovery.js';
import { allowanceExceeded, pixal3dLaneHealth, PIXAL3D_ALLOWANCE_S } from './_lib/forge-pixal3d-guard.js';
import { directPrompt } from './_mcp-studio/forge-client.js';
import { directForReference } from './_lib/forge-direction.js';
import { assertSafePublicUrl, SsrfBlockedError } from './_lib/ssrf-guard.js';
import { FORGE_ASPECT_RATIOS, DEFAULT_ASPECT_RATIO } from './_lib/forge-controls.js';

// Circuit-breaker key + window for the free NVIDIA NIM TRELLIS text→3D lane. The
// hosted NVCF gateway can degrade so a submit neither completes nor hands back a
// pollable id before our timeout: a single slow window otherwise makes every
// text prompt re-pay that full timeout before failing over to the reconstruct
// lane. A short cooldown (recorded on a health failure, checked before the lane
// runs) lets subsequent requests skip a degraded lane and go straight to a
// working one; it expires on its own so a recovered lane is retried promptly.
// Best-effort via the shared cache: a miss just means "not cooling".
// The cooldown windows, the stated-wait cap and the auth classification live in
// api/_lib/nvcf-lane-health.js, shared by this file and api/gpt-forge.js.

// Honest cold-start signal for a self-host lane: true only when the liveness
// probe reached the worker but it answered slowly (a scale-to-zero container
// spinning up). Reuses the cached lane-health snapshot, so the common path pays
// no extra probe. Used to widen the ETA + flag `cold_start`, never to fabricate
// progress; the client's real polling still drives actual status.
//
// Module-level because BOTH ends of a job need it. It used to be a closure inside
// the submit handler, so only the submit response could say a worker was booting;
// a client that never saw that response (a coalesced job, a page resumed after a
// reload, a poll-time failover successor) was told "queued" with no explanation
// for a wait that is a container boot, not a stall.
async function laneColdStart(backendId) {
	if (!backendId || !isSelfHostBackend(backendId) || !coldStartSecondsFor(backendId)) return false;
	try {
		const snap = await laneHealthSnapshot([backendId]);
		const rec = snap.byId[backendId];
		return Boolean(rec && rec.status === 'ok' && rec.warm === false);
	} catch {
		return false;
	}
}

// Returns true when the request carries the internal cron seed token, meaning
// the call comes from forge-seed-cron (server→server). These bypass the per-IP
// rate limit; they're metered by maxPending() in the cron instead.
function isInternalSeedRequest(req) {
	const token = req.headers['x-forge-seed'];
	if (!token) return false;
	const secret = _env.CRON_SECRET;
	return !!secret && constantTimeEquals(token, secret);
}

// A platform job that acts for an outside person (a paid buyer, a merchant, an
// X account) sends `x-forge-on-behalf` with the seed token. It is trusted like
// any platform job, but what it makes belongs to that person, so it is not a
// showcase seed and is born unlisted rather than public.
function isShowcaseSeedRequest(req) {
	return isInternalSeedRequest(req) && !req.headers['x-forge-on-behalf'];
}

// A background job of the person's own (a scene kit object, sent by
// api/forge-batch.js with `x-forge-background: kit`) yields the reference rung
// to anyone waiting and never takes a place in the line. It is charged and gated
// like any request of that person; the header can only make the sender wait
// longer, so it needs no token.
function isBackgroundRequest(req) {
	return isShowcaseSeedRequest(req) || isSmokeRequest(req) || req.headers['x-forge-background'] === 'kit';
}

// The daily smoke run (api/cron/forge-smoke.js) sends `x-forge-background:
// smoke` beside the seed token. Only with the token: the header tags the row
// source = 'smoke' (internal, unlisted, out of the lane success stats), and a
// browser must never be able to hide its own generations from those stats.
// Like any background job it yields the reference rung to people waiting.
function isSmokeRequest(req) {
	return isInternalSeedRequest(req) && req.headers['x-forge-background'] === 'smoke';
}

// The free NVIDIA NIM (TRELLIS) provider is loaded lazily and dynamically: it
// ships in T1.1, so importing it statically would couple this whole endpoint to
// a module that may not exist yet. Dynamic import keeps every other backend
// working in the meantime; a missing module or absent NVIDIA_API_KEY surfaces as
// a clean backend_unconfigured 501 at the dispatch sites below.
async function loadNvidiaProvider() {
	const mod = await import('./_providers/nvidia.js');
	return mod.createNvidiaProvider();
}

const VALID_ASPECT = new Set(FORGE_ASPECT_RATIOS);

// Multi-view reconstruction accepts up to four calibrated views of one object
// (front / back / left / right / and two three-quarter angles). This matches the
// self-host TRELLIS worker's own fusion ceiling (run_multi_image accepts up to 6
// views, workers/model-trellis/main.py); capping lower than the worker just threw
// away calibrated coverage the reconstructor could have fused.
const MAX_VIEWS = 6;

// Guard for caller-supplied reference image / source GLB URLs. http(s) only,
// bounded length: we forward these to the reconstruction/rig provider, so we
// never accept data: URLs or unbounded strings.
const HTTP_URL_RE = /^https?:\/\/[^\s]+$/i;

// A Replicate prediction id is a lowercase base32-ish token. Constrain the
// poll parameter to that shape so we never forward arbitrary strings upstream.
const JOB_ID_RE = /^[a-z0-9]{16,64}$/;

// Stable anonymous handle for the browser making the request (/forge has no
// login). Used to scope durable creations + the gallery to one client without
// trusting any of its other input.

// Every forge response that names a creation also carries its `manage_token`
// (issue #639): the credential that lets the maker delete the model or change
// its visibility later even without the x-forge-client id it was forged under.
// Submit responses only ever go to the caller that created the row; the status
// poll opts out for the shared anon bucket (see pollJob).
function json(res, status, body, headers) {
	// A submit that hands out a running job records what it charged under that
	// job id, so a failure found on a later poll can hand it back.
	bindChargeToJob(res, status, body);
	return sendJson(res, status, withManageToken(body), headers);
}

// The 429 for the per-identity daily paid cap. Names the limit, says when it
// resets (UTC midnight) and carries the standard rate-limit headers.
function dailyLimitReached(res, daily, message) {
	const retryAfter = Math.max(1, setRateLimitHeaders(res, { limit: daily.limit, remaining: 0, reset: daily.resetAt }));
	res.setHeader('retry-after', String(retryAfter));
	return json(res, 429, {
		error: 'daily_limit_reached',
		limit: 'generation_daily',
		message,
		retry_after: retryAfter,
		reset_at: new Date(daily.resetAt).toISOString(),
	});
}

// A provider that turned the request away with a stated wait, shaped as a
// limiter result so its 429 carries the standard RateLimit headers: one try is
// open again once the wait passes.
function providerBusyResult(retryAfterSeconds) {
	return { limit: 1, remaining: 0, reset: Date.now() + Math.max(1, Number(retryAfterSeconds) || 10) * 1000 };
}

// Our own spending limit refused the job and no other engine is left.
function spendLimited(res, err) {
	const { result, message, extra } = spendLimitedAnswer(err);
	return rateLimited(res, result, message, extra);
}

function clientKeyFrom(req) {
	const raw = req.headers['x-forge-client'];
	return hashClient(Array.isArray(raw) ? raw[0] : raw);
}

// The account behind the request (session cookie, API key or OAuth bearer),
// attached to the durable creation so it is owned by, and surfaces on the
// portfolio of (/u/:username, "Models" tab), the person who made it. Making a
// model needs an account (see the POST gate in the handler), so this is null
// only for a platform job. Resolved at most once per request.
async function sessionUserIdFromReq(req) {
	const who = await resolveCreator(req);
	return who.user?.id ?? null;
}

// The account a request waits in the line as. A service account acting for X
// users (_lib/acting-for.js) is many people, so each of them gets a place of
// their own instead of all sharing (and colliding on) the account's one place.
async function lineAccountFor(req) {
	const accountId = await sessionUserIdFromReq(req);
	const subject = actingForOf(req);
	return accountId && subject ? `${accountId}|${subject}` : accountId;
}

// Charge one generation to the X user a service account acts for, if any.
// Returns false after answering 429 subject_quota_exceeded. Registered after a
// successful charge only, like every refund in rate-limit.js: a request that
// delivers nothing (any 4xx or 5xx) hands it back, and a job that fails on a
// later poll is refunded through the charge ledger (forge-charge-ledger.js).
async function chargeActingFor(req, res) {
	const subject = actingForOf(req);
	if (!subject) return true;
	const charged = await chargeSubjectGeneration(subject);
	if (!charged.ok) {
		subjectQuotaExceeded(res, { subject, limit: charged.limit, retryAfter: charged.retryAfter }, json);
		return false;
	}
	refundUnlessServed(res, () => refundSubjectGeneration(charged.bucketId));
	noteGenerationCharge(res, { subject: charged.bucketId });
	return true;
}

// Resolve the requested generation path + quality tier from the body, falling
// back to the existing fast defaults (image-intermediate, standard tier).
function parsePath(body) {
	const p = typeof body?.path === 'string' ? body.path.trim() : '';
	return PATHS.includes(p) ? p : DEFAULT_PATH;
}
function parseTier(body) {
	const t = typeof body?.tier === 'string' ? body.tier.trim() : '';
	return TIER_IDS.includes(t) ? t : DEFAULT_TIER;
}

// "needs a BYOK key": a designed, branchable state (mirrors rig_unconfigured)
// rather than a generic error, so the page can prompt for the key inline.
function needsKey(res, providerName) {
	const meta = BACKENDS[providerName];
	return json(res, 501, {
		error: 'needs_key',
		provider: providerName,
		message: `${meta?.label || providerName} needs your own API key. Add a ${meta?.byok || providerName} key to use it.`,
	});
}

// Normalize the caller's reference image input into an ordered, de-duplicated
// list of view URLs. Accepts the multi-view `image_urls: string[]` form and the
// legacy single `image_url: string` (backward compatible, a single string
// still works exactly as before). Empty/blank/duplicate entries are dropped.
function parseImageUrls(body) {
	let raw;
	if (Array.isArray(body?.image_urls)) raw = body.image_urls;
	else if (typeof body?.image_url === 'string') raw = [body.image_url];
	else raw = [];

	const seen = new Set();
	const out = [];
	for (const v of raw) {
		if (typeof v !== 'string') continue;
		const t = v.trim();
		if (!t || seen.has(t)) continue;
		seen.add(t);
		out.push(t);
	}
	return out;
}

function unconfigured(res) {
	return json(res, 503, {
		error: 'unconfigured',
		message:
			'Text-to-3D generation is not configured on this deployment. Set any one of NVIDIA_API_KEY or HF_TOKEN (free lanes) or REPLICATE_API_TOKEN (flux → TRELLIS) to enable it.',
	});
}

// Whether a thrown provider error means the upstream itself is unavailable -
// throttled, over-quota, unreachable, or 5xx: as opposed to a client/config
// fault. Both never-dead-end fallbacks (image→3D to the self-hosted Hunyuan3D
// worker, text→3D to the free NVIDIA NIM lane) degrade on exactly these so a
// generation rides out a transient upstream outage instead of failing the user.
function isUpstreamUnavailable(err) {
	return (
		err?.code === 'rate_limited' ||
		isSpendLimited(err) ||
		err?.providerStatus === 429 ||
		err?.code === 'provider_error' ||
		err?.code === 'provider_unreachable' ||
		(typeof err?.providerStatus === 'number' && err.providerStatus >= 500)
	);
}

// ── Realism modules (land concurrently; imported lazily + fail-open) ───────────
// Two dedicated modules sharpen the realism path without ever becoming a hard
// dependency of it:
//   • forge-reference-image.js: seeds text→3D reconstruction with a Vertex-Gemini
//     photoreal reference image (falls back to the standing text→image provider).
//   • forge-quality-gate.js   : scores a finished generation (vision QA) and
//     supplies the retry hint that drives a bounded auto-retry.
// Both are consumed through the lazy, fail-open shims below: an absent module (not
// yet deployed) or a down Vertex backend degrades to the standing behaviour, so
// the free/default lane never regresses and a delivered model is never blocked.
// These shims are the ONLY coupling forge.js has to those modules.

function readForgeEnv(name) {
	if (typeof process !== 'undefined' && process.env && process.env[name] != null && process.env[name] !== '') {
		return process.env[name];
	}
	return null;
}

// Photoreal reconstruction reference. Prefers the dedicated Vertex-Gemini module;
// falls back to the standing text→image provider (the FLUX/Imagen/NIM chain) when
// the module is absent or Vertex is unavailable. Returns { imageUrl, model } -
// exactly textToImage()'s shape: so the call site is a drop-in swap.
export async function seedReferenceImage({ prompt, aspect, seed, skipNim }) {
	if (readForgeEnv('FORGE_REFERENCE_IMAGE') !== 'off') {
		try {
			const mod = await import('./_lib/forge-reference-image.js');
			const fn =
				mod.generateReferenceImage ||
				mod.reconstructionReferenceImage ||
				mod.photorealReferenceImage ||
				(typeof mod.default === 'function' ? mod.default : null);
			if (typeof fn === 'function') {
				// Positional signature: (prompt, { aspectRatio, seed, skipNim }). The module
				// itself falls through to the standing text→image provider on a Vertex
				// failure, so a returned result already reflects the best available lane.
				const out = await fn(prompt, { aspectRatio: aspect, seed, skipNim });
				const imageUrl = out && (out.imageUrl || out.image_url || out.url);
				if (imageUrl) {
					return { imageUrl, model: out.model || 'vertex-reference', referenceModule: true };
				}
			}
		} catch (err) {
			// The module already ran the standing ladder. A provider that stated how
			// long to wait will refuse an immediate second request, and that request
			// restarts its window, so hand the wait to the caller instead. The ladder's
			// own exhausted time budget carries no providerStatus and still gets the
			// attempt below.
			if (err?.code === 'rate_limited' && err.providerStatus && err.retryAfter > 0) throw err;
			// Module not landed yet, or both Vertex AND its internal fallthrough failed.
			// Make one more standing-provider attempt below so this path never dead-ends.
			console.warn(`[forge] reference-image module unavailable, using standing provider: ${err?.message || err}`);
		}
	}
	const synthesized = await textToImage(prompt, { aspectRatio: aspect, skipNim, seed });
	return { imageUrl: synthesized.imageUrl, model: synthesized.model, referenceModule: false };
}

// Quality-gate scope, env-tunable via FORGE_QUALITY_GATE so ops widen/disable
// with no code change:
//   'adaptive' (default): the paid `high` tier is always vision-scored, and the
//       FREE draft/standard lanes escalate to vision QA only when the cheap
//       deterministic scorer cannot vouch for the mesh (shouldEscalateToVisionQA).
//       This gives every lane a semantic quality floor while a clean, textured
//       draft still ships instantly with no vision latency.
//   'high': only the paid/realism ceiling is vision-scored; free lanes untouched.
//   'all' : vision-score every tier unconditionally (no cheap-signal shortcut).
//   'off' : no vision QA anywhere.
export function qualityGateScope() {
	const v = (readForgeEnv('FORGE_QUALITY_GATE') || 'adaptive').toLowerCase();
	return v === 'all' || v === 'off' || v === 'high' ? v : 'adaptive';
}
// Decide whether the vision-QA gate runs for this tier. In 'adaptive' scope the
// cheap deterministic quality signal (glb-quality.js, already computed for every
// delivered mesh) decides for the non-high lanes: a confidently-good mesh is
// trusted and skips vision; an ambiguous one escalates.
export function qualityGateAppliesTo(tierId, quality = undefined) {
	const s = qualityGateScope();
	if (s === 'off') return false;
	if (s === 'all') return true;
	if (tierId === 'high') return true;
	if (s === 'adaptive') return shouldEscalateToVisionQA(quality);
	return false; // 'high' scope, non-high tier
}
// Bounded retry cap: default 1, clamped 0..1 (the stage's own ceiling) so a
// quality retry can never turn one generation into more than two.
export function qualityGateMaxRetries() {
	const raw = readForgeEnv('FORGE_QUALITY_GATE_MAX_RETRIES');
	if (raw == null) return 1; // unset → default 1 (Number(null) is 0, so guard first)
	const n = Number(raw);
	if (!Number.isFinite(n)) return 1;
	return Math.max(0, Math.min(1, Math.floor(n)));
}

// Score a finished generation via the dedicated vision-QA module. Fail-open: an
// absent module or a vision outage returns a passing verdict, so scoring can never
// block or fail a delivered model. Returns the module's verdict object
// ({ score, pass, defects, suggested_retry_hint, ... }) or a skipped pass.
export async function scoreQualityGate({ glbUrl, prompt, tier, backend, referenceImageUrl }) {
	try {
		const mod = await import('./_lib/forge-quality-gate.js');
		const fn =
			mod.runQualityGate ||
			mod.scoreForgeQuality ||
			mod.scoreGeneration ||
			mod.qualityGateScore ||
			(typeof mod.default === 'function' ? mod.default : null);
		if (typeof fn === 'function') {
			// runQualityGate renders the delivered GLB itself and scores exactly one
			// view of it; it never throws (fail-open) and returns a verdict carrying
			// pass / score / defects / suggested_retry_hint / qa_available. Score the
			// OUTPUT model (glbUrl), never the input reference, so the gate judges what
			// was actually produced.
			const verdict = await fn({
				glbUrl,
				prompt: prompt || null,
				subject: null,
			});
			if (verdict && typeof verdict === 'object') return verdict;
		}
	} catch (err) {
		console.warn(`[forge] quality-gate scoring unavailable (fail-open pass): ${err?.message || err}`);
	}
	return { pass: true, skipped: true, qa_available: false };
}

// True only for an explicit failing verdict: a skipped/absent gate never retries.
export function qualityGateFailed(verdict) {
	return Boolean(verdict) && verdict.skipped !== true && verdict.pass === false;
}

// Free NVIDIA NIM TRELLIS text→3D lane, extracted so it serves two callers:
//   1. the draft default (backendId === 'nvidia'), and
//   2. the never-dead-end fallback the paid image-intermediate TRELLIS lane
//      degrades to when Replicate is unreachable / over-quota (HTTP 429/5xx).
// Returns true once it has written a 200 response, or false when the lane is
// itself unavailable (so the caller can fall through to the next lane). Prompt
// is required: NVCF is text-only; photo submissions never reach here.
async function runNvidiaTextLane({ req, res, ip, prompt, aspect, tier, path, opts = null, cacheKey = null, extra = null }) {
	// NVCF emits the mesh directly from text, no FLUX-synthesized reference
	// image exists for this lane, so a pose directive (if honorable at all,
	// see forge-tiers.js poseControlFor) has to be appended here rather than
	// relying on the image-intermediate injection in startJobWithBody.
	const poseText = opts?.pose && poseControlFor('nvidia') ? poseDirective(opts.pose) : null;
	const poseApplied = Boolean(poseText);
	const withPose = (p) => (poseText ? `${p}, ${poseText}` : p);
	let submitted;
	// A lane that has been failing is asked briefly, so the request keeps its time
	// for the engine that will serve it.
	const probe = (await nimFailureStreak()) > 0;
	try {
		noteSubmitLane('nvidia');
		const nv = await loadNvidiaProvider();
		submitted = await nv.textTo3d({ prompt: withPose(prompt), tier, seed: opts?.seed ?? undefined, ...(probe ? { probe } : {}) });
	} catch (err) {
		// A timed-out / unreachable / throttled / 5xx NIM lane is degraded, and a
		// dead key or exhausted account is broken until an operator acts: cool the
		// lane (for the stated Retry-After, or the auth window) so the next request
		// skips the submit-timeout gamble and fails over fast. A 4xx the caller
		// caused (a prompt NVIDIA rejects) is not a lane-health fault and never cools.
		noteNimLaneFailure(err).catch(() => {});
		console.warn(`[forge] free NVIDIA NIM lane unavailable: ${err?.message || err}`);
		return false;
	}
	// A finished model proves the lane works: a later failure starts from the short
	// window again. A job only accepted during a failure streak proves nothing yet;
	// its poll ends the streak (noteNimPollOutcome).
	if (!probe || submitted.resultGlbUrl) noteNimLaneSuccess().catch(() => {});

	const backendId = 'nvidia';
	const provenance = {
		mode: 'text_to_3d',
		path,
		tier: tier.id,
		backend: backendId,
		prompt: prompt || null,
		preview_image_url: null,
		reference_image_urls: [],
		eta_seconds: estimateEtaSeconds({ backendId, tier }),
		estimated_credits: estimateCredits({ backendId, path, tier }),
		...(extra || {}),
	};

	const clientKey = clientKeyFrom(req);
	// Synchronous completion: NVCF already persisted the GLB to R2. Record a
	// finished creation (a synthetic handle lets materialize copy + flip it to
	// done) and return it so the client skips polling entirely.
	if (!submitted.taskId && submitted.resultGlbUrl) {
		const syntheticJob = randomUUID().replace(/-/g, '');
		const creationId = await createCreation({
			clientKey,
			userId: await sessionUserIdFromReq(req),
			ipHash: hashIp(ip),
			prompt,
			aspect,
			previewImageUrl: null,
			replicateJobId: syntheticJob,
			textToImageModel: null,
			viewsRequested: 0,
			viewsUsed: null,
			multiview: false,
			backend: backendId,
			tier: tier.id,
			path,
		});
		let durable = await materializeCreation({
			replicateJobId: syntheticJob,
			clientKey,
			userId: await sessionUserIdFromReq(req),
			glbUrl: submitted.resultGlbUrl,
			quality: true,
			compress: opts?.compression && opts.compression !== 'none' ? opts.compression : null,
			derivePbr: opts?.derivePbr !== false,
			lods: opts?.lods === true,
			bbox: opts?.bbox ?? null,
		});

		// Quality stage (forge-quality-lanes.js): cheap structural check, then the
		// vision judge when the scope calls for it, then at most one retry. The
		// retry is skipped while the NIM lane is cooling or at its fleet cap, or
		// when this caller is at the edge of their allowance; it is never charged
		// as a second generation, and the better of the two models is delivered.
		// The judge is fail-open and the whole stage runs under its own time bound.
		const stage = await runSyncLaneQualityStage({
			req,
			durable,
			tierId: tier.id,
			prompt,
			path,
			gateApplies: qualityGateAppliesTo,
			scoreGate: scoreQualityGate,
			admitRetry: admitNimQualityRetry,
			maxRetries: qualityGateMaxRetries(),
			regenerate: async ({ prompt: retryPrompt } = {}) => {
				const useP = retryPrompt || prompt;
				const nvr = await loadNvidiaProvider();
				const r = await nvr.textTo3d({ prompt: withPose(useP), tier, seed: opts?.seed ?? undefined });
				if (r.taskId || !r.resultGlbUrl) return null;
				const rj = randomUUID().replace(/-/g, '');
				await createCreation({
					clientKey, userId: await sessionUserIdFromReq(req), ipHash: hashIp(ip),
					prompt: useP, aspect, previewImageUrl: null, replicateJobId: rj,
					textToImageModel: null, viewsRequested: 0, viewsUsed: null, multiview: false,
					backend: backendId, tier: tier.id, path,
					recordStart: false,
				});
				const rd = await materializeCreation({
					replicateJobId: rj, clientKey, userId: await sessionUserIdFromReq(req),
					glbUrl: r.resultGlbUrl, quality: true,
					compress: opts?.compression && opts.compression !== 'none' ? opts.compression : null,
					derivePbr: opts?.derivePbr !== false,
					lods: opts?.lods === true,
					bbox: opts?.bbox ?? null,
					recordEvent: false,
				});
				return rd ? { durable: rd } : null;
			},
		});
		durable = stage.durable ?? durable;
		const retried = stage.retried;
		const qualityGate = stage.verdict;

		if (cacheKey && durable?.glbUrl) {
			await putCachedForgeResult(cacheKey, {
				glb_url: durable.glbUrl,
				creation_id: durable.id ?? null,
				backend: backendId,
				tier: tier.id,
				path,
				quality: durable.quality || null,
				quality_gate: qualityGate || null,
			});
		}

		json(res, 200, {
			job_id: null,
			creation_id: durable?.id ?? creationId,
			status: 'done',
			glb_url: durable?.glbUrl ?? submitted.resultGlbUrl,
			durable: Boolean(durable),
			quality: durable?.quality || null,
			quality_retried: retried,
			quality_retry: qualityRetryField(stage.retry),
			quality_gate: qualityGate || undefined,
			compression: durable?.compression || null,
			options: opts?.hasOptions ? summarizeForgeOptions(opts, { poseApplied }) : undefined,
			...provenance,
		});
		return true;
	}

	// Async: wrap the NVCF request id in a forge token so the poll routes back to
	// the NIM provider, and store it as the job handle.
	const token = encodeJobToken({
		provider: 'nvidia',
		kind: submitted.kind,
		taskId: submitted.taskId,
	});
	const creationId = await createCreation({
		clientKey,
		userId: await sessionUserIdFromReq(req),
		ipHash: hashIp(ip),
		prompt,
		aspect,
		previewImageUrl: null,
		replicateJobId: submitted.taskId,
		textToImageModel: null,
		viewsRequested: 0,
		viewsUsed: null,
		multiview: false,
		backend: backendId,
		tier: tier.id,
		path,
	});
	if (cacheKey) await bindJobToCacheKey(token, cacheKey);
	await publishGeneration(req, token);
	if (opts) await bindJobToOptions(token, opts);
	json(res, 200, {
		job_id: token,
		creation_id: creationId,
		status: 'queued',
		options: opts?.hasOptions ? summarizeForgeOptions(opts, { poseApplied }) : undefined,
		...provenance,
	});
	return true;
}

// A request that started on a free engine is about to use the paid one: count it
// against the same platform and per-person caps as a request that started there.
// False when either is spent, and the request goes on without the paid engine.
async function admitPaidFallback(req, res) {
	if (isInternalSeedRequest(req)) return true;
	const accountId = await sessionUserIdFromReq(req);
	const dailyKey = accountId ? `user:${accountId}` : clientKeyFrom(req);
	const globalRl = await limits.mcp3dGenerateGlobal();
	if (!globalRl.success) return false;
	const daily = await dailyPaidAllowed(dailyKey, { limit: SCALE_LIMITS.paidDailyPerClient });
	if (!daily.ok) {
		await limits.mcp3dGenerateGlobalRefund();
		return false;
	}
	refundIfTurnedAway(res, () => limits.mcp3dGenerateGlobalRefund());
	refundUnlessServed(res, () => dailyPaidRefund(dailyKey));
	noteGenerationCharge(res, { dailyKey });
	return true;
}

// The free HuggingFace engine could not serve the request and no other lane set
// up here can take it now (the paid account is down or its caps are spent). A
// temporary capacity state, not a gateway fault: answer 503 with Retry-After,
// and name the configured engines that can take a fresh retry so the client can
// hop to one visibly instead of looping its countdown on the same dead Spaces.
// The lane always holds reference views by now (uploaded, or synthesized from
// the prompt), so the suggestions are scoped to image-capable lanes.
async function hfLaneBusy(req, res, country = null) {
	if (hfLaneWasFull(req)) {
		res.setHeader('retry-after', String(HF_FULL_RETRY_S));
		return json(res, 503, hfFullBody());
	}
	const outage = await freeLaneOutage();
	const paidDown = await paidLaneDown();
	const retryBackends = retryBackendSuggestions({ attempted: ['huggingface', ...(paidDown ? ['trellis'] : [])], hasImage: true, country });
	const retryAfter = outage?.retryAfter ?? 30;
	res.setHeader('retry-after', String(retryAfter));
	const what = outage?.usedUp
		? freeTimeUsedUpMessage(retryAfter)
		: `The free 3D engine is not answering right now. Try again in about ${spokenWait(retryAfter)}.`;
	return json(res, 503, {
		error: 'provider_busy',
		backend: 'huggingface',
		message: retryBackends.length ? `${what} Or switch to another engine.` : what,
		retry_after: retryAfter,
		...(retryBackends.length ? { retryable: true, retry_backends: retryBackends } : {}),
	});
}

// Free Hugging Face Spaces image→3D lane (Hunyuan3D / TRELLIS / TripoSR on free
// GPU Spaces: the same provider the avatar reconstruction pipeline runs). The
// platform photo→3D default is the Replicate TRELLIS lane; when that account is
// over-quota or unreachable a photo upload would otherwise dead-end, because the
// free NVIDIA NIM fallback is text-only. This lane gives image mode the same
// "never dead-end" guarantee text mode already has: gated on HF_TOKEN, so it is
// a transparent no-op on deployments that don't set it. The provider blocks
// until the GLB is ready (Space queue + inference, within the 300s budget), so
// this returns status:'done' synchronously like the NVIDIA sync branch, no
// poll handle to route. Returns true once a 200 is written, false when the lane
// is unavailable so the caller can surface its own error.
// One-shot guard so the "HuggingFace lane not configured" notice is logged once
// per process instead of on every forge request (a static env condition).
let _hfUnconfiguredWarned = false;

async function runHfImageLane({
	req,
	res,
	ip,
	imageUrls,
	prompt,
	aspect,
	tier,
	path,
	// Text→3D feeds this lane a FLUX-synthesized reference view, so provenance must
	// be able to report text_to_3d (+ the synthesis model) rather than always
	// image_to_3d. Defaults keep the original image→3D behavior for callers that
	// pass user photos.
	mode = 'image_to_3d',
	previewImageUrl = null,
	textToImageModel = null,
	// The art-directed rewrite that painted `previewImageUrl`, when it differed
	// from the caller's raw prompt. Reported back verbatim so the client can show
	// what the model was actually asked for. Null on image→3D (nothing to rewrite).
	directedPrompt = null,
	// What the direction step did (api/_lib/forge-direction.js): directed,
	// known_mark, skipped with its reason, or off. Null on image→3D.
	direction = null,
	opts = null,
	cacheKey = null,
	// Whether a requested pose was already baked into the reference image this
	// lane is reconstructing from (decided once in startJobWithBody, before any
	// lane failover reassigned the backend); false on the image→3D path and on
	// a pose-incapable backend (forge-tiers.js poseControlFor).
	poseApplied = false,
	// Facts the caller adds to the answer (a sketch served as a picture says so).
	extra = null,
}) {
	// The Spaces chain runs Hunyuan3D, so the lane is closed to the EU, the UK,
	// South Korea and unknown countries. false means "could not serve" and every
	// caller already falls through to the next lane.
	if (!laneAllowedInTerritory('huggingface', requestTerritory(req))) return false;
	noteSubmitLane('huggingface');
	let provider;
	try {
		const mod = await import('./_providers/huggingface.js');
		provider = mod.createRegenProvider();
	} catch (err) {
		// HF_TOKEN absent or the Space chain is empty: the lane isn't available
		// on this deployment; fall through so the caller surfaces the real error.
		// A missing token is a STATIC deployment condition, not a per-request fault:
		// logging it on every forge call floods the function logs (it was the
		// single noisiest line). Warn once per process for the unconfigured case;
		// keep logging genuine transient init failures each time.
		if (err?.code === 'provider_unconfigured') {
			if (!_hfUnconfiguredWarned) {
				_hfUnconfiguredWarned = true;
				console.warn(`[forge] free HuggingFace image lane disabled (not configured): ${err?.message || err}`);
			}
		} else {
			console.warn(`[forge] free HuggingFace image lane unavailable: ${err?.message || err}`);
		}
		return false;
	}

	// The Space call HOLDS this request open for up to ~280s. Under an influx that
	// runs the app server out of sockets and memory and stalls /forge for everyone, so we cap
	// fleet-wide concurrent holds with a self-healing TTL lease. Over the cap the
	// request waits briefly for a slot (forge-hf-admission.js); if none frees, the
	// lane reports "not served" (false) and the caller degrades, to the paid
	// reconstruct fallback on the free-first path, or a designed "free lane busy"
	// error on an explicit free pick: instead of piling onto an exhausted pool.
	// A chain-wide failure in the last few minutes paused the lane (see
	// hfPauseSeconds): report "not served" at once instead of making
	// this caller wait out the same dead Spaces again.
	if (await hfLaneCooling()) return false;

	const slot = await acquireHfSlot(req);
	if (!slot.ok) {
		console.warn('[forge] free HuggingFace lane at concurrency cap; shedding this request');
		return false;
	}

	let resultGlbUrl;
	try {
		const submitted = await provider.submit({
			mode: 'reconstruct',
			sourceUrl: imageUrls[0],
			params: { images: imageUrls, prompt: prompt || undefined, seed: opts?.seed ?? undefined },
		});
		// submit() blocks and packs the finished GLB into extJobId; status() echoes
		// it back without re-hitting the Space.
		const finished = await provider.status(submitted.extJobId);
		resultGlbUrl = finished?.resultGlbUrl;
		if (!resultGlbUrl) throw new Error('HuggingFace returned no GLB');
	} catch (err) {
		console.warn(`[forge] free HuggingFace image lane failed: ${err?.message || err}`);
		const alternatives = retryBackendSuggestions({
			attempted: ['huggingface', ...((await paidLaneDown()) ? ['trellis'] : [])],
			hasImage: true,
			country: requestTerritory(req),
		});
		const pause = hfPauseSeconds(alternatives, err);
		if (pause > 0) await markLaneUnhealthy('huggingface', pause);
		return false;
	} finally {
		await slot.release();
	}

	const backendId = 'huggingface';
	const isImageMode = mode === 'image_to_3d';
	const preview = previewImageUrl || imageUrls[0];
	const clientKey = clientKeyFrom(req);
	const syntheticJob = randomUUID().replace(/-/g, '');
	const creationId = await createCreation({
		clientKey,
		userId: await sessionUserIdFromReq(req),
		ipHash: hashIp(ip),
		prompt: prompt || (isImageMode ? 'image-to-3d' : ''),
		aspect,
		previewImageUrl: preview,
		replicateJobId: syntheticJob,
		textToImageModel: isImageMode ? null : textToImageModel,
		viewsRequested: imageUrls.length,
		viewsUsed: imageUrls.length,
		multiview: imageUrls.length > 1,
		sourceImageUrls: imageUrls,
		backend: backendId,
		tier: tier.id,
		path,
	});
	// Best-effort copy to R2 so the model survives the Space's ephemeral file URL;
	// fail-soft to the raw HF url so the client still gets a model either way.
	const wantCompress = opts?.compression && opts.compression !== 'none' ? opts.compression : null;
	let durable = await materializeCreation({
		replicateJobId: syntheticJob,
		clientKey,
		userId: await sessionUserIdFromReq(req),
		glbUrl: resultGlbUrl,
		quality: true,
		compress: wantCompress,
		derivePbr: opts?.derivePbr !== false,
		lods: opts?.lods === true,
		bbox: opts?.bbox ?? null,
		paint: opts?.photoPaint !== false,
	});

	// Quality stage (forge-quality-lanes.js): structural check, vision judge
	// when in scope, at most one retry. The retry needs a free Spaces slot of its
	// own and is skipped at the edge of the caller's allowance; it is never
	// charged as a second generation and the better model is delivered.
	const stage = await runSyncLaneQualityStage({
		req,
		durable,
		tierId: tier.id,
		prompt,
		path,
		gateApplies: qualityGateAppliesTo,
		scoreGate: scoreQualityGate,
		admitRetry: admitHfQualityRetry,
		maxRetries: qualityGateMaxRetries(),
		regenerate: async ({ prompt: retryPrompt } = {}) => {
			const useP = retryPrompt || prompt;
			const rs = await provider.submit({
				mode: 'reconstruct',
				sourceUrl: imageUrls[0],
				params: { images: imageUrls, prompt: useP || undefined, seed: opts?.seed ?? undefined },
			});
			const rf = await provider.status(rs.extJobId);
			if (!rf?.resultGlbUrl) return null;
			const rj = randomUUID().replace(/-/g, '');
			await createCreation({
				clientKey, userId: await sessionUserIdFromReq(req), ipHash: hashIp(ip),
				prompt: useP || (isImageMode ? 'image-to-3d' : ''), aspect,
				previewImageUrl: preview, replicateJobId: rj,
				textToImageModel: isImageMode ? null : textToImageModel,
				viewsRequested: imageUrls.length, viewsUsed: imageUrls.length,
				multiview: imageUrls.length > 1, sourceImageUrls: imageUrls, backend: backendId, tier: tier.id, path,
				recordStart: false,
			});
			const rd = await materializeCreation({
				replicateJobId: rj, clientKey, userId: await sessionUserIdFromReq(req),
				glbUrl: rf.resultGlbUrl, quality: true, compress: wantCompress,
				derivePbr: opts?.derivePbr !== false,
				lods: opts?.lods === true,
				bbox: opts?.bbox ?? null,
				paint: opts?.photoPaint !== false,
				recordEvent: false,
			});
			return rd ? { durable: rd } : null;
		},
	});
	durable = stage.durable ?? durable;
	const retried = stage.retried;
	const qualityGate = stage.verdict;

	if (cacheKey && !isImageMode && durable?.glbUrl) {
		await putCachedForgeResult(cacheKey, {
			glb_url: durable.glbUrl,
			creation_id: durable.id ?? null,
			backend: backendId,
			tier: tier.id,
			path,
			quality: durable.quality || null,
			quality_gate: qualityGate || null,
		});
	}

	json(res, 200, {
		job_id: null,
		creation_id: durable?.id ?? creationId,
		status: 'done',
		glb_url: durable?.glbUrl ?? resultGlbUrl,
		durable: Boolean(durable),
		quality: durable?.quality || null,
		quality_retried: retried,
		quality_retry: qualityRetryField(stage.retry),
		quality_gate: qualityGate || undefined,
		compression: durable?.compression || null,
		options: opts?.hasOptions ? summarizeForgeOptions(opts, { poseApplied }) : undefined,
		mode,
		path,
		tier: tier.id,
		backend: backendId,
		prompt: prompt || null,
		directed_prompt: directedPrompt,
		direction,
		preview_image_url: preview,
		reference_image_urls: isImageMode ? [imageUrls[0]] : [preview],
		text_to_image_model: isImageMode ? null : textToImageModel,
		eta_seconds: estimateEtaSeconds({ backendId, tier }),
		estimated_credits: estimateCredits({ backendId, path, tier }),
		...(extra || {}),
	});
	return true;
}

// A stampede claim this request took and never resolved with a job handle (a
// synchronous lane, a rejection, a throw) is released when the request ends,
// so identical requests waiting on it stop waiting. See _lib/forge-stampede.js.
//
// Parse the request once, then run the whole submit inside a creation context so
// every row this request writes (primary submit, each failover hop, the sync and
// cache-hit branches) carries the caller's `destination` without each branch
// having to remember to pass it.
async function startJob(req, res) {
	const body = await readJson(req, 8_000).catch(() => null);
	// A service account acting for an X user (_lib/acting-for.js) makes that
	// person's model, not a showcase piece: it is born unlisted whatever the body
	// asked, so it is shareable by link and never listed or shared with another
	// requester's identical prompt (the cache and coalescing scope read this).
	const actingFor = actingForOf(req);
	if (actingFor && body && typeof body === 'object') body.visibility = 'unlisted';
	// This request's place in the waiting line, if it takes one (_lib/forge-line.js).
	const line = { identity: null, inLine: false, served: false, arrivedAt: Date.now() };
	try {
		return await runWithCreationContext(
			{ destination: body?.destination, internal: isShowcaseSeedRequest(req), source: body?.source, visibility: body?.visibility, smoke: isSmokeRequest(req), actingFor },
			() => startJobWithBody(req, res, body, line),
		);
	} finally {
		await settleChargeWrites(res).catch(() => {});
		await releaseLinePlace(line).catch(() => {});
		await releaseGeneration(req);
	}
}

async function startJobWithBody(req, res, body, line) {
	const ip = clientIp(req);

	// Two reconstruction modes share this path:
	//   • image→3D: a caller supplies one or more reference views (image_url or
	//     image_urls[]); we reconstruct directly and skip the text-to-image stage.
	//     With >1 view the provider fuses them (multi-view conditioning). An
	//     optional prompt may still guide the model where it accepts one.
	//   • text→3D: no images; we synthesize the reference image from the prompt
	//     with FLUX first, then reconstruct.
	let imageUrls = parseImageUrls(body);
	const isImageMode = imageUrls.length > 0;
	const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';

	// Optional, additive output controls (seed, output_format/compression,
	// texture_size, target_polycount): see _lib/forge-options.js. Every field is
	// off by default, so a request that never sends them behaves exactly as
	// before. An explicitly-present but invalid value is a 400 with an actionable
	// message; an absent field is never an error.
	const opts = normalizeForgeOptions(body);
	// True once a `pose` request actually reached a prompt that drives
	// generation (native text-to-geometry, or the synthesized reference image
	// for text→3D). Stays false for every image-mode request (the caller's own
	// photo already fixes the pose) and for a backend whose poseControl is
	// false (forge-tiers.js); summarizeForgeOptions echoes it as pose_applied
	// so a caller who asked for a pose can tell whether it actually took.
	let poseApplied = false;
	// Optional client-supplied trace id for the pre-submit progress channel. The
	// director pass and the reference-view synthesis both finish long before this
	// request can answer, so each records a crumb the page reads with a cheap poll
	// (GET ?progress=<id>) while this POST is still open. Absent id: no crumbs, and
	// the generation is byte-for-byte what it was before.
	const progressId = normalizeTraceId(body?.progress_id);
	if (opts.errors.length) {
		return json(res, 400, {
			error: 'invalid_options',
			errors: opts.errors,
			message: opts.errors.map((e) => e.message).join(' '),
		});
	}

	// Resolve the generation path + tier + backend BEFORE the rate check so the
	// limiter can be lane-aware. The free NVIDIA NIM lane (draft, no vendor spend)
	// gets a generous fail-open bucket; the paid Replicate/BYOK lanes keep the
	// tight critical 12/h ceiling that protects real money. Both still gate the
	// expensive work below (image moderation, FLUX, reconstruction).
	let path = parsePath(body);
	const tier = resolveTier(parseTier(body));
	// Subject class (organic / hard-surface / null) steers the High realism tier's
	// self-host lane order: Hunyuan3D-2.1 leads on people / creatures / detailed
	// organics, self-host TRELLIS leads on hard-surface / mechanical subjects. Pure
	// keyword heuristic on the prompt: zero latency, no LLM, and a no-op for every
	// tier below High (see freeLaneCandidates). An image submission with no guidance
	// prompt classifies to null and keeps the default order.
	const subjectClass = classifyForgeSubject(prompt);
	// Requester country, resolved from the edge geo header (never a body field).
	// Lanes that run a Tencent model are not routed for the EU, the UK, South
	// Korea or an unknown country (api/_lib/forge-territory.js).
	const country = requestTerritory(req);
	// Paid-first mode (FORGE_PAID_FIRST) spends a prepaid balance, which is kept
	// for people: our own seed and smoke jobs stay on the free engines.
	const freeOnly = paidFirst() && isShowcaseSeedRequest(req);
	let backendId = resolveBackendId({ path, tier, backend: body?.backend, userImages: isImageMode, subjectClass, country, freeOnly });
	// Set when the "Match my photo" health gate sends a photo to the standard lane.
	let laneFallback = null;
	// Tracks whether the free NVIDIA NIM lane has already been attempted this
	// request, so the paid-lane fallback below never retries a lane that just
	// failed (draft already tries nvidia first; standard/high reach it only as a
	// last-resort fallback when Replicate is down).
	let nvidiaTried = false;
	// Lanes a submit-time handover already asked (and that refused), so the
	// fallback chain below never asks one twice for the same request. Null until
	// a handover happens: an explicitly chosen lane that fails keeps its own error.
	let handoverAttempted = null;
	// Set once the free NVIDIA NIM TRELLIS lane is known-degraded this request
	// (skipped on cooldown, or attempted and failed). The text→3D FLUX synthesis
	// below then skips the sibling NIM image lane too, so a degraded NVCF gateway
	// can't stack a second submit-timeout window on the same request.
	let nimGatewayDegraded = false;

	// Pay-per-use (Token Utility: consumption lever): set to { paymentId, refId,
	// settledAt, redeemed? } once a non-holder's settled $THREE payment is accepted
	// in lieu of holding. The payment is validated at the gate, claimed atomically
	// just before dispatch, and released if the generation fails before delivery.
	let paidHigh = null;

	// Prepaid-credit lane (pay_with:'credits'): set to { user, action, ref,
	// ledgerId?, chargedUsd? } once a signed-in user opts to spend their credit
	// balance instead of holding $THREE or paying per-call. Validated at the gate,
	// debited just before dispatch, refunded if the generation fails.
	let creditsCharge = null;

	// Fingerprint for in-flight request coalescing, set once the lane is resolved
	// below. Null disables coalescing (high tier, which is paid/gated per caller and
	// must never hand one payer's job to another).
	let requestHash = null;

	// The geometry path is BYOK-only: no free model does native text→geometry.
	// So when the caller didn't explicitly pick a backend and has no key for the
	// default geometry engine, transparently serve the free image lane (NVIDIA
	// NIM on draft, TRELLIS otherwise) instead of a dead "needs key" error. The
	// platform works with zero setup; Meshy/Tripo/Rodin stay fully selectable the
	// moment a key is present or a backend is explicitly chosen.
	const backendExplicit = Boolean(body?.backend && BACKENDS[body.backend]);
	// An explicitly named lane is honoured everywhere except where its model
	// licence excludes the requester's territory. Say so, and name the lane that
	// serves the same request there, instead of silently swapping the engine.
	if (backendExplicit && !laneAllowedInTerritory(body.backend, country)) {
		return json(res, 403, {
			error: 'region_restricted',
			backend: body.backend,
			message: regionRestrictedMessage(country),
			retry_backends: retryBackendSuggestions({ hasImage: isImageMode, country }),
		});
	}
	if (path === 'geometry' && !backendExplicit) {
		const defaultByok = BACKENDS[backendId]?.byok;
		if (defaultByok) {
			const { key, rejected } = await resolveProviderKeyWithSource(req, body, defaultByok);
			if (rejected) return json(res, 401, rejectedKeyBody(KEY_SHAPES[defaultByok]?.label, rejected));
			if (!key) {
				path = 'image';
				backendId = resolveBackendId({ path, tier, userImages: isImageMode, subjectClass, country, freeOnly });
			}
		}
	}

	// Health-aware lane selection: when the caller didn't name a backend, consult a
	// cheap, cached liveness snapshot of the free lanes and skip any our probe (or a
	// recent submit failure) marks down: so a cold or unreachable self-host worker
	// is routed AROUND before submit, not failed-over after. Only the platform free
	// lanes (image/sketch) are candidates; geometry is BYOK and unaffected. Pure
	// best-effort: any snapshot error leaves the env-resolved backendId in place, so
	// a deployment with no telemetry behaves exactly as before. The snapshot is also
	// reused below to decide an honest cold-start ETA without a second probe.
	let laneHealth = {};
	if (!backendExplicit && (path === 'image' || path === 'sketch')) {
		try {
			const candidates = freeLaneCandidates(path, tier.id, isImageMode, subjectClass, country);
			if (candidates.length) {
				// The paid standing default rides along so a tripped paid account
				// (forge-capacity.js) reads down and the resolver keeps a free lane.
				const snap = await laneHealthSnapshot([...candidates, ...(DEFAULT_BACKEND_FOR_PATH[path] ? [DEFAULT_BACKEND_FOR_PATH[path]] : [])]);
				laneHealth = snap.statusMap;
				const healthAware = resolveBackendIdWithHealth({
					path,
					tier,
					userImages: isImageMode,
					health: laneHealth,
					subjectClass,
					country,
					freeOnly,
				});
				if (BACKENDS[healthAware]) backendId = healthAware;
			}
		} catch (err) {
			console.warn(`[forge] lane-health routing skipped: ${err?.message || err}`);
		}
	}

	// Paid-first mode: the page sends its preselected engine by name, so the paid
	// lane is a default here even when it is named. Once the account is known to be
	// out of credit the request starts on a free engine instead of being refused.
	const freeDefault = () =>
		resolveBackendIdWithHealth({ path, tier, userImages: isImageMode, health: laneHealth, subjectClass, country, freeOnly: true });
	let paidFirstPick = paidFirst() && !freeOnly && path === 'image' && backendId === 'trellis';
	if (paidFirstPick && (await paidLaneDown())) {
		paidFirstPick = false;
		backendId = freeDefault();
	}

	const coldStartFor = laneColdStart;

	// House-key billing/gate awareness, resolved once, for Tripo only (the one
	// backend with a house-key lane right now): the SAME priority order (inline,
	// then user session, then house env var) the BYOK dispatch below uses, so the
	// $THREE gate and the actual dispatch always agree on who is paying. An
	// inline or user key here always wins; this only flips true when the request
	// falls through to the platform's own key, in which case the resolved key is
	// cached here so the dispatch below doesn't re-run the session/DB lookup.
	let usingTripoHouseKey = false;
	let resolvedTripoKey = null;
	if (BACKENDS[backendId]?.byok === 'tripo' && BACKENDS[backendId]?.houseKeyEnv) {
		resolvedTripoKey = await resolveProviderKeyWithSource(req, body, 'tripo');
		if (resolvedTripoKey.rejected) {
			return json(res, 401, rejectedKeyBody(KEY_SHAPES.tripo.label, resolvedTripoKey.rejected));
		}
		usingTripoHouseKey = resolvedTripoKey.source === 'house';
	}

	// Content-addressed result cache (see _lib/forge-cache.js): a text→3D request
	// on a platform-keyed lane (never BYOK: that spends the caller's own account,
	// so it must never be replayed to a stranger) can be served instantly from a
	// prior identical generation instead of re-running the GPU pipeline. Captured
	// once, before any lane-failover churn reassigns `backendId` below, so the
	// same cache key is used to both look up and (on completion) store this
	// request's result: a failover to a different lane just means a miss, never
	// a wrong hit. `force_regenerate: true` skips the read (a fresh run is still
	// written back, keeping the cache warm). High tier is paid/gated per caller
	// and is never cached, matching the module's own privacy boundary.
	const cacheEligible = !isImageMode && tier.id !== 'high' && BACKENDS[backendId]?.byok === false;
	const forceRegenerate = body?.force_regenerate === true;
	// What makes this request the same as another one, and who may be handed its
	// result (_lib/forge-request-identity.js). Shared by the result-cache key and
	// the in-flight coalescing hash below, so the two can never disagree. A
	// request that did not ask to be public is keyed to its own requester, and
	// every cache read is checked against the creation row, so a model removed
	// or made private since it was cached is never served.
	const requestViewer = { userId: await sessionUserIdFromReq(req), clientKey: clientKeyFrom(req) };
	const requestIdentity = {
		aspectRatio: VALID_ASPECT.has(body?.aspect_ratio) ? body.aspect_ratio : DEFAULT_ASPECT_RATIO,
		director: body?.director,
		scope: requestScope({ visibility: body?.visibility, ...requestViewer, actingFor: actingForOf(req), internal: isShowcaseSeedRequest(req) }),
	};
	const cacheKey = cacheEligible
		? forgeResultCacheKey({ path, tier, backend: backendId, prompt, options: opts, ...requestIdentity })
		: null;
	const sendCachedResult = (cached) =>
		json(res, 200, {
			job_id: null,
			creation_id: null,
			status: 'done',
			glb_url: cached.glb_url,
			durable: true,
			cached: true,
			cached_at: cached.cached_at,
			mode: 'text_to_3d',
			path: cached.path || path,
			tier: cached.tier || tier.id,
			backend: cached.backend || backendId,
			prompt: prompt || null,
			quality: cached.quality || null,
			// Cache lookup runs before any lane failover, so `backendId` here is
			// still the originally requested lane; a hit only exists because a
			// prior run with this exact (pose included) cache key already
			// generated it under that same lane.
			options: opts.hasOptions
				? summarizeForgeOptions(opts, { poseApplied: Boolean(opts.pose) && poseControlFor(backendId) })
				: undefined,
		});
	if (cacheKey && !forceRegenerate) {
		const cached = await getCachedForgeResult(cacheKey, { viewer: requestViewer });
		if (cached) return sendCachedResult(cached);
	}

	// $THREE hold-to-access gate (Token Utility v1): the High tier (200k poly +
	// PBR, textured) is the platform's premium quality tier. It now runs on a
	// free-for-us engine (HuggingFace Hunyuan3D) like every other tier, so this is
	// a pure monetization gate: we charge for higher quality, not to recover
	// vendor spend: reserved for holders (Bronze+, $25 hold) or a presented tier
	// pass, otherwise a hold-or-pay 402. BYOK backends are exempt (the caller pays
	// their own vendor key: key-gated, not hold-gated). Draft and Standard are
	// never gated, and internal cron seed jobs bypass it entirely.
	// requireFeatureAccess writes the 402 (three_hold_required) itself and returns
	// { ok:false }; on a holder it writes nothing and lets the job proceed.
	if (tier.id === 'high' && (BACKENDS[backendId]?.byok === false || usingTripoHouseKey) && !isInternalSeedRequest(req)) {
		// Consumption lever: a non-holder may present a settled $THREE payment
		// (payment_id + the client nonce it was bound to) to satisfy the gate per
		// generation instead of holding. Validate it read-only here; the single-use
		// claim is taken atomically just before dispatch (see paidHigh below). A
		// missing/invalid proof falls through to the normal hold-or-pay 402.
		const payWith = typeof body?.pay_with === 'string' ? body.pay_with.toLowerCase() : '';
		const paymentId = typeof body?.payment_id === 'string' ? body.payment_id.trim() : '';
		const refId = typeof body?.ref_id === 'string' ? body.ref_id.trim() : '';
		if (payWith === 'credits') {
			// Prepaid-credit lane: a signed-in user spends their balance instead of
			// holding $THREE or paying per-call. Affordability is checked here; the
			// single-use debit happens just before dispatch and is refunded if the
			// job fails (see creditsCharge in the try/finally below). A machine
			// client pays with an API key carrying avatars:write (forge-credit-payer.js).
			const payer = await resolveForgeCreditPayer(req);
			if (!payer.ok) {
				return json(res, payer.status, {
					error: payer.error,
					feature: 'forge.high',
					top_up_url: '/credits',
					message: payer.message,
				});
			}
			const creditUser = payer.user;
			let priceUsd;
			try {
				priceUsd = (await quoteCreditsForAction({ user: creditUser, action: 'forge.high' })).usd;
			} catch {
				priceUsd = Number(priceForAction('forge.high').usd) || 0;
			}
			const acct = await getCreditAccount(creditUser.id);
			if (acct.balanceUsd < priceUsd) {
				return json(res, 402, {
					error: 'insufficient_credits',
					feature: 'forge.high',
					price_usd: priceUsd,
					balance_usd: acct.balanceUsd,
					top_up_url: '/credits',
					message: `Generating a High model costs $${priceUsd.toFixed(2)} in credits, your balance is $${acct.balanceUsd.toFixed(2)}. Top up to continue.`,
				});
			}
			creditsCharge = { user: creditUser, action: 'forge.high', ref: refId || randomUUID() };
		} else if (paymentId && refId) {
			try {
				const proof = await assertForgePayment({ paymentId, refId });
				paidHigh = { paymentId, refId, settledAt: proof.payment.settledAt };
			} catch (err) {
				// A presented-but-invalid proof is a designed, recoverable state: the
				// client can pay again (pay_per_use) or hold. Carry the price so the UI
				// can re-offer Pay without another round-trip.
				let usd = null;
				try {
					usd = Number(priceForAction('forge.high').usd) || null;
				} catch {
					usd = null;
				}
				return json(res, err.status || 402, {
					error: err.code || 'payment_invalid',
					feature: 'forge.high',
					get_three_url: '/three-token',
					pay_per_use: usd ? { action: 'forge.high', usd } : null,
					...(err.retryAfter ? { retry_after: err.retryAfter } : {}),
					message: err.message || 'That $THREE payment could not be verified.',
				});
			}
		} else {
			const gate = await requireFeatureAccess(req, res, 'forge.high', { body });
			if (!gate.ok) return; // 402 three_hold_required already sent
		}
	}

	// The waiting line: while the reference-image rung is saturated a text request
	// gets a real place and wait instead of a race, before any allowance is spent,
	// and a background job yields. An attempt the rung refuses after the charge is
	// a 429, which hands the charge back, so the turn is charged once.
	line.identity = lineIdentityFor({
		accountId: isInternalSeedRequest(req) ? null : await lineAccountFor(req),
		onBehalf: isInternalSeedRequest(req) ? req.headers['x-forge-on-behalf'] : null,
		clientKey: clientKeyFrom(req),
		ipHash: hashIp(ip),
	});
	if (needsReferenceRung({ isImageMode, path, backendId, byok: Boolean(BYOK_PROVIDER_FACTORIES[BACKENDS[backendId]?.byok]) })) {
		const gate = await gateReferenceRung(line.identity, { platformJob: isBackgroundRequest(req) });
		if (gate.answer) return json(res, gate.answer.status, gate.answer.body, gate.answer.headers);
		line.inLine = gate.inLine;
	}

	const backendMeta = BACKENDS[backendId];
	// A person who gets the paid engine by default keeps the free allowance they
	// already have; the spend caps below decide whether the paid engine is used.
	const isFreeLane = backendMeta?.free === true || paidFirstPick;
	if (!isInternalSeedRequest(req)) {
		// Per account: a person keeps their allowance across networks, and a
		// shared IP (an office, a campus, a mobile carrier) no longer pools
		// strangers into one bucket.
		const accountId = await sessionUserIdFromReq(req);
		const rlKey = accountId ? `user:${accountId}` : ip;
		const rl = isFreeLane
			? await limits.mcp3dGenerateFreeTiered(rlKey, await freeLaneMultiplier(req, body))
			: await limits.mcp3dGenerate(rlKey);
		if (!rl.success) {
			return rateLimited(res, rl, 'Generation limit reached. Try again shortly.', { limit: 'generation_hourly' });
		}
		// Remember how much allowance this charge left, so the quality stage never
		// spends the caller's last generation on an automatic retry.
		noteAllowance(req, rl);
		// Charged up front; handed back when the submit delivers nothing (any 4xx
		// or 5xx: refused, invalid, busy, down), and when its job fails on a later
		// poll (forge-charge-ledger.js).
		const freeMultiplier = isFreeLane ? await freeLaneMultiplier(req, body) : 1;
		refundUnlessServed(res, () =>
			isFreeLane ? limits.mcp3dGenerateFreeRefund(rlKey, freeMultiplier) : limits.mcp3dGenerateRefund(rlKey),
		);
		noteGenerationCharge(res, { hourly: { key: rlKey, free: isFreeLane, multiplier: freeMultiplier } });
		// A service account acting for an X user also draws from that person's
		// own daily bucket, refunded on exactly the paths the hourly charge is.
		if (!(await chargeActingFor(req, res))) return;
		// Forge-in-world: a submit tied to a /play world is also held to the
		// per-player cooldown and the per-world concurrency cap (see the lib).
		const worldId = parseWorldId(body);
		if (worldId === null) {
			return json(res, 400, { error: 'invalid_world', message: 'world must be a world id (letters, digits, : _ . -).' });
		}
		if (worldId) {
			const sessionUser = await sessionUserIdFromReq(req);
			const admit = await admitWorldForge({
				worldId,
				playerKey: sessionUser ? `user:${sessionUser}` : `client:${clientKeyFrom(req)}`,
			});
			if (!admit.ok) {
				return rateLimited(
					res,
					admit.result,
					admit.scope === 'player'
						? 'You just forged one. Wait a moment before forging another.'
						: 'This world is forging as much as it can right now. Try again shortly.',
					{ scope: admit.scope, limit: admit.limit },
				);
			}
			refundUnlessServed(res, admit.refund);
		}
		// Cost circuit breaker: a platform-wide hourly ceiling on PLATFORM-keyed paid
		// generation (the shared Replicate/self-host budget), on top of the per-IP cap
		// above. It stops the influx/abuse failure mode where many callers each stay
		// under their own cap but collectively drain spend. BYOK lanes spend the
		// caller's own key, so the platform-budget ceiling must never throttle them.
		// When it trips the free NVIDIA / HuggingFace lanes stay open, paid capacity
		// degrades, it never dead-ends.
		if (paidFirstPick) {
			// Over a spend cap, the request moves to a free engine rather than failing.
			const dailyKey = accountId ? `user:${accountId}` : clientKeyFrom(req);
			const globalRl = await limits.mcp3dGenerateGlobal();
			const daily = globalRl.success ? await dailyPaidAllowed(dailyKey, { limit: SCALE_LIMITS.paidDailyPerClient }) : null;
			if (daily?.ok) {
				refundIfTurnedAway(res, () => limits.mcp3dGenerateGlobalRefund());
				refundUnlessServed(res, () => dailyPaidRefund(dailyKey));
				noteGenerationCharge(res, { dailyKey });
			} else {
				if (globalRl.success) await limits.mcp3dGenerateGlobalRefund();
				paidFirstPick = false;
				backendId = freeDefault();
				console.warn(`[forge] paid engine over its ${globalRl.success ? 'daily' : 'hourly'} cap; using ${backendId}`);
				if (backendId === 'trellis') {
					return daily
						? dailyLimitReached(res, daily, 'You’ve reached today’s limit for this engine. Try again tomorrow.')
						: rateLimited(res, globalRl, '3D generation is at capacity right now. Try again shortly.', { limit: 'paid_capacity' });
				}
			}
		}
		if (!isFreeLane && !backendMeta?.byok) {
			const globalRl = await limits.mcp3dGenerateGlobal();
			if (!globalRl.success) {
				return rateLimited(
					res,
					globalRl,
					'Paid 3D generation is at capacity right now: switch to a free engine (NVIDIA or Hugging Face), or try again shortly.',
					{ limit: 'paid_capacity' },
				);
			}
			// Turned away after this (the daily cap, a busy provider): the breaker's
			// hit goes back. A job that reached a lane keeps it, since it may have spent.
			refundIfTurnedAway(res, () => limits.mcp3dGenerateGlobalRefund());
			// Per-identity daily ceiling: closes the rotating-IP abuse path the per-IP
			// hourly cap and the global hourly cap leave open (one actor under every
			// per-request limit can still drain paid spend over a day). Keyed by the
			// forge client id. Free and BYOK lanes are never counted.
			// Keyed by account when there is one: the client id is a header the
			// caller picks, so a made-up value must not mint a fresh allowance.
			const dailyKey = accountId ? `user:${accountId}` : clientKeyFrom(req);
			const daily = await dailyPaidAllowed(dailyKey, {
				limit: SCALE_LIMITS.paidDailyPerClient,
			});
			if (!daily.ok) {
				return dailyLimitReached(
					res,
					daily,
					'You’ve reached today’s limit for paid generations. Free engines (NVIDIA, Hugging Face) stay open, or try again tomorrow.',
				);
			}
			refundUnlessServed(res, () => dailyPaidRefund(dailyKey));
			noteGenerationCharge(res, { dailyKey });
		}
	}

	// What the checks below left out of a set of photos, by position, and how many
	// the person supplied: reported back so the page can say which photo and why.
	const suppliedUrls = imageUrls;
	const suppliedViewCount = imageUrls.length;
	let droppedPhotos = [];
	if (isImageMode) {
		if (imageUrls.length > MAX_VIEWS) {
			return json(res, 400, {
				error: 'invalid_image_urls',
				message: `Provide between 1 and ${MAX_VIEWS} reference images.`,
			});
		}
		// Pixal3D's "Match my photo" lane fuses every view it is given, so its cap
		// is tighter than the generic MAX_VIEWS turnaround ceiling (4, not 6), and
		// its optional per-image labels must line up with the images they tag.
		if (backendId === 'pixal3d') {
			if (imageUrls.length > 4) {
				return json(res, 400, {
					error: 'invalid_image_urls',
					message: 'Match my photo accepts 1 to 4 reference images.',
				});
			}
			if (opts.viewLabels && opts.viewLabels.length !== imageUrls.length) {
				return json(res, 400, {
					error: 'invalid_view_labels',
					message: `view_labels must have exactly one entry per image (sent ${imageUrls.length} image(s) and ${opts.viewLabels.length} label(s)).`,
				});
			}
			if (opts.fillOtherSides && imageUrls.length !== 1) {
				return json(res, 400, {
					error: 'invalid_fill_other_sides',
					message: 'fill_other_sides needs exactly one reference image; send one photo and let the worker synthesize the other sides.',
				});
			}
		}
		// Validate every view at the boundary before any of them reach the model.
		for (const u of imageUrls) {
			if (!HTTP_URL_RE.test(u) || u.length > 2048) {
				return json(res, 400, {
					error: 'invalid_image_url',
					message: 'Each reference image must be an http(s) URL under 2048 characters.',
				});
			}
		}
		// The worker fetches each of these from inside our network, so a loopback,
		// link-local (cloud metadata) or private-range target is refused here.
		if (await findUnsafeUrl(imageUrls)) {
			return json(res, 400, {
				error: 'invalid_image_url',
				message: 'Each reference image must point at a publicly reachable host.',
			});
		}
		const badUpload = await verifyUploadedReferences(imageUrls);
		if (badUpload) return json(res, badUpload.status, { error: badUpload.code, message: badUpload.message });
		if (prompt.length > 1000) {
			return json(res, 400, {
				error: 'invalid_prompt',
				message: 'Optional guidance prompt must be 1000 characters or fewer.',
			});
		}

		// Vision pre-check (Consumer 1 of the shared vision helper): catch a photo
		// that can't be reconstructed BEFORE it burns a generation slot. Validates
		// the primary view only. Fail-open: a vision outage returns ok:true and we
		// proceed exactly as before (validateForgeImage owns that contract). The
		// user can override a verdict they disagree with via `skip_validation:true`
		// (e.g. a stylized reference our checker is too cautious about).
		// The sketch path is exempt: a line drawing is exactly what the photo
		// checker is trained to reject, and exactly what TripoSG-scribble wants.
		if (body?.skip_validation !== true && path !== 'sketch') {
			// The forge client key is a hashed client-supplied header, NOT an OAuth
			// client: it has no row in oauth_clients, so it must never land in the
			// FK-constrained usage_events.client_id (that fails the insert and the
			// whole spend event is silently dropped). Attribute it via meta instead.
			// Every view is checked in parallel, not just the primary: a bad
			// secondary angle (blurred, wrong subject, occluded) doesn't merely waste
			// a slot, it actively corrupts multi-view fusion by voting for geometry
			// that isn't there.
			const track = { meta: { forgeClient: clientKeyFrom(req) } };
			// A photo of a different object, or of nothing, adds no coverage: it votes
			// for geometry that is not there. Judged by colour once the background is
			// out, on positive evidence only (an unreadable photo is kept). Positions
			// are the person's own numbering, so the notice can name the photo.
			const matched = await pruneMismatchedPhotos(imageUrls);
			droppedPhotos = matched.dropped.map(({ position, reason }) => ({ position, reason }));
			imageUrls = matched.urls;
			const photoPositions = imageUrls.map((u) => suppliedUrls.indexOf(u) + 1);
			const checks = await Promise.all(imageUrls.map((u) => validateForgeImage(u, { track })));
			// The primary view is load-bearing: if it can't be reconstructed the whole
			// job can't, so reject with the one-click override as before.
			if (!checks[0].ok) {
				return json(res, 422, {
					error: 'image_not_usable',
					issue: checks[0].issue,
					message: checks[0].message,
					subject: checks[0].subject || null,
					// Surfaced so the UI can offer a one-click "generate anyway".
					override: { field: 'skip_validation', value: true },
				});
			}
			// Secondary views are additive coverage: drop any the checker flags
			// rather than fail the job or feed a corrupting view into fusion. The
			// primary always survives, so a single-photo upload is unaffected.
			const usable = imageUrls.filter((_, i) => i === 0 || checks[i].ok);
			imageUrls.forEach((_, i) => {
				if (i > 0 && !checks[i].ok) droppedPhotos.push({ position: photoPositions[i], reason: 'unusable' });
			});
			if (usable.length < imageUrls.length) {
				console.warn(
					`[forge] pruned ${imageUrls.length - usable.length} unusable secondary view(s) before fusion; keeping ${usable.length}`,
				);
				imageUrls = usable;
			}
			// Per-image labels (view_labels) were checked against the full set above;
			// keep each surviving photo's own label so none slides onto its neighbour.
			if (opts.viewLabels && imageUrls.length !== suppliedUrls.length) {
				opts.viewLabels = imageUrls.map((u) => opts.viewLabels[suppliedUrls.indexOf(u)]);
			}
		}
	} else if (prompt.length < 3 || prompt.length > 1000) {
		return json(res, 400, {
			error: 'invalid_prompt',
			message:
				'Describe one subject in 3-1000 characters, or pass image_url / image_urls for image-to-3D.',
		});
	}
	const aspect = VALID_ASPECT.has(body?.aspect_ratio) ? body.aspect_ratio : DEFAULT_ASPECT_RATIO;

	// Sketch→3D is single-view and prompt-conditioned: the drawing is the only
	// input image, and the prompt names what it depicts (TripoSG-scribble is a
	// text+scribble model: without the prompt it has nothing to disambiguate
	// rough strokes against).
	if (path === 'sketch') {
		if (!isImageMode) {
			return json(res, 400, {
				error: 'missing_sketch',
				message: 'Upload a drawing and pass it as image_urls[0] for sketch-to-3D.',
			});
		}
		if (imageUrls.length > 1) {
			return json(res, 400, {
				error: 'invalid_image_urls',
				message: 'Sketch-to-3D takes exactly one drawing.',
			});
		}
		if (prompt.length < 3) {
			return json(res, 400, {
				error: 'invalid_prompt',
				message: 'Say what the sketch depicts (3-1000 characters), the sketch model is prompt-conditioned.',
			});
		}
	}

	// path / tier / backendId were resolved above (the rate limiter is lane-aware).
	// An explicitly selected text-only backend can't serve a photo submission -
	// say so plainly rather than failing upstream with an opaque 422.
	if (isImageMode && BACKENDS[backendId]?.userImages === false) {
		return json(res, 422, {
			error: 'backend_text_only',
			backend: backendId,
			message:
				`${BACKENDS[backendId].label} generates from text prompts only, NVIDIA's hosted preview doesn't accept uploaded photos. ` +
				'Drop the backend field to use the default photo engine, or pick TRELLIS, Meshy, or Tripo.',
		});
	}

	markSubmitStage('submit');
	try {
		// Pay-per-use: claim the settled $THREE payment now, immediately before any
		// provider work, so every cheap failure above (rate limit, moderation, bad
		// input) left the payment reusable. The atomic claim (payment_id PRIMARY KEY)
		// is the single-use source of truth: a concurrent retry of the same payment
		// loses the race and is told the payment is already used. If anything below
		// fails before a model is delivered, the finally releases the claim.
		if (paidHigh && !paidHigh.redeemed) {
			const claim = await redeemForgePayment({
				paymentId: paidHigh.paymentId,
				refId: paidHigh.refId,
				settledAt: paidHigh.settledAt,
			});
			if (!claim.redeemed) {
				return json(res, 409, {
					error: 'payment_already_used',
					feature: 'forge.high',
					get_three_url: '/three-token',
					message:
						'This payment has already been used for a generation. Pay again to generate another High model.',
				});
			}
			paidHigh.redeemed = true;
			notePaidGeneration({ highPaymentId: paidHigh.paymentId });
			recordConversion(req, 'paid_call');
		}

		// Prepaid-credit charge: debit now, immediately before provider work, so
		// every cheap failure above left the balance untouched. Idempotent on the
		// client ref; the finally refunds it if the job fails before delivery.
		if (creditsCharge && !creditsCharge.ledgerId) {
			try {
				const charged = await chargeCreditsForAction({
					user: creditsCharge.user,
					action: creditsCharge.action,
					refType: 'forge',
					refId: creditsCharge.ref,
					idempotencyKey: `forge:credits:${creditsCharge.ref}`,
					meta: { tier: 'high' },
				});
				creditsCharge.ledgerId = charged.ledgerId;
				creditsCharge.chargedUsd = charged.chargedUsd;
				if (charged.chargedUsd > 0) notePaidGeneration({ creditLedgerId: charged.ledgerId });
			} catch (err) {
				if (err.code === 'insufficient_credits') {
					return json(res, 402, {
						error: 'insufficient_credits',
						feature: 'forge.high',
						available_usd: err.available_usd,
						required_usd: err.required_usd,
						top_up_url: '/credits',
						message: `Generating a High model costs ${Number(err.required_usd || 0).toFixed(2)} in credits, your balance is ${Number(err.available_usd || 0).toFixed(2)}. Top up to continue.`,
					});
				}
				throw err;
			}
		}

		// ── Sketch path (TripoSG-scribble, self-host) ───────────────────────────
		// The drawing + prompt go straight to the TripoSG worker's scribble
		// pipeline. Geometry only: no synthesized intermediate view, no textures;
		// the result panel's Retexture/Stylize tools pick up from there.
		if (path === 'sketch') {
			let gcp = null;
			try {
				gcp = createGcpProvider();
			} catch {
				// No worker account on this deployment: the drawing goes straight to the
				// image engines below, like a worker that is configured but down.
			}

			const sketchUrl = imageUrls[0];
			let job;
			try {
				if (!gcp) throw new Error('no sketch worker on this deployment');
				noteSubmitLane('triposg');
				job = await gcp.submit({
					mode: 'sketch',
					sourceUrl: sketchUrl,
					params: {
						prompt,
						target_polycount: opts.targetPolycount ?? tier.polycount,
						tier: tier.id,
						path,
						seed: opts.seed ?? undefined,
					},
				});
			} catch (err) {
				const noWorker = !gcp || err?.code === 'mode_unconfigured';
				// Cool the worker so the next request skips it while it recovers. The
				// drawing is still a picture, so an image lane can build it: try the
				// configured ones before giving up, and only then return a designed,
				// retryable state instead of a raw provider error.
				if (noWorker || isUpstreamUnavailable(err)) {
					if (!noWorker) await coolLaneAfterSubmitFailure('triposg', err);
					console.warn(`[forge] self-host sketch lane unavailable: ${err?.message || err}`);
					// Free engines first: our own workers, then the free Spaces engine (it
					// blocks until the model is ready, so the last-resort walk, which only
					// submits and polls, never asks it), and the paid one only after both.
					const asked = [];
					const handOver = (attempted) =>
						submitLastResortLane({ attempted, country, imageUrl: sketchUrl, prompt, tierId: tier.id, path: 'image', asked });
					let rescued = await handOver(['triposg', 'trellis']);
					if (!rescued) {
						const served = await runHfImageLane({
							req,
							res,
							ip,
							imageUrls: [sketchUrl],
							prompt,
							aspect: null,
							tier,
							path: 'image',
							// A drawing's pencil lines are not the model's colours.
							opts: { ...opts, photoPaint: false },
							extra: { failover_from: 'triposg', failover_note: SKETCH_FALLBACK_NOTE },
						});
						if (served) return;
						rescued = await handOver(['triposg', ...asked]);
					}
					if (rescued) {
						console.warn(`[forge] sketch request served by image lane ${rescued.backend}`);
						const rescuedCreationId = await createCreation({
							clientKey: clientKeyFrom(req),
							userId: await sessionUserIdFromReq(req),
							ipHash: hashIp(ip),
							prompt,
							aspect: null,
							previewImageUrl: sketchUrl,
							replicateJobId: rescued.extJobId,
							textToImageModel: null,
							viewsRequested: 1,
							viewsUsed: 1,
							multiview: false,
							backend: rescued.backend,
							tier: tier.id,
							path: 'image',
						});
						await bindJobToOptions(rescued.handle, opts);
						const rescuedCold = await coldStartFor(rescued.backend);
						return json(res, 200, {
							job_id: rescued.handle,
							creation_id: rescuedCreationId,
							status: 'queued',
							mode: 'image_to_3d',
							path: 'image',
							tier: tier.id,
							backend: rescued.backend,
							prompt,
							preview_image_url: sketchUrl,
							reference_image_urls: [sketchUrl],
							views_requested: 1,
							views_used: 1,
							multiview: false,
							cold_start: rescuedCold,
							cold_start_seconds: rescuedCold ? coldStartSecondsFor(rescued.backend) : undefined,
							eta_seconds: estimateEtaSeconds({ backendId: rescued.backend, tier, cold: rescuedCold }),
							estimated_credits: estimateCredits({ backendId: rescued.backend, path: 'image', tier }),
							options: opts.hasOptions ? summarizeForgeOptions(opts) : undefined,
							failover_from: 'triposg',
							failover_note: SKETCH_FALLBACK_NOTE,
						});
					}
					if (hfLaneWasFull(req)) return hfLaneBusy(req, res, country);
					if (noWorker) {
						return json(res, 501, {
							error: 'backend_unconfigured',
							backend: backendId,
							message: 'The sketch engine is not running on this deployment, and no image engine could take the drawing right now.',
						});
					}
					res.setHeader('retry-after', '20');
					return json(res, 503, {
						error: 'generation_unavailable',
						backend: backendId,
						message:
							'The sketch-to-3D worker is warming up or briefly unavailable. Try again in a moment.',
						retry_after: 20,
					});
				}
				throw err;
			}

			// Wrap the GCP job envelope in a forge token so polling routes back to
			// the GCP provider: same idiom as the Hunyuan3D lane.
			const token = encodeJobToken({ provider: 'gcp', kind: null, taskId: job.extJobId });
			const creationId = await createCreation({
				clientKey: clientKeyFrom(req),
				userId: await sessionUserIdFromReq(req),
				ipHash: hashIp(ip),
				prompt,
				aspect: null,
				previewImageUrl: sketchUrl,
				replicateJobId: job.extJobId,
				textToImageModel: null,
				viewsRequested: 1,
				viewsUsed: 1,
				multiview: false,
				backend: backendId,
				tier: tier.id,
				path,
			});
			await bindJobToOptions(token, opts);

			const sketchCold = await coldStartFor(backendId);
			return json(res, 200, {
				job_id: token,
				creation_id: creationId,
				status: 'queued',
				mode: 'sketch_to_3d',
				path,
				tier: tier.id,
				backend: backendId,
				prompt,
				preview_image_url: sketchUrl,
				reference_image_urls: [sketchUrl],
				cold_start: sketchCold,
				cold_start_seconds: sketchCold ? coldStartSecondsFor(backendId) : undefined,
				eta_seconds: estimateEtaSeconds({ backendId, tier, cold: sketchCold }),
				estimated_credits: estimateCredits({ backendId, path, tier }),
				options: opts.hasOptions ? summarizeForgeOptions(opts) : undefined,
			});
		}

		// ── BYOK geometry-style providers (Meshy / Tripo / Rodin / Stability) ────
		// A native 3D model emits mesh geometry directly: from the prompt
		// (text→geometry) or a single photo (image→3D): with no synthesized
		// intermediate view, so detail isn't capped by one image. These backends
		// have no platform key, except Tripo when TRIPO_API_KEY is set (the house
		// lane, resolved above into resolvedTripoKey/usingTripoHouseKey so this
		// reuses it instead of re-querying). Dispatch is a registry lookup on the
		// backend's `byok` name (Replicate BYOK is handled on the image-intermediate
		// path below: it speaks a different interface).
		const byokProvider = BACKENDS[backendId].byok;
		const byokFactory = BYOK_PROVIDER_FACTORIES[byokProvider];
		if (byokFactory) {
			let key;
			if (byokProvider === 'tripo' && resolvedTripoKey) {
				key = resolvedTripoKey.key;
			} else {
				const found = await resolveProviderKeyWithSource(req, body, byokProvider);
				if (found.rejected) {
					return json(res, 401, rejectedKeyBody(KEY_SHAPES[byokProvider]?.label, found.rejected));
				}
				key = found.key;
			}
			if (!key) return needsKey(res, backendId);

			let gp;
			try {
				gp = byokFactory(key);
			} catch {
				return needsKey(res, backendId);
			}

			let submitted;
			let previewImageUrl = null;
			if (isImageMode) {
				// The native image→3D endpoints reconstruct from a single primary
				// view; multi-view fusion stays on the image/TRELLIS path. The
				// caller's own photo already fixes the subject's pose, so `pose` is
				// never applied here regardless of this backend's poseControl.
				previewImageUrl = imageUrls[0];
				submitted = await gp.imageTo3d({
					imageUrl: previewImageUrl,
					prompt: prompt || undefined,
					tier,
					targetPolycount: opts.targetPolycount ?? undefined,
					seed: opts.seed ?? undefined,
				});
			} else if (typeof gp.textToGeometry === 'function') {
				const poseText = opts.pose && poseControlFor(backendId) ? poseDirective(opts.pose) : null;
				if (poseText) poseApplied = true;
				submitted = await gp.textToGeometry({
					prompt: poseText ? `${prompt}, ${poseText}` : prompt,
					tier,
					targetPolycount: opts.targetPolycount ?? undefined,
					seed: opts.seed ?? undefined,
				});
			} else {
				// Image-only backend (e.g. Stable Fast 3D) asked to run text→3D.
				return json(res, 422, {
					error: 'backend_image_only',
					backend: backendId,
					message: `${BACKENDS[backendId].label} reconstructs from a reference image, attach one, or drop the backend to use a text→3D engine.`,
				});
			}

			const clientKey = clientKeyFrom(req);

			// Synchronous completion (Stable Fast 3D): the provider already persisted
			// the GLB to R2 and handed back a durable url: no task to poll. Record a
			// finished creation and return done so the client skips polling, exactly
			// like the NVIDIA NIM synchronous path.
			if (!submitted.taskId && submitted.resultGlbUrl) {
				const syntheticJob = randomUUID().replace(/-/g, '');
				const creationId = await createCreation({
					clientKey,
					userId: await sessionUserIdFromReq(req),
					ipHash: hashIp(ip),
					prompt: prompt || (isImageMode ? 'image-to-3d' : ''),
					aspect: isImageMode ? null : aspect,
					previewImageUrl,
					replicateJobId: syntheticJob,
					textToImageModel: null,
					viewsRequested: isImageMode ? imageUrls.length : 0,
					viewsUsed: isImageMode ? 1 : null,
					multiview: false,
					backend: backendId,
					tier: tier.id,
					path,
				});
				const durable = await materializeCreation({
					replicateJobId: syntheticJob,
					clientKey,
					userId: await sessionUserIdFromReq(req),
					glbUrl: submitted.resultGlbUrl,
					quality: true,
					compress: opts.compression !== 'none' ? opts.compression : null,
					derivePbr: opts.derivePbr !== false,
					lods: opts.lods === true,
					bbox: opts.bbox ?? null,
				});
				return json(res, 200, {
					job_id: null,
					creation_id: durable?.id ?? creationId,
					status: 'done',
					glb_url: durable?.glbUrl ?? submitted.resultGlbUrl,
					durable: Boolean(durable),
					quality: durable?.quality || null,
					compression: durable?.compression || null,
					options: opts.hasOptions ? summarizeForgeOptions(opts, { poseApplied }) : undefined,
					mode: isImageMode ? 'image_to_3d' : 'text_to_3d',
					path,
					tier: tier.id,
					backend: backendId,
					engine_version: byokProvider === 'tripo' ? tripoModelVersion() : undefined,
					prompt: prompt || null,
					preview_image_url: previewImageUrl,
					reference_image_urls: isImageMode ? [imageUrls[0]] : [],
					eta_seconds: estimateEtaSeconds({ backendId, tier }),
					estimated_credits: estimateCredits({ backendId, path, tier }),
				});
			}

			const token = encodeJobToken({
				provider: byokProvider,
				kind: submitted.kind,
				taskId: submitted.taskId,
			});
			await bindJobToOptions(token, opts);

			// Store the upstream task id as the job handle so findByJob/materialize
			// resolve it on poll, exactly like the Replicate path.
			const creationId = await createCreation({
				clientKey,
				userId: await sessionUserIdFromReq(req),
				ipHash: hashIp(ip),
				prompt: prompt || (isImageMode ? 'image-to-3d' : ''),
				aspect: isImageMode ? null : aspect,
				previewImageUrl,
				replicateJobId: submitted.taskId,
				textToImageModel: null,
				viewsRequested: isImageMode ? imageUrls.length : 0,
				viewsUsed: isImageMode ? 1 : null,
				multiview: false,
				backend: backendId,
				tier: tier.id,
				path,
			});

			return json(res, 200, {
				job_id: token,
				creation_id: creationId,
				status: 'queued',
				mode: isImageMode ? 'image_to_3d' : 'text_to_3d',
				path,
				tier: tier.id,
				backend: backendId,
				engine_version: byokProvider === 'tripo' ? tripoModelVersion() : undefined,
				prompt: prompt || null,
				preview_image_url: previewImageUrl,
				reference_image_urls: isImageMode ? [imageUrls[0]] : [],
				eta_seconds: estimateEtaSeconds({ backendId, tier }),
				estimated_credits: estimateCredits({ backendId, path, tier }),
			});
		}

			// ── Free NVIDIA NIM TRELLIS lane (platform-keyed; direct text→3D) ────────
			// TRELLIS on NIM emits the mesh natively from the prompt (no FLUX
			// intermediate view) and needs no BYOK key. It serves prompt submissions
			// on the image path as the free draft default; photo submissions never
			// resolve here (hosted preview is text-only: see the provider header).
			// The free NVIDIA NIM lane is a flaky synchronous upstream, NVCF can be
			// unreachable, accept the job but drop the request id, or finish with no
			// artifact, and a missing module/key throws on load. Per the free-first
			// "AI must never fail" policy none of these may surface as a dead 502: a
			// failure here transparently degrades to the platform image-intermediate
			// TRELLIS lane so the zero-setup free default still returns a model. Only
			// the unit cost changes, and only when NIM is down. Provenance reports the
			// lane that actually ran (trellis below), so the downgrade is never silent.
			if (backendId === 'nvidia') {
				nvidiaTried = true;
				// Skip the submit-timeout gamble when the lane is in a recent-failure
				// cooldown: go straight to the reconstruct lane instead of re-hanging.
				// BUT only when that reconstruct lane is a real destination: it free-firsts
				// to HuggingFace and then the paid Replicate account, so it's viable when HF
				// is configured OR the paid account isn't itself recorded out-of-credit. When
				// both are gone, skipping NIM would route straight into a dead paid lane and
				// 503 the user: so we ignore the cooldown and give the free lane a real shot.
				const cooldowns = await providersInCooldown([
					NIM_TRELLIS_COOLDOWN_KEY,
					REPLICATE_PAID_COOLDOWN_KEY,
				]);
				const trellisCooling = cooldowns.has(NIM_TRELLIS_COOLDOWN_KEY);
				const reconstructLaneViable =
					backendIsConfigured('huggingface') || !cooldowns.has(REPLICATE_PAID_COOLDOWN_KEY);
				if (trellisCooling && reconstructLaneViable) {
					console.warn('[forge] NVIDIA NIM TRELLIS lane in cooldown; routing to reconstruct lane');
					nimGatewayDegraded = true;
					backendId = 'trellis';
				} else if (await runNvidiaTextLane({ req, res, ip, prompt, aspect, tier, path, opts, cacheKey })) {
					return;
				} else {
					// nvidia failed → fall through to the image-intermediate TRELLIS path
					// below, which gives the prompt a second chance on Replicate. The NVCF
					// gateway is degraded, so the FLUX synthesis below skips its NIM lane too.
					nimGatewayDegraded = true;
					backendId = 'trellis';
				}
			}

			// ── Image-intermediate path (TRELLIS default, or Hunyuan3D self-host) ────
			// Hunyuan3D runs on its own Cloud Run worker (GCP_HUNYUAN3D_URL), never
			// the avatar pipeline controller, whose face pipeline fails every
			// non-face image with "no face detected".
			// Replicate BYOK runs the same reconstruction models on the caller's own
			// Replicate account: resolve their token up front (distinct from the
			// platform-keyed TRELLIS default).
			let byokReplicateKey = null;
			if (backendId === 'replicate_byok') {
				byokReplicateKey = await resolveProviderKey(req, body, 'replicate');
				if (!byokReplicateKey) return needsKey(res, backendId);
			}

			let provider;
			try {
				if (backendId === 'hunyuan3d') {
					// The gcp provider's `hunyuan` mode routes to GCP_HUNYUAN3D_URL
					// (workers/model-hunyuan3d, /infer + /tasks/:id); fail here only
					// so an unconfigured deployment gets the branchable 501 below.
					if (!process.env.GCP_HUNYUAN3D_URL) throw new Error('GCP_HUNYUAN3D_URL is not set');
					provider = createGcpProvider();
				} else if (backendId === 'replicate_byok') {
					provider = createRegenProvider({ apiToken: byokReplicateKey });
				} else if (backendId === 'huggingface') {
					// The free HF Spaces lane is driven by runHfImageLane() below, it
					// creates its own provider. We deliberately do NOT build a Replicate
					// client here: creating one would 503 on a deployment that has no
					// REPLICATE_API_TOKEN, breaking an explicitly-chosen free engine.
				} else if (isSelfHostImageLane(backendId)) {
					// Driven by the dedicated self-host image lane below, which builds
					// its own GCP provider. Same reasoning as huggingface, never build a
					// Replicate client here, or a deployment without REPLICATE_API_TOKEN
					// would 503 on an explicitly-chosen free self-hosted engine.
				} else {
					provider = createRegenProvider();
				}
			} catch {
				// A selected-but-unconfigured self-host backend gets a branchable 501;
				// the default TRELLIS path keeps its existing "not configured" 503.
				if (backendId === 'hunyuan3d') {
					return json(res, 501, {
						error: 'backend_unconfigured',
						backend: 'hunyuan3d',
						message: 'Hunyuan3D self-host is not configured on this deployment.',
					});
				}
				if (backendId === 'replicate_byok') return needsKey(res, backendId);
				// The default TRELLIS (Replicate) provider couldn't be built, no
				// REPLICATE_API_TOKEN. That alone is NOT "unconfigured" when the free
				// HuggingFace Spaces lane is live: a degraded-from-NVIDIA text prompt, or
				// a photo→3D request, must still reconstruct on the free lane rather than
				// dead-ending at a 503. Leave `provider` undefined and fall through, the
				// free-first HF block below serves it, and the `!provider` guard further
				// down raises a designed unavailable state only if every free lane is gone
				// too. Mirrors the self-host TRELLIS failover (provider = undefined) above.
				if (backendId === 'trellis' && backendIsConfigured('huggingface')) {
					provider = undefined;
				} else {
					return unconfigured(res);
				}
		}

		// In-flight coalescing: if an identical (path, tier, backend, prompt, images)
		// request is already generating, hand its job back instead of running the
		// whole FLUX→reconstruct pipeline a second time. Collapses double-clicks and
		// viral-prompt bursts to one generation that N clients poll. Skipped for high
		// tier (paid/gated per caller) so a payment is never shared across users.
		// `force_regenerate` has to skip the coalescing read as well as the result
		// cache read above, or it does not mean what it says: the in-flight record
		// outlives the generation it points at (TTL only, never cleared on success),
		// so within that window a "force a fresh run" submit was still handed the
		// previous job. That is what made the daily smoke test's force_regenerate
		// leg unable to prove generation was alive, and what stopped a user's Retry
		// from ever producing a different model. The hash is still COMPUTED so the
		// fresh job registers under it and later callers can coalesce onto this one.
		if (tier.id !== 'high') {
			requestHash = forgeRequestHash({
				path,
				tier: tier.id,
				backend: backendId,
				prompt,
				images: isImageMode ? imageUrls : null,
				options: opts,
				owner: coalesceOwnerFor({ visibility: body?.visibility, showcase: isShowcaseSeedRequest(req), identity: line.identity }),
				...requestIdentity,
			});
			let existing = forceRegenerate ? null : await coalesceInFlight(requestHash);
			// Stampede guard (_lib/forge-stampede.js): the in-flight record above is
			// only written once a job exists, a minute or more from now for a text
			// prompt. An identical request that arrives in that window waits for the
			// first one instead of starting a second pipeline: it is handed the job
			// the first one starts, or its cached result, or (if the first one
			// failed, or the wait ran out) it carries on and generates itself.
			if (!existing && !forceRegenerate && (await claimGeneration(req, requestHash)) === 'waiter') {
				const settled = await awaitGeneration(requestHash);
				existing = settled.jobHandle || (await coalesceInFlight(requestHash));
				if (!existing && cacheKey) {
					const cached = await getCachedForgeResult(cacheKey, { viewer: requestViewer });
					if (cached) return sendCachedResult(cached);
				}
			}
			if (existing) {
				return json(res, 200, {
					job_id: existing,
					status: 'queued',
					coalesced: true,
					mode: isImageMode ? 'image_to_3d' : 'text_to_3d',
					path,
					tier: tier.id,
					backend: backendId,
					prompt: prompt || null,
					eta_seconds: estimateEtaSeconds({ backendId, tier }),
				});
			}
		}

		// Resolve the reference views: supplied directly (image→3D) or a single
		// view synthesized from the prompt (text→3D). `referenceImageUrl` is the
		// primary view: the durable preview + the synthesis target.
		let referenceImageUrl;
		// What we ECHO and STORE for the reference view, as opposed to what we send
		// the reconstructor. They differ in exactly one case: a storage outage makes
		// referenceImageUrl an inline data URI (see _lib/image-persist.js), which the
		// worker must receive and which must never reach the response body or the
		// forge_creations row, where a multi-megabyte base64 string would bloat every
		// poll payload and the database. Null there means "no durable preview", which
		// is the truth: nothing was parked.
		let reportableRefUrl = null;
		let textToImageModel;
		let views;
		// The prompt the art director actually handed to the reference painter, when
		// it differs from what the user typed. Surfaced on the response as
		// `directed_prompt` so /forge can show "what we actually asked the model"
		// instead of leaving the rewrite invisible. Null means the raw prompt was
		// used verbatim (director off, no rewrite, or the pass failed soft).
		let directedPrompt = null;
		// Why: the truthful record of the direction step, so the page can tell
		// "the director rewrote it" from "the director was unavailable".
		let direction = null;
		if (isImageMode) {
			views = imageUrls;
			referenceImageUrl = imageUrls[0];
			reportableRefUrl = referenceImageUrl;
			textToImageModel = null;
		} else {
			// Granite art-director pass (on by default; pass director:false to skip):
			// rewrites the raw prompt into a richer, single-subject spec (form,
			// per-part PBR materials, photoreal-by-default cues, composition
			// constraints) before it drives the FLUX/Vertex reference image, the
			// same director the free MCP tools use. Fail-soft: any failure (chat
			// lane down, timeout) silently keeps the raw prompt, so running it by
			// default can only ever help, never break, a generation, and it rides
			// the free-first LLM chain, so it costs no GCP/vendor spend. This is the
			// single biggest lever on "does this look like a real photograph"
			// available before the reference image is even generated.
			markSubmitStage('direction');
			// Known marks resolve deterministically; otherwise the director gets one
			// short budget (FORGE_DIRECTOR_BUDGET_MS) and skips cooled providers
			// without a network call, so a dead chat chain costs milliseconds.
			const directionRun = await directForReference(prompt, {
				enabled: body?.director !== false,
				direct: directPrompt,
			});
			let promptForReference = directionRun.prompt;
			direction = directionRun.direction;
			// Pose directive, appended AFTER the director rewrite so it survives
			// verbatim into the reference image. Baked into the synthesized image's
			// pixels, so it applies no matter which image-conditioned backend this
			// request ultimately lands on (including a later lane failover).
			if (opts.pose && poseControlFor(backendId)) {
				const poseText = poseDirective(opts.pose);
				if (poseText) {
					promptForReference = `${promptForReference}, ${poseText}`;
					poseApplied = true;
				}
			}
			// Report the rewrite only when it actually changed the brief, an
			// unchanged value means the model saw exactly what the user typed.
			if (promptForReference && promptForReference !== prompt) directedPrompt = promptForReference;
			// Milestone 1: the director pass is over. Crumb it before the (much
			// longer) image synthesis starts so the page can retire that stage and
			// show the real rewrite instead of holding it for the whole request.
			recordForgeProgress(progressId, 'directed', { directed_prompt: directedPrompt, direction }).catch(() => {});
			// Seed the reconstruction reference from the dedicated Vertex-Gemini
			// photoreal module when it is live, so a text prompt reconstructs from the
			// most photoreal single view we can synthesize. Fail-open: an absent module
			// or a Vertex outage transparently falls back to the standing text→image
			// provider (FLUX/Imagen/NIM), so this path runs identically either way.
			markSubmitStage('reference');
			const synthesized = await seedReferenceImage({
				prompt: promptForReference,
				aspect,
				skipNim: nimGatewayDegraded,
				seed: opts.seed ?? undefined,
			});
			await referenceServed(line).catch(() => {});
			referenceImageUrl = synthesized.imageUrl;
			textToImageModel = synthesized.model;
			views = [referenceImageUrl];
			reportableRefUrl = isInlineImageRef(referenceImageUrl) ? null : referenceImageUrl;
			// The reference view came back inline because object storage refused to
			// park it (see _lib/image-persist.js). Our own GPU workers decode a data
			// URI, so those lanes carry on untouched; a third-party reconstructor
			// fetches a URL and cannot, so it is refused here with the actual cause
			// rather than being handed a data URI it will reject opaquely. Before
			// this branch existed the storage error escaped raw, and every text→3D
			// caller was told to "check your secret access key and signing method".
			if (isInlineImageRef(referenceImageUrl) && !backendAcceptsInlineViews(backendId)) {
				return json(res, 503, {
					error: 'storage_unavailable',
					message:
						'Our image storage is not accepting writes right now, so this engine cannot be given the reference view. Try again on the free built-in engine, or retry shortly.',
					backend: backendId,
					retryable: true,
					retry_backends: retryBackendSuggestions({ attempted: [backendId], hasImage: false, country }).filter(
						backendAcceptsInlineViews,
					),
				});
			}
			// Milestone 2: the reference view exists. This is the one the user is
			// really waiting to see, and it is now minutes-fresh rather than
			// arriving with the job id at the end of the request.
			recordForgeProgress(progressId, 'reference', {
				preview_image_url: reportableRefUrl,
				text_to_image_model: textToImageModel,
			}).catch(() => {});
		}

		// Multi-view conditioning: rotate the primary view (the caller's uploaded
		// photo, or the synthesized reference for a text prompt) into side + back
		// turnaround views (Vertex Gemini edit lane) so the self-host TRELLIS
		// worker fuses real coverage instead of hallucinating the subject's unseen
		// sides. A single-photo upload used to skip this and shipped with a
		// smeared, hollowed-out back for exactly that reason; text prompts always
		// had it. Only the fusing lane benefits (every other reconstruct lane
		// conditions on the primary view alone), draft keeps its single-view
		// speed, and a caller who supplied multiple calibrated views keeps exactly
		// those. Best-effort: a failed view just means fewer views, never a
		// failed generation.
		// An inline reference view (storage outage) is skipped here on purpose: the
		// turnaround lane edits an image it fetches by URL, so it can only fail, and
		// paying a Vertex round trip to learn that would just slow the one path still
		// able to deliver a mesh. Single-view reconstruction still runs.
		// A lane that reads one image is handed the one that shows the object best
		// (the front view) and the response says so, rather than shipping the rest
		// along and letting the page claim coverage nobody used.
		const singleView = narrowToSingleView({
			views,
			labels: opts.viewLabels,
			backendId,
			engineLabel: BACKENDS[backendId]?.label,
		});
		if (singleView.views !== views) {
			views = singleView.views;
			referenceImageUrl = views[0];
			reportableRefUrl = referenceImageUrl;
		}
		// Bounded and fail-open: whatever the painter does (throws, throttles, hangs,
		// answers with a blank or foreign picture) the job carries on at once with the
		// views it already holds. Only the views that pass the checks are fused.
		if (backendId === 'trellis_selfhost' && tier.id !== 'draft' && views.length === 1 && !isInlineImageRef(referenceImageUrl)) {
			markSubmitStage('views');
		}
		const turnaround = await extendWithTurnaroundViews({
			views,
			referenceImageUrl,
			backendId,
			tierId: tier.id,
			synthesize: (url) => synthesizeTurnaroundViews(url, { userId: requestViewer.userId }),
		});
		views = turnaround.views;
		const viewsNote = [
			singleView.note,
			droppedViewsNote(droppedPhotos, { total: suppliedViewCount }),
		]
			.filter(Boolean)
			.join(' ');
		// Milestone 3: every view the reconstructor will fuse now exists, so the
		// remaining wait is the GPU itself. Only crumbed when the lane actually
		// painted extra views, so a single-view lane never shows a stage it skipped.
		if (views.length > 1) {
			recordForgeProgress(progressId, 'views', { view_count: views.length }).catch(() => {});
		}
		// Milestone 4: every image the reconstructor needs is in the bucket and the
		// request is handing the job to a GPU lane. Everything after this point is
		// the engine's own queued/running reporting, which the page already polls.
		recordForgeProgress(progressId, 'submitting', {}).catch(() => {});
		markSubmitStage('submit');

		// Explicitly chosen free HuggingFace lane. Unlike the trellis free-first
		// path below: which degrades to the paid Replicate lane when the free
		// Spaces are down: an explicit pick of the FREE engine must never silently
		// fall through to a paid lane: that would spend credits the user
		// deliberately opted out of. So we run the free Spaces and, if every one is
		// busy/down, return a designed error the UI can act on (retry / switch engine).
		//
		// Self-hosted TRELLIS image-to-3D lane (platform-keyed; native single-hop).
		// Our own Microsoft TRELLIS worker (workers/model-trellis) reconstructs a
		// textured mesh DIRECTLY from the primary reference view -- the user's photo,
		// or the FLUX-synthesized view for a text prompt -- with no vendor cost. This
		// is the native single-hop image-to-3D NVIDIA's hosted preview can't do (it
		// rejects user images); a self-deployed NIM accepts them. Async like the
		// sketch lane: returns a poll token that routes back through the gcp provider's
		// status(). Reached on an explicit pick OR as the preferred free image lane
		// (FREE_FALLBACK_FOR_PATH) when MODEL_TRELLIS_URL is configured.
		//
		// The Modly lanes (workers/modly: TripoSG, Hunyuan3D 2 Mini Turbo) ride the
		// same block. They are explicit picks or late free fallbacks, and when their
		// worker is down the request retries on TRELLIS.2, then TRELLIS v1.
		// Health gate for "Match my photo": when the lane's recent worker-attributable
		// success rate is low, send the photo straight to the standard TRELLIS lane
		// (same request it already gets for photos) and say so in the response.
		if (backendId === 'pixal3d' && backendIsConfigured('trellis_selfhost')) {
			const gate = await pixal3dLaneHealth();
			if (gate.gated) {
				laneFallback = { from: 'pixal3d', to: 'trellis_selfhost', reason: gate.reason };
				backendId = 'trellis_selfhost';
			}
		}
		if (isSelfHostImageLane(backendId)) {
			let gcp;
			try {
				gcp = createGcpProvider();
			} catch {
				return json(res, 501, {
					error: 'backend_unconfigured',
					backend: backendId,
					message: `${selfHostLaneName(backendId)} is not configured on this deployment.`,
				});
			}

			let job;
			let selfHostTrellisFailed = false;
			// TRELLIS.2 leads; when it is unavailable the same request retries on the
			// TRELLIS v1 worker, which holds the same reference views. A Modly lane
			// retries on TRELLIS.2 first.
			for (;;) {
				try {
					noteSubmitLane(backendId);
					job = await gcp.submit(MODLY_LANES.includes(backendId) ? {
						mode: backendId,
						sourceUrl: referenceImageUrl,
						params: {
							images: views,
							seed: opts.seed ?? undefined,
							// The worker maps the tier to its sampler budget and decimates
							// the mesh to this face count after a repair pass.
							tier: tier.id,
							target_polycount: opts.targetPolycount ?? tier.polycount,
						},
					} : backendId === 'trellis2' ? {
						mode: 'trellis2',
						sourceUrl: referenceImageUrl,
						params: {
							images: views,
							seed: opts.seed ?? undefined,
							// Voxel resolution: an explicit request value, else the worker maps
							// the tier (draft 512, standard and high 1024).
							resolution: opts.resolution ?? undefined,
							tier: tier.id,
							// Bake overrides. Absent, the resolution preset decides
							// (512: 2048 px and 300k faces, 1024 and 1536: 4096 px).
							texture_size: opts.textureSize ?? undefined,
							decimation_target: opts.targetPolycount ?? undefined,
							// Per-stage sampler steps and guidance (the TRELLIS.2 lab).
							sampler: opts.sampler ?? undefined,
						},
					} : backendId === 'pixal3d' ? {
						mode: 'pixal3d',
						sourceUrl: referenceImageUrl,
						params: {
							// Unlike every other lane above, Pixal3D actually fuses every view
							// in this array (up to 4) instead of reading the first one alone,
							// the whole point of the "Match my photo" lane. view_labels tags
							// each entry front/back/left/right; omitted, the worker infers the
							// front view from the camera estimator. fill_other_sides asks it to
							// synthesize the other three sides from a single photo instead.
							images: views,
							view_labels: opts.viewLabels ?? undefined,
							fill_other_sides: opts.fillOtherSides || undefined,
							seed: opts.seed ?? undefined,
							// Voxel resolution: an explicit request value (1024 or 1536), else
							// the worker maps the tier (draft/standard 1024, high/max 1536).
							resolution: opts.resolution ?? undefined,
							tier: tier.id,
							texture_size: opts.textureSize ?? undefined,
							decimation_target: opts.targetPolycount ?? undefined,
						},
					} : backendId === 'anigen' ? {
						mode: 'anigen',
						sourceUrl: referenceImageUrl,
						params: {
							// The worker reads only the first view; it predicts mesh, joint
							// skeleton and skin weights together, so the result needs no
							// separate rerig call.
							images: views,
							seed: opts.seed ?? undefined,
						},
					} : backendId === 'partcrafter' ? {
						mode: 'partcrafter',
						sourceUrl: referenceImageUrl,
						params: {
							// The worker reads only the first view; it decodes N named
							// part nodes in a single pass, ready for Restyle Studio's
							// per-part edit flow with no separate segmentation call.
							images: views,
							num_parts: opts.numParts ?? undefined,
							seed: opts.seed ?? undefined,
						},
					} : {
						mode: 'trellis',
						sourceUrl: referenceImageUrl,
						params: {
							images: views,
							seed: opts.seed ?? undefined,
							// Tier-scaled sampler/export budgets: this is where standard/high
							// actually buy more quality on our own GPU (steps, kept geometry,
							// texture resolution) instead of only a bigger advertised polycount.
							quality: selfhostQualityForTier(tier.id),
							// Background pre-matting via the worker's sibling rembg service
							// (RMBG-2/isnet). A busy background (the classroom behind the
							// subject) separates poorly in TRELLIS's internal cutout and bleeds
							// into the fused geometry; a clean alpha cutout of every view before
							// fusion removes that.
							//
							// This used to be gated to real user photos, on the reasoning that a
							// text→3D reference is "already synthesized on a plain background".
							// Measured on 2026-09-08, that premise is false: plain is not
							// transparent, and the reconstruction happily fuses the plain
							// backdrop in as geometry. Six text personas rendered through this
							// exact path produced a figure standing on a full-footprint slab of
							// reconstructed backdrop in four of six cases, twice losing the
							// figure entirely (bbox 0.966 x 0.01 x 1: a bare plane, no person).
							// Evidence: prompts/quality-bar/_generated/10/pass-2026-09-08/.
							// So text→3D gets the same cutout; draft stays fast (single view,
							// no matte). Worker-side it is best-effort either way: a rembg miss
							// falls back to the original image, never failing the generation.
							matte: tier.id !== 'draft',
						},
					});
				} catch (err) {
					if (err?.code === 'mode_unconfigured') {
						return json(res, 501, {
							error: 'backend_unconfigured',
							backend: backendId,
							message:
								`${selfHostLaneName(backendId)} is not configured on this deployment (the worker URL is not set).`,
						});
					}
					// A genuine config/input fault surfaces as-is. An upstream blip (the
					// worker is cold, restarting, throttled, or briefly unreachable) must
					// not fail a request another lane can serve: cool this lane so the next
					// request skips it, then fail over below to our other self-host worker
					// (Hunyuan3D) or the standing reconstruct chain (which free-firsts to HF
					// and only then the paid lane). We already hold the reference views, so
					// the next lane reconstructs from exactly the same input.
					if (!isUpstreamUnavailable(err)) throw err;
					await coolLaneAfterSubmitFailure(backendId, err);
					handoverAttempted = [...(handoverAttempted || []), backendId];
					// Pixal3D is the opt-in "match my photo" fidelity lane and never a
					// failover target: TRELLIS reads only the first photo, so quietly
					// handing the job to it would return a single-view model while the
					// response still claimed multi-view. Surface the state instead and let
					// the caller choose another engine. A worker Google's front end refused
					// is offline until someone reconfigures it, so no retry is offered.
					if (backendId === 'pixal3d' && err?.frontEndRefusal) {
						console.warn('[forge] self-host pixal3d lane unreachable (front-end 404); reporting it offline');
						return json(res, 503, {
							error: 'lane_offline',
							backend: backendId,
							message:
								'Match my photo (Pixal3D) is offline right now and retrying will not help. Switch to another engine to build this model.',
							retryable: false,
							retry_backends: retryBackendSuggestions({ attempted: [backendId], hasImage: true, country }),
						});
					}
					if (backendId === 'pixal3d') {
						console.warn(`[forge] self-host pixal3d lane unavailable (${err?.providerStatus || err?.code}); not failing over, it is opt-in`);
						res.setHeader('retry-after', '30');
						return json(res, 503, {
							error: 'lane_unavailable',
							backend: backendId,
							message:
								'Match my photo (Pixal3D) is busy or warming up right now. Try again in a moment, or switch to another engine.',
							retry_after: 30,
							retryable: true,
							retry_backends: retryBackendSuggestions({ attempted: [backendId], hasImage: true, country }),
						});
					}
					console.warn(
						`[forge] self-host ${backendId} lane unavailable (${err?.providerStatus || err?.code}); failing over to the next image lane`,
					);
					const nextLane = nextSelfHostImageLane(backendId);
					if (nextLane) {
						backendId = nextLane;
						continue;
					}
					selfHostTrellisFailed = true;
				}
				break;
			}

			if (!selfHostTrellisFailed) {
				// Wrap the gcp job envelope in a forge token so polling routes back to the
				// gcp provider -- same idiom as the sketch and Hunyuan3D lanes.
				const token = encodeJobToken({ provider: 'gcp', kind: null, taskId: job.extJobId });
				const clientKey = clientKeyFrom(req);
				const creationId = await createCreation({
					clientKey,
					userId: await sessionUserIdFromReq(req),
					ipHash: hashIp(ip),
					prompt: prompt || (isImageMode ? 'image-to-3d' : ''),
					aspect: isImageMode ? null : aspect,
					previewImageUrl: reportableRefUrl,
					replicateJobId: job.extJobId,
					textToImageModel: isImageMode ? null : textToImageModel,
					viewsRequested: Math.max(views.length, isImageMode ? suppliedViewCount : 0),
					viewsUsed: job.viewsUsed ?? views.length,
					multiview: views.length > 1,
					sourceImageUrls: views,
					backend: backendId,
					tier: tier.id,
					path,
				});
				await registerInFlight(requestHash, token);
				await publishGeneration(req, token);
				if (cacheKey) await bindJobToCacheKey(token, cacheKey);
				await bindJobToOptions(token, opts);

				const cold = await coldStartFor(backendId);
				return json(res, 200, {
					job_id: token,
					lane_fallback: laneFallback || undefined,
					creation_id: creationId,
					status: 'queued',
					mode: isImageMode ? 'image_to_3d' : 'text_to_3d',
					path,
					tier: tier.id,
					backend: backendId,
					prompt: prompt || null,
					directed_prompt: directedPrompt,
					direction,
					preview_image_url: reportableRefUrl,
					reference_image_urls: views,
					...viewsReport({
						requested: Math.max(views.length, isImageMode ? suppliedViewCount : 0),
						used: job.viewsUsed ?? views.length,
						note: viewsNote,
						dropped: droppedPhotos,
					}),
					text_to_image_model: isImageMode ? null : textToImageModel,
					cold_start: cold,
					cold_start_seconds: cold ? coldStartSecondsFor(backendId) : undefined,
					options: opts.hasOptions ? summarizeForgeOptions(opts, { poseApplied }) : undefined,
					eta_seconds: estimateEtaSeconds({ backendId, tier, cold }),
					estimated_credits: estimateCredits({ backendId, path, tier }),
				});
			}

			// Fail over from the down self-host TRELLIS worker. Prefer our other
			// self-host GPU lane (Hunyuan3D) when it's wired; otherwise hand off to the
			// standing reconstruct chain (backend 'trellis'), which free-firsts to the
			// HuggingFace Spaces lane and only then the paid Replicate account. Falls
			// through (no return) into the lane blocks below; provenance reports the
			// lane that actually runs, so the failover is never silent.
			// A Hunyuan3D lane that is unconfigured, cooled by another request or over
			// its handover budget costs no request: submitLaneUsable decides offline.
			if (await submitLaneUsable('hunyuan3d', { attempted: handoverAttempted || [], country })) {
				backendId = 'hunyuan3d';
				provider = createGcpProvider();
			} else {
				backendId = 'trellis';
				try {
					provider = createRegenProvider();
				} catch {
					provider = undefined;
				}
			}
		}

		if (backendId === 'huggingface') {
			if (
				await runHfImageLane({
					req,
					res,
					ip,
					imageUrls: views,
					prompt,
					aspect,
					tier,
					path,
					mode: isImageMode ? 'image_to_3d' : 'text_to_3d',
					previewImageUrl: reportableRefUrl,
					textToImageModel,
					directedPrompt,
					direction,
					opts,
					cacheKey,
					poseApplied,
				})
			)
				return;
			// Failover instead of a dead end: see laneAfterHfFailure for why a
			// request lands here while our own GPU worker is healthy. A caller who
			// named this engine moves on too, and the answer says so (freePickFallback):
			// ending here refused 150 requests in the day before 2026-12-28.
			const nextLane = laneAfterHfFailure({ userImages: isImageMode, country });
			if (nextLane === 'hunyuan3d') {
				handoverAttempted = ['huggingface'];
				console.warn('[forge] free HuggingFace lane could not serve this request; failing over to self-hosted Hunyuan3D');
				backendId = 'hunyuan3d';
				provider = createGcpProvider();
			} else if (nextLane === 'nvidia' && !nvidiaTried) {
				nvidiaTried = true;
				// A NIM lane inside its breaker window would only repeat the failure that
				// cooled it: on 2026-12-27 that was a 504 after ~32 s on every call.
				if ((await providersInCooldown([NIM_TRELLIS_COOLDOWN_KEY])).has(NIM_TRELLIS_COOLDOWN_KEY)) {
					console.warn('[forge] free HuggingFace lane could not serve this request; free NVIDIA NIM is cooling, so it is skipped');
				} else {
					console.warn('[forge] free HuggingFace lane could not serve this request; failing over to free NVIDIA NIM');
					if (await runNvidiaTextLane({ req, res, ip, prompt, aspect, tier, path, opts, cacheKey, extra: freePickFallback(body?.backend, 'nvidia') })) return;
				}
			}
			// Go on to the paid engine when its account can run a job and the caps
			// admit one more, and behind it to every other lane set up here (the submit
			// below walks them). Only with nothing left does the answer say "busy". Our
			// own seed jobs never fall back to paid, whichever engine leads.
			if (backendId === 'huggingface') {
				const rest = await lanesAfterFreeLane({ country, paid: !isShowcaseSeedRequest(req) });
				const paid = rest.includes('trellis') && (await admitPaidFallback(req, res));
				if (paid || rest.some((id) => id !== 'trellis')) {
					handoverAttempted = [...new Set([...(handoverAttempted || []), 'huggingface'])];
					backendId = 'trellis';
					provider = paid ? createRegenProvider() : undefined;
				}
			}
			if (backendId === 'huggingface') {
				return hfLaneBusy(req, res, country);
			}
		}

		// Free-first: exhaust the free reconstruct lane (HuggingFace Spaces) BEFORE
		// the paid Replicate default, so a forge call never spends on, or dead-ends
		// against: the paid account while a free lane can serve it. We already hold
		// the reference views (uploaded, or FLUX-synthesized above), so the free lane
		// reconstructs from exactly what Replicate would have. Scoped to the default
		// trellis lane: an explicitly chosen Hunyuan3D / Replicate-BYOK backend is
		// honored as picked. When the free lane is unavailable (no HF_TOKEN) or it
		// fails, we fall through to Replicate, which keeps its own fallback chain.
		// Reversible via FORGE_PREFER_FREE=false. Provenance reports backend:huggingface
		// so the chosen lane is never silent.
		if ((preferFreeReconstruct() || freeOnly) && backendId === 'trellis' && !handoverAttempted?.includes('huggingface')) {
			if (
				await runHfImageLane({
					req,
					res,
					ip,
					imageUrls: views,
					prompt,
					aspect,
					tier,
					path,
					mode: isImageMode ? 'image_to_3d' : 'text_to_3d',
					previewImageUrl: reportableRefUrl,
					textToImageModel,
					directedPrompt,
					direction,
					opts,
					cacheKey,
					poseApplied,
				})
			)
				return;
			// Only a lane this request could have used counts as tried: with none set
			// up, the paid engine's own refusal is the answer.
			if (backendIsConfigured('huggingface') && laneAllowedInTerritory('huggingface', country)) {
				handoverAttempted = [...new Set([...(handoverAttempted || []), 'huggingface'])];
			}
		}

		// Only poly-aware backends (Hunyuan3D self-host) accept a target budget;
		// TRELLIS validates its input schema and would 422 on an unknown field, so
		// the tier rides along as the recorded provenance only. `seed` is a
		// recognized generation param across the TRELLIS family and Hunyuan3D
		// alike (survives stripInternal() and overrides the provider's own
		// default), so it's forwarded unconditionally, not gated on polyControl.
		const reconstructParams = { images: views, prompt: prompt || undefined };
		if (opts.seed !== null) reconstructParams.seed = opts.seed;
		if (BACKENDS[backendId].polyControl) {
			reconstructParams.target_polycount = opts.targetPolycount ?? tier.polycount;
			reconstructParams.tier = tier.id;
			reconstructParams.path = path;
			if (opts.textureSize) reconstructParams.texture_size = opts.textureSize;
		}

		let job;
		// Set when the last-resort rung served the job: its handle already encodes
		// the lane's provider, so polling routes back to it.
		let lastResortHandle = null;
		try {
			// A self-host failover landed here with no paid provider configured (no
			// REPLICATE_API_TOKEN) and the free HF lane above didn't serve the request
			//: there is no reconstruct lane left. Raise it as upstream-unavailable so
			// the catch below runs the remaining free fallbacks (Hunyuan3D → HF) and,
			// if those are gone too, surfaces a designed unavailable state.
			if (!provider) {
				throw Object.assign(new Error('no reconstruct lane configured'), {
					code: 'provider_unreachable',
					status: 502,
				});
			}
			// Per-provider submit throttle: shed platform Replicate bursts to the free
			// lane BEFORE they hit the account quota and turn into fleet-wide 429s. Only
			// the platform-keyed default lane is capped: BYOK lanes spend the caller's
			// own quota. Over-cap is thrown as upstream-unavailable so the existing
			// fallback chain (self-host Hunyuan3D → free HuggingFace) absorbs it.
			if (
				backendId === 'trellis' &&
				!(await providerSubmitAllowed('replicate', {
					limit: SCALE_LIMITS.replicateSubmitLimit,
					windowS: SCALE_LIMITS.replicateSubmitWindowS,
				}))
			) {
				console.warn('[forge] platform Replicate submit throttle hit; shedding to free lane');
				noteSubmitLane(backendId);
				throw Object.assign(new Error('platform submit throttle'), {
					code: 'rate_limited',
					providerStatus: 429,
					provider: 'replicate',
				});
			}
			if (backendId === 'trellis' && freeOnly) throw paidLaneReservedError();
			if (backendId === 'trellis' && (await paidLaneDown())) throw paidLaneSkippedError();
			noteSubmitLane(backendId);
			job = await provider.submit({
				// The self-host Hunyuan3D worker speaks the standard /infer +
				// /tasks/:id task shape (gcp provider mode 'hunyuan'), not the
				// avatar controller's /reconstruct + /jobs/:id contract.
				mode: backendId === 'hunyuan3d' ? 'hunyuan' : 'reconstruct',
				sourceUrl: referenceImageUrl,
				params: reconstructParams,
			});
		} catch (submitErr) {
			if (backendId === 'trellis') await notePaidLaneFailure(submitErr);
			// Free fallback chain when the default TRELLIS lane (Replicate) is
			// over-quota or unreachable. Covers two modes:
			//   • image→3D: user photos can't fall to the text NIM lane (it's
			//     text-only), so we need a reconstruct-capable fallback here.
			//   • text→3D via NVIDIA fallback: NIM failed first (nvidiaTried=true),
			//     TRELLIS was the second attempt; we already have a synthesized
			//     referenceImageUrl from textToImage(), so the same reconstruct
			//     fallbacks apply. Without this branch the outer catch re-checks
			//     nvidiaTried=true and skips NIM, leaving the user with a 429.
			// Scoped to the default trellis backend only: an explicitly chosen
			// Hunyuan3D / BYOK backend that fails surfaces its own error. Provenance
			// always reports the lane that actually ran so any downgrade is visible.
			// A lane reached by a handover (the self-host lanes or the free HF lane
			// refused first) continues down the same chain: the user did not pick it,
			// and a later lane can still serve the photo.
			const upstreamGone =
				(backendId === 'trellis' || handoverAttempted) &&
				isUpstreamUnavailable(submitErr) &&
				(isImageMode || referenceImageUrl != null);
			if (!upstreamGone) throw submitErr;
			if (handoverAttempted && backendId === 'hunyuan3d') await coolLaneAfterSubmitFailure('hunyuan3d', submitErr);

			const mode3d = isImageMode ? 'image→3D' : 'text→3D (via synthesized image)';
			// Lanes this fallback already spent a submit on, so the last rung skips them.
			const fallbackAttempted = handoverAttempted ? [...new Set([...handoverAttempted, backendId])] : ['trellis'];

			// Fallback #1: self-hosted TRELLIS Cloud Run worker (workers/model-trellis),
			// when wired and not cooled. FREE_FALLBACK_FOR_PATH prefers it first among
			// the free image lanes, so this paid-lane failover walks the same order:
			// our own GPU (zero vendor cost) before any external free allocation. It
			// reconstructs single-hop from the referenceImageUrl we already hold.
			if (!fallbackAttempted.includes('trellis_selfhost') && backendIsConfigured('trellis_selfhost')) {
				let selfHostUsable = true;
				try {
					const snap = await laneHealthSnapshot(['trellis_selfhost']);
					selfHostUsable = snap.byId.trellis_selfhost?.status !== 'down';
				} catch {
					// No telemetry → try the lane anyway; the submit catch below cools it.
				}
				if (selfHostUsable) {
					console.warn(
						`[forge] platform TRELLIS lane unavailable (${submitErr?.providerStatus || submitErr?.code}); degrading ${mode3d} to self-hosted TRELLIS`,
					);
					try {
						const gcp = createGcpProvider();
						noteSubmitLane('trellis_selfhost');
						job = await gcp.submit({
							mode: 'trellis',
							sourceUrl: referenceImageUrl,
							params: {
								images: views,
								seed: opts.seed ?? undefined,
								quality: selfhostQualityForTier(tier.id),
							},
						});
						backendId = 'trellis_selfhost';
						provider = gcp;
					} catch (selfErr) {
						// A config/input fault surfaces as-is; an upstream blip cools the
						// lane and falls through to the remaining reconstruct fallbacks.
						if (!isUpstreamUnavailable(selfErr)) throw selfErr;
						await coolLaneAfterSubmitFailure('trellis_selfhost', selfErr);
						fallbackAttempted.push('trellis_selfhost');
						console.warn(
							`[forge] self-host TRELLIS fallback unavailable (${selfErr?.providerStatus || selfErr?.code}); trying the next image lane`,
						);
					}
				}
			}

			// Fallback #2: self-hosted Hunyuan3D Cloud Run worker, when wired, not
			// already asked, not cooled and inside its handover budget.
			if (!job && (await submitLaneUsable('hunyuan3d', { attempted: fallbackAttempted, country }))) {
				console.warn(
					`[forge] platform TRELLIS lane unavailable (${submitErr?.providerStatus || submitErr?.code}); degrading ${mode3d} to self-hosted Hunyuan3D`,
				);
				backendId = 'hunyuan3d';
				provider = createGcpProvider();
				// Hunyuan3D is poly-aware: supply the tier budget the TRELLIS params omit.
				reconstructParams.target_polycount = opts.targetPolycount ?? tier.polycount;
				reconstructParams.tier = tier.id;
				reconstructParams.path = path;
				if (opts.textureSize) reconstructParams.texture_size = opts.textureSize;
				try {
					noteSubmitLane(backendId);
					job = await provider.submit({
						mode: 'hunyuan',
						sourceUrl: referenceImageUrl,
						params: reconstructParams,
					});
				} catch (hunyuanErr) {
					// Same rule as the rungs above: a config/input fault surfaces as-is, an
					// upstream blip cools the lane and the chain moves on.
					if (!isUpstreamUnavailable(hunyuanErr)) throw hunyuanErr;
					await coolLaneAfterSubmitFailure('hunyuan3d', hunyuanErr);
					fallbackAttempted.push('hunyuan3d');
					console.warn(
						`[forge] self-host Hunyuan3D fallback unavailable (${hunyuanErr?.providerStatus || hunyuanErr?.code}); trying the next image lane`,
					);
				}
			}
			if (!job) {
				// Fallback #3: free Hugging Face Spaces image→3D (gated on HF_TOKEN).
				// It blocks and writes its own status:'done' response; if it does, the
				// request is complete. Otherwise fall through to surface the real error.
				// For text mode, views=[referenceImageUrl] (the FLUX-synthesized image).
				console.warn(
					`[forge] platform TRELLIS lane unavailable (${submitErr?.providerStatus || submitErr?.code}); trying free HuggingFace ${mode3d} lane`,
				);
				if (
					!fallbackAttempted.includes('huggingface') &&
					(await runHfImageLane({
						req,
						res,
						ip,
						imageUrls: views,
						prompt,
						aspect,
						tier,
						path,
						mode: isImageMode ? 'image_to_3d' : 'text_to_3d',
						previewImageUrl: reportableRefUrl,
						textToImageModel,
						directedPrompt,
						direction,
						opts,
						cacheKey,
						poseApplied,
					}))
				) {
					return;
				}
				// Fallback #4: every lane above is gone (the territory rule removes both
				// Tencent lanes for a request with no geo header). Walk what is left,
				// including a self-host lane only its health probe called down, before
				// failing the request.
				const asked = [];
				const rescued = await submitLastResortLane({
					attempted: fallbackAttempted,
					country,
					imageUrl: referenceImageUrl,
					prompt,
					tierId: tier.id,
					path,
					asked,
				});
				// Nothing took it: one specific, counted answer naming every lane asked.
				// When no lane besides the one that refused was ever asked, its own
				// error is the specific answer (a throttled lane stays a 429).
				if (!rescued) {
					const lanesTried = [...new Set([...fallbackAttempted, ...asked])];
					const freeLaneFull = hfLaneWasFull(req);
					if (lanesTried.length > 1 || freeLaneFull) throw allLanesFailedError(submitErr, lanesTried, { freeLaneFull });
					throw submitErr;
				}
				console.warn(`[forge] ${mode3d} served by last-resort lane ${rescued.backend}`);
				backendId = rescued.backend;
				job = { extJobId: rescued.extJobId };
				lastResortHandle = rescued.handle;
			}
		}

		// How the job was actually conditioned. The provider reports back which
		// backend handled it and how many views it fused: these can differ from
		// what was requested when a single-view model is configured and we fall
		// back to the primary view. Surfaced so a downgrade is never silent.
		const viewsRequested = Math.max(views.length, isImageMode ? suppliedViewCount : 0);
		const viewsUsed = typeof job.viewsUsed === 'number' ? job.viewsUsed : views.length;
		const multiview = Boolean(job.multiview);

		// TRELLIS returns a bare Replicate prediction id (kept as the job handle
		// for backward compatibility); the GCP/Hunyuan3D provider returns its own
		// opaque envelope, which we wrap in a forge token so polling routes back to
		// the GCP provider. Replicate BYOK uses the same bare id but a distinct
		// token tag so polling re-resolves the caller's key (not the platform one).
		// Either way the upstream id is what the store keys on.
		const jobHandle =
			lastResortHandle ||
			(backendId === 'hunyuan3d' || isSelfHostImageLane(backendId)
				? encodeJobToken({ provider: 'gcp', kind: null, taskId: job.extJobId })
				: backendId === 'replicate_byok'
					? encodeJobToken({ provider: 'replicate_byok', kind: null, taskId: job.extJobId })
					: job.extJobId);

		// Record the generation the moment it starts so the prompt + reference
		// image survive even if the mesh step later fails. Fail-soft: a missing
		// store just means no durable copy + no gallery entry for this run.
		const creationId = await createCreation({
			clientKey: clientKeyFrom(req),
			userId: await sessionUserIdFromReq(req),
			ipHash: hashIp(ip),
			prompt: prompt || (isImageMode ? 'image-to-3d' : ''),
			aspect,
			previewImageUrl: reportableRefUrl,
			replicateJobId: job.extJobId,
			textToImageModel,
			viewsRequested,
			viewsUsed,
			multiview,
			sourceImageUrls: views,
			backend: backendId,
			tier: tier.id,
			path,
		});

		// Publish this job as the canonical handle for its fingerprint so identical
		// requests in the next few minutes coalesce onto it instead of re-running the
		// GPU pipeline. First writer wins; best-effort (no-op without Redis).
		await registerInFlight(requestHash, jobHandle);
		await publishGeneration(req, jobHandle);
		// Cache-eligibility was fixed before any lane failover reassigned backendId;
		// a BYOK pick already disqualified it above, so it's always safe to bind
		// here for whichever platform lane actually ran.
		if (cacheKey) await bindJobToCacheKey(jobHandle, cacheKey);
		await bindJobToOptions(jobHandle, opts);

		// Honest cold-start: only a self-host worker reached cold widens the ETA
		// (a paid/external lane returns false). Covers the Hunyuan3D self-host
		// fallback this block serves after a self-host TRELLIS failover.
		const cold = await coldStartFor(backendId);
		return json(res, 200, {
			job_id: jobHandle,
			creation_id: creationId,
			status: 'queued',
			mode: isImageMode ? 'image_to_3d' : 'text_to_3d',
			path,
			tier: tier.id,
			backend: backendId,
			prompt: prompt || null,
			directed_prompt: directedPrompt,
			direction,
			preview_image_url: reportableRefUrl,
			reference_image_urls: views,
			...viewsReport({
				requested: viewsRequested,
				used: viewsUsed,
				note: viewsNote,
				dropped: droppedPhotos,
				multiview,
			}),
			text_to_image_model: textToImageModel,
			cold_start: cold,
			cold_start_seconds: cold ? coldStartSecondsFor(backendId) : undefined,
			options: opts.hasOptions ? summarizeForgeOptions(opts, { poseApplied }) : undefined,
			eta_seconds: estimateEtaSeconds({ backendId, tier, cold }),
			estimated_credits: estimateCredits({ backendId, path, tier }),
			...freePickFallback(body?.backend, backendId),
		});
	} catch (err) {
		noteSubmitError(err);
		if (err?.code === 'unconfigured') return unconfigured(res);
		// A request that ran on the caller's OWN provider key is answered by that
		// provider's failure class (rejected key, out of credits, throttled,
		// refused content, provider down) and is never handed to a platform-paid
		// engine: the user chose their account, so an outage there is reported as
		// theirs to act on, not silently re-run on the free NIM lane.
		const byokUserKey = Boolean(BACKENDS[backendId]?.byok) && !usingTripoHouseKey;
		if (byokUserKey) {
			const failure = byokFailureResponse(err, KEY_SHAPES[BACKENDS[backendId].byok]?.label);
			if (failure) {
				if (failure.retryAfter) res.setHeader('retry-after', String(failure.retryAfter));
				return json(res, failure.status, failure.body);
			}
		}
		if (err?.code === 'invalid_key') {
			return json(res, 401, forgeFailureBody('invalid_key', err, 'forge'));
		}
		if (err?.code === 'insufficient_credits' && BACKENDS[backendId]?.byok && !usingTripoHouseKey) {
			// BYOK lane: the message names the CALLER'S own provider account, which
			// they can act on: surface it. The house-key Tripo lane and the platform's
			// own paid lane both fall through to the sanitized "temporarily
			// unavailable" state below, since it's the PLATFORM's account that's out
			// of credits, not the caller's: naming it here would be misleading.
			return json(res, 402, forgeFailureBody('insufficient_credits', err, 'forge'));
		}
		// Last-resort free fallback: when the paid image-intermediate TRELLIS lane
		// (Replicate) is throttled, over-quota, unreachable, OR out of credit, a text
		// prompt must never dead-end: degrade to the free NVIDIA NIM lane so the
		// default "type a prompt → get a model" flow always returns something. The
		// credit-exhaustion case matters most here: the failure is the paid FLUX
		// synthesis step (textToImage throws code:'billing'/402, which is NOT
		// upstream-unavailable), but the NIM TRELLIS lane is native text→mesh and
		// needs no FLUX intermediate at all: so a dry Replicate account should hand
		// the prompt to the healthy free lane rather than skip straight to the 503.
		// Honors the free-first "AI must never fail" policy; provenance reports
		// backend:nvidia so the downgrade is visible, not silent. Image uploads have
		// no free reconstruct fallback here (NVCF is text-only, the HF lane already
		// absorbed them above), so they fall through to the designed states below.
		// `nvidiaTried` guards against re-running a lane that already failed this
		// request (the draft nvidia→trellis→nvidia loop).
		if (
			(isUpstreamUnavailable(err) || isPaidCreditFailure(err)) &&
			!byokUserKey &&
			!isImageMode &&
			!nvidiaTried &&
			prompt
		) {
			nvidiaTried = true;
			// Don't degrade to NIM when it's already in a recent-failure cooldown, that
			// would just re-pay the submit timeout on a lane we know is down right now.
			const trellisCooling = (await providersInCooldown([NIM_TRELLIS_COOLDOWN_KEY])).has(
				NIM_TRELLIS_COOLDOWN_KEY,
			);
			if (!trellisCooling) {
				console.warn(
					`[forge] paid TRELLIS lane unavailable (${err?.providerStatus || err?.code}); degrading text→3D to free NVIDIA NIM`,
				);
				try {
					if (await runNvidiaTextLane({ req, res, ip, prompt, aspect, tier, path, opts, cacheKey, extra: freePickFallback(body?.backend, 'nvidia') })) return;
				} catch (fallbackErr) {
					console.warn(`[forge] NVIDIA NIM fallback also failed: ${fallbackErr?.message || fallbackErr}`);
				}
			}
		}

		// Every lane that could take the job refused it (allLanesFailedError, thrown
		// after the text NIM lane above had its chance): a 503 with a stated wait
		// and the lanes tried, which the submit observer counts as all_lanes_failed.
		if (err?.code === ALL_LANES_FAILED) {
			const answer = await allLanesFailedAnswer(err, { country, hasImage: true });
			res.setHeader('retry-after', String(answer.retryAfter));
			return json(res, answer.status, answer.body);
		}
		// A spending limit refused the job and no free engine could take it. Not a
		// busy engine: the wait is hours, so no place in the waiting line is held.
		if (isSpendLimited(err)) return spendLimited(res, err);
		// Upstream throttling is a transient 429, not a server fault, return it as
		// such with a retry hint so the page can show a "busy, try again" state.
		if (err?.code === 'rate_limited' || err?.providerStatus === 429) {
			const retryAfter = typeof err?.retryAfter === 'number' ? err.retryAfter : 10;
			// The reference rung refused with a stated wait: the person gets a real
			// place in the waiting line (kept across attempts), not a race.
			const byok = Boolean(BYOK_PROVIDER_FACTORIES[BACKENDS[backendId]?.byok]);
			if (line.identity && !line.served && !isBackgroundRequest(req) && needsReferenceRung({ isImageMode, path, backendId, byok })) {
				const answer = await referenceThrottled(line, retryAfter).catch(() => null);
				if (answer) return json(res, answer.status, answer.body, answer.headers);
			}
			// A background request holds no place, but the wait it was told is real:
			// the next visitor queues behind it instead of racing the rung.
			if (!line.served && isBackgroundRequest(req) && needsReferenceRung({ isImageMode, path, backendId, byok })) {
				await backgroundThrottled(retryAfter).catch(() => null);
			}
			// A `queued` throttle is our own rate gate pacing the request to the
			// upstream limit (not an upstream rejection): tell the user it's in line so
			// a retry reads as "your turn is coming up", not "the system is failing".
			// Named and headed like every other 429; the charge is handed back.
			const queued = Boolean(err?.queued);
			return rateLimited(
				res,
				providerBusyResult(retryAfter),
				queued
					? `Your generation is queued behind a few others: retry in ~${retryAfter}s to pick it up.`
					: 'The 3D generator is busy right now. Try again in a few seconds.',
				{ queued, limit: 'provider_busy' },
			);
		}
		// Free lanes are exhausted and the only remaining lane was the platform's
		// PAID vendor account, which is out of credit. The vendor's raw "buy credit"
		// message is our internal billing state and is useless to the user, answer
		// with an honest, generic unavailable state instead of leaking it. (BYOK lanes
		// kept their actionable account message via the insufficient_credits branch.)
		if (!BACKENDS[backendId]?.byok && isPaidCreditFailure(err)) {
			const creditDetail = err?.providerDetail ? `: vendor: ${err.providerDetail}` : '';
			console.warn(
				`[forge] paid reconstruct lane out of credit and no free lane available: ${err?.message || err}${creditDetail}`,
			);
			// Record the paid lane as down (reason 'auth': a billing fault that won't
			// self-heal until ops tops the account up). The NIM-cooldown router reads this
			// so the next text prompt keeps the free NIM lane in play instead of skipping
			// it to route into this now-known-dead paid lane.
			await notePaidLaneFailure(err);
			// The free engine works, but its licence excludes this region: no wait helps.
			if (backendIsConfigured('huggingface') && !laneAllowedInTerritory('huggingface', country)) {
				console.warn('[forge] no engine for this region: the free lane is closed to it and the paid one has no credit');
				return json(res, 403, noEngineInRegionBody(country));
			}
			res.setHeader('retry-after', '30');
			return json(res, 503, {
				error: 'generation_unavailable',
				message: 'Free 3D generation is temporarily unavailable. Please try again shortly.',
				retry_after: 30,
			});
		}
		// Object storage rejected us (a rotated/whitespace-padded credential, or an
		// unreachable endpoint). Nothing about the prompt is wrong and no lane
		// failover can route around it: every lane has to park a reference image or
		// a finished mesh in the bucket. Answer with the designed unavailable state
		// instead of forwarding the store's raw signing complaint, which read as
		// "Check your secret access key" in the user's browser on 2026-09-07.
		if (isStorageInfrastructureError(err)) {
			console.error(`[forge] object storage rejected the generation: ${err?.message || err}`);
			res.setHeader('retry-after', '60');
			return json(res, 503, {
				error: 'storage_unavailable',
				message: '3D generation is temporarily unavailable while our asset storage recovers. Please try again shortly.',
				retry_after: 60,
			});
		}
		return json(res, 502, forgeFailureBody('generation_failed', err, 'forge'));
	} finally {
		// A claimed pay-per-use payment that did NOT deliver a model, any non-2xx
		// exit (validation 4xx, unconfigured 5xx, provider failure), is released so
		// the settled $THREE payment stays reusable on retry. A successful job (200)
		// keeps the claim, so one payment can never buy a second generation.
		if (paidHigh?.redeemed && res.statusCode >= 400) {
			await releaseForgePayment({ paymentId: paidHigh.paymentId }).catch(() => {});
		}
		// A charged prepaid generation that did NOT deliver (any non-2xx exit) is
		// refunded so credits are never spent on a failed job.
		if (creditsCharge?.ledgerId && creditsCharge.chargedUsd > 0 && res.statusCode >= 400) {
			await refundCredits({
				userId: creditsCharge.user.id,
				amountUsd: creditsCharge.chargedUsd,
				action: creditsCharge.action,
				refType: 'forge',
				refId: creditsCharge.ref,
				idempotencyKey: `forge:credits:refund:${creditsCharge.ledgerId}`,
				meta: { reason: 'generation_failed' },
			}).catch(() => {});
		}
	}
}

// Auto-rig an existing GLB mesh: skeleton + skin weights via the provider's
// `rerig` mode (VAST-AI UniRig by default). Takes a GLB URL, returns a job id
// that polls through the same GET ?job=<id> path: provider.status() is
// mode-agnostic, so the rigged GLB surfaces exactly like a reconstruction.
async function startRigJob(req, res) {
	const ip = clientIp(req);
	const accountId = await sessionUserIdFromReq(req);
	const rl = await limits.mcp3dGenerate(accountId ? `user:${accountId}` : ip);
	if (!rl.success) {
		return rateLimited(res, rl, 'Rigging limit reached. Try again shortly.', { limit: 'generation_hourly' });
	}
	const rigKey = accountId ? `user:${accountId}` : ip;
	refundUnlessServed(res, () => limits.mcp3dGenerateRefund(rigKey));
	// Rigging is GPU work like a generation, so an X user's rig counts against
	// their daily bucket too (refunded by refundUnlessServed, and through the
	// charge ledger when the rig job fails on a later poll).
	if (!(await chargeActingFor(req, res))) return;

	const body = await readJson(req, 8_000).catch(() => null);
	const glbUrl = typeof body?.glb_url === 'string' ? body.glb_url.trim() : '';
	if (!HTTP_URL_RE.test(glbUrl) || glbUrl.length > 2048) {
		return json(res, 400, {
			error: 'invalid_glb_url',
			message: 'glb_url must be an http(s) URL to a GLB mesh, under 2048 characters.',
		});
	}
	// The rig worker fetches this URL from inside our network, so a loopback,
	// link-local (cloud metadata) or private-range target is refused here.
	try {
		await assertSafePublicUrl(glbUrl, { allowHttp: true });
	} catch (err) {
		if (!(err instanceof SsrfBlockedError)) throw err;
		return json(res, 400, {
			error: 'invalid_glb_url',
			message: 'glb_url must point at a publicly reachable host.',
		});
	}

	// Prefer the self-hosted GCP UniRig pipeline when it's configured, it supports
	// rerig out of the box via its /rig endpoint: and fall back to Replicate when
	// a REPLICATE_RERIG_MODEL is set. Mirrors the gcp-first resolution the MCP
	// studio path uses, so rigging works whenever ANY rerig-capable lane exists,
	// not only when the highest-precedence provider happens to be the rigger.
	let provider = null;
	let providerName = 'replicate';
	// No key check up front: the rig worker may hold its own GCP_UNIRIG_KEY
	// instead of the shared one, and createGcpProvider() throws when neither is set.
	try {
		const gcp = createGcpProvider();
		if (gcp.supportsMode('rerig')) {
			provider = gcp;
			providerName = 'gcp';
		}
	} catch {
		// fall through to the free Space lane, then Replicate
	}
	// No rig worker: the free Make-It-Animatable Space (the model workers/rig
	// wraps) before paid Replicate, so a free deployment never routes to a paid
	// rigger on its own. Its jobs ride the gcp job token like a worker's, and the
	// status poll hands an "hft_" id to the Space lane (api/_providers/hf-tools.js).
	if (!provider) {
		const hf = createHfToolProvider();
		if (hf.supportsMode('rerig')) {
			provider = hf;
			providerName = 'gcp';
		}
	}
	if (!provider) {
		try {
			const rep = createRegenProvider();
			if (rep.supportsMode('rerig')) {
				provider = rep;
				providerName = 'replicate';
			}
		} catch {
			// No Replicate token: there is no Replicate rigger either, which is
			// the rig_unconfigured answer below, not text-to-3D's own 503.
		}
	}

	// Rigging stays dormant until a rerig lane is configured, surface a clean
	// 501 rather than a generic provider error so callers can branch on it.
	if (!provider) return rigUnconfigured(res);

	// Rigging runs on platform-paid GCP/Replicate capacity, so it needs the same
	// breakers as the paid reconstruction lanes (startJobWithBody): the per-IP cap
	// above is bypassed by rotating IPs, the global hourly ceiling and the
	// per-client daily ceiling are not.
	const globalRl = await limits.mcp3dGenerateGlobal();
	if (!globalRl.success) {
		return rateLimited(res, globalRl, 'Rigging is at capacity right now. Try again shortly.', { limit: 'paid_capacity' });
	}
	refundIfTurnedAway(res, () => limits.mcp3dGenerateGlobalRefund());
	const rigDailyKey = accountId ? `user:${accountId}` : clientKeyFrom(req);
	const daily = await dailyPaidAllowed(rigDailyKey, {
		limit: SCALE_LIMITS.paidDailyPerClient,
	});
	if (!daily.ok) {
		return dailyLimitReached(res, daily, 'You’ve reached today’s limit for paid generations. Try again tomorrow.');
	}
	refundUnlessServed(res, () => dailyPaidRefund(rigDailyKey));

	// Check the model before any GPU time: an object with no limbs, several
	// separate pieces, an oversized or already-rigged file is refused here with a
	// reason, and a Draco or meshopt file is decoded to a copy the worker can read
	// (api/_lib/rig-preflight.js). It runs after the breakers so a flood is
	// stopped before any download; a refusal gives the hourly and daily slots back.
	const pre = await preflightRig({
		glbUrl,
		creationId: typeof body?.creation_id === 'string' ? body.creation_id : null,
		prompt: typeof body?.prompt === 'string' ? body.prompt : null,
	});
	if (!pre.ok) {
		// No GPU ran: refundUnlessServed hands the hourly, daily and breaker hits
		// back for this refusal (every 4xx and 5xx).
		return json(res, pre.status, pre.body);
	}

	// A rig worker Google's front end refused is offline until someone
	// reconfigures it (internal-only ingress, or the service removed). The pause
	// is the one the health probe sets too, so later calls answer from it without
	// touching the worker; the 503 hands the allowance back like any failure.
	if (await laneUnreachable(RIG_LANE_ID)) return rigOffline(res);

	try {
		const job = await provider.submit({
			mode: 'rerig',
			sourceUrl: pre.sourceUrl,
			params: pre.subject ? { subject: pre.subject } : {},
		});
		// GCP rig jobs poll through a token-encoded handle so /api/forge?action=status
		// routes back to the GCP worker; Replicate jobs use the bare prediction id.
		const jobToken =
			providerName === 'gcp'
				? encodeJobToken({ provider: 'gcp', kind: null, taskId: job.extJobId })
				: job.extJobId;
		const creationId = await createCreation({
			clientKey: clientKeyFrom(req),
			userId: await sessionUserIdFromReq(req),
			ipHash: hashIp(ip),
			prompt: 'auto-rig',
			aspect: null,
			previewImageUrl: null,
			replicateJobId: job.extJobId,
			textToImageModel: null,
			actingFor: actingForOf(req),
		});
		return json(res, 200, {
			job_id: jobToken,
			creation_id: creationId,
			status: 'queued',
			mode: 'rig',
			source_glb_url: glbUrl,
			subject: pre.subject,
			eta_seconds: typeof job.eta === 'number' ? job.eta : null,
		});
	} catch (err) {
		if (err?.code === 'mode_unconfigured') return rigUnconfigured(res);
		if (isSpendLimited(err)) return spendLimited(res, err);
		if (err?.code === 'rate_limited' || err?.providerStatus === 429) {
			// The rigger turned the job away, so this call does not count: the 429
			// hands the hourly, daily and breaker hits back (refundUnlessServed).
			return rateLimited(res, providerBusyResult(10), 'The rigger is busy right now. Try again in a few seconds.', {
				limit: 'provider_busy',
			});
		}
		if (err?.frontEndRefusal) {
			console.warn('[forge] rig worker unreachable (front-end 404); pausing the rig lane and reporting it offline');
			await markLaneUnhealthy(RIG_LANE_ID, UNREACHABLE_COOLDOWN_SECONDS, UNREACHABLE_REASON);
			return rigOffline(res);
		}
		return json(res, 502, forgeFailureBody('rig_failed', err, 'forge'));
	}
}

// The lane id the health report gives the rig worker (EDITING_WORKERS in
// api/_lib/forge-health.js), so both read and write the same pause.
const RIG_LANE_ID = 'rig';

// No rig worker on this deployment (no GCP_UNIRIG_URL and no Replicate
// rigger). Nothing a caller does changes that, so it offers no retry and its
// message names no setting; `fix` is for the operator (MCP clients and logs
// show it), and the 501 hands the allowance back like every refusal.
function rigUnconfigured(res) {
	return json(res, 501, {
		error: 'rig_unconfigured',
		title: 'Auto-rig is switched off',
		message:
			'Auto-rig is switched off on this deployment: no rig worker is configured, so trying again will not help. Your model is unchanged and this did not count against your rig allowance.',
		retryable: false,
		fix: toolFix('rig'),
	});
}

function rigOffline(res) {
	return json(res, 503, {
		error: 'rig_offline',
		title: 'Auto-rig is offline',
		message:
			'Auto-rig is offline right now: its worker cannot be reached, so trying again will not help until it is back. Your model is unchanged and this did not count against your rig allowance.',
		retryable: false,
	});
}

// ── NVCF poll robustness ─────────────────────────────────────────────────────
// NVCF pexec results are consume-once: the FIRST status GET that lands after
// completion receives the artifact and every later GET for that request id
// 404s. Two production consequences (53 of 134 nvidia jobs in one 36h window
// failed with "NVCF request not found or expired"):
//   1. Concurrent polls for the same job (overlapping browser timers, a second
//      tab, a retried request) race: one consumes the result, the other 404s
//      and flips the creation to failed even though the mesh exists.
//   2. A result that expires out of NVCF's retention window (throttled
//      background tab, closed laptop) is genuinely gone.
// Recovery below: single-flight the upstream poll per task id so only one
// request ever touches NVCF at a time; on a 404, first re-check the store for
// a completion a racing poll already materialized, then, because the prompt
// is recorded on the creation row: resubmit the SAME generation once and
// alias the old task id to the new one so the client's existing poll handle
// keeps working. The alias lives in the shared cache; the creation row keeps
// its original replicate_job_id, so findByJob/materializeCreation are untouched.
const NVCF_ALIAS_TTL_S = 3600;
const NVCF_POLL_LOCK_TTL_S = 70; // > provider poll timeout (60s) so a dead holder can't wedge the job

function nvcfAliasKey(taskId) {
	return `nvcf:alias:${taskId}`;
}

async function pollNvidiaStatus({ nv, upstreamId, clientKey }) {
	// A previous recovery may have resubmitted this job under a new NVCF id.
	const alias = await cacheGet(nvcfAliasKey(upstreamId)).catch(() => null);
	const taskId = typeof alias === 'string' && alias ? alias : upstreamId;

	// NVIDIA throttled an earlier poll and stated a wait: honor it, shared across
	// instances through the cache, instead of polling a gateway that said not yet.
	if ((await pollBackoffRemaining(taskId)) > 0) return { status: 'running' };

	// Single-flight across instances: whoever loses the race reports running and
	// lets the client's next poll pick up the winner's outcome from the store.
	const lockKey = `nvcf:poll-lock:${taskId}`;
	if (!(await acquireLock(lockKey, NVCF_POLL_LOCK_TTL_S))) {
		return { status: 'running' };
	}

	let result;
	try {
		result = await nv.status({ taskId });
	} finally {
		await releaseLock(lockKey);
	}
	await noteNimPollOutcome(taskId, result);
	if (result?.code !== 'nvcf_expired') return result;

	// The request id is dead. A racing poll may have already materialized the
	// creation: that's a success, not a failure.
	const row = await findByJob({ replicateJobId: upstreamId, clientKey });
	if (row?.status === 'done' && row.glb_url) {
		return { status: 'done', resultGlbUrl: row.glb_url };
	}

	// Genuinely lost (expired / consumed by an aborted socket). The never-dead-end
	// rule: regenerate server-side rather than surface a failure the user can only
	// answer by re-clicking Generate. Once per job: the resub lock outlives the
	// alias so a second expiry reports the failure honestly.
	if (!row?.prompt) return result;
	if (!(await acquireLock(`nvcf:resub:${upstreamId}`, NVCF_ALIAS_TTL_S))) {
		return { status: 'running' };
	}
	try {
		const tier = resolveTier(row.tier);
		const resub = await nv.textTo3d({ prompt: row.prompt, tier });
		if (!resub.taskId && resub.resultGlbUrl) {
			return { status: 'done', resultGlbUrl: resub.resultGlbUrl };
		}
		if (resub.taskId) {
			await cacheSet(nvcfAliasKey(upstreamId), resub.taskId, NVCF_ALIAS_TTL_S);
			console.warn(
				`[forge] NVCF request expired; resubmitted job under a new request id (creation ${row.id})`,
			);
			return { status: 'running' };
		}
	} catch (err) {
		console.warn(`[forge] NVCF expiry resubmit failed: ${err?.message || err}`);
	}
	return result;
}

// ── Self-host (GCP worker) poll recovery ─────────────────────────────────────
// A self-host /tasks/:id or /jobs/:id poll can 404 ("task not found on gcp
// service") when the durable task record isn't visible to the instance this
// poll reached: the post-submit cross-instance window (worker at high
// concurrency, no session affinity) or a completion write racing us. That was
// the platform's single largest failure class (410 of 425 trellis failures, all
// path='image'), and the router used to treat the FIRST 404 as terminal. The
// GCP twin of pollNvidiaStatus: never dead-end on a recoverable signal -
// re-check the store, grace a young job, and only surface failure once a missing
// task is genuinely orphaned, where the poll handler's lane failover takes over.
async function pollGcpStatus({ gcp, upstreamId, clientKey, createdAt }) {
	const result = await gcp.status(upstreamId);
	if (result?.code !== 'gcp_task_missing') return result;

	const row = await findByJob({ replicateJobId: upstreamId, clientKey }).catch(() => null);
	const ageMs = createdAt ? Date.now() - Date.parse(createdAt) : Infinity;
	const decision = decideSelfhostMissing({ code: result.code, row, ageMs });
	if (decision.action === 'done') {
		return { status: 'done', resultGlbUrl: decision.glbUrl };
	}
	if (decision.action === 'running') {
		return { status: 'running' };
	}
	return result; // genuinely orphaned → existing failover path acts on it
}

async function pollJob(req, res, jobId) {
	// A job handle is either a bare Replicate prediction id (legacy / image-
	// TRELLIS path) or a forge token encoding the geometry/GCP provider + the
	// upstream task id. Decode to learn which provider to poll.
	const token = decodeJobToken(jobId);
	if (!token && !JOB_ID_RE.test(jobId)) {
		return json(res, 400, { error: 'invalid_job', message: 'Malformed job id.' });
	}

	const rl = await limits.mcp3dStatus(clientIp(req));
	if (!rl.success) {
		return rateLimited(res, rl);
	}

	// A pipeline job token (POST /api/x402/pipeline) polls here too, but its record
	// is a multi-stage chain, not a single provider job. Hand it to the pipeline
	// engine, which advances the state machine one tick and returns per-stage
	// progress. Plain forge jobs (below) are unaffected.
	if (token?.provider === 'pipeline') {
		const { pollPipeline } = await import('./_lib/pipeline.js');
		return pollPipeline(res, token.taskId, jobId);
	}

	// Poll-time failover may have re-dispatched this generation onto another
	// lane during an earlier poll (see _lib/forge-failover.js). The client keeps
	// polling the ORIGINAL id; chase the successor chain to the live handle
	// before resolving which provider owns the job. No failover (the common
	// case) leaves everything as decoded above.
	const live = await resolveLiveJob(jobId);
	const liveHandle = live?.handle || jobId;
	const liveToken = live ? decodeJobToken(liveHandle) : token;

	const provider = liveToken?.provider || 'replicate';
	const upstreamId = liveToken?.taskId || liveHandle;
	const clientKey = clientKeyFrom(req);

	// How this job was conditioned (path + tier + backend + view count), recorded
	// at submit time. Surfaced on every poll so a caller that only polls still
	// learns the provenance. Fail-soft: absent when the store is off.
	const meta = await findByJob({ replicateJobId: upstreamId, clientKey });
	const metaFields = meta
		? {
				views_requested: meta.views_requested ?? null,
				views_used: meta.views_used ?? null,
				multiview: meta.multiview ?? null,
				backend: meta.backend ?? null,
				tier: meta.tier ?? null,
				path: meta.path ?? null,
				// Tripo's model version is a deployment-wide setting (TRIPO_MODEL_VERSION
				// or the provider's default), read live rather than stored per row: it
				// cannot drift between submit and poll within the same job's lifetime.
				engine_version: meta.backend === 'tripo' ? tripoModelVersion() : null,
				// The reference view this job reconstructs from. The submit response
				// already carries it, but a client that never saw that response -
				// a coalesced job, a resumed job after a reload, a poll-time failover
				// successor: otherwise has no way to learn it. Repeating it here lets
				// the generation timeline reveal the reference the moment it exists.
				preview_image_url: meta.preview_image_url ?? null,
			}
		: {};

	// Honest timing on every non-terminal poll: how long this job has actually
	// been alive, the lane's typical total, and what is left of it. /api/gpt-forge
	// has returned these since the ChatGPT surface needed them; /api/forge is the
	// endpoint every browser and MCP client polls and it returned neither, so each
	// caller either invented its own copy of the estimate or fell back to a static
	// "usually under a minute" line that nothing measured.
	//
	// eta_remaining_seconds is floored at 5 for the reason gpt-forge floors it: the
	// estimate is a typical duration, not a deadline, and a countdown that goes
	// negative reads as "stuck" for a job that is merely slower than average.
	const elapsedSeconds = meta?.created_at
		? Math.max(0, Math.round((Date.now() - Date.parse(meta.created_at)) / 1000))
		: null;
	const etaTotalSeconds = meta?.backend
		? estimateEtaSeconds({ backendId: meta.backend, tier: meta.tier })
		: null;
	const timingFields = {
		...(Number.isFinite(elapsedSeconds) ? { elapsed_seconds: elapsedSeconds } : {}),
		...(Number.isFinite(etaTotalSeconds) && etaTotalSeconds > 0
			? {
					eta_seconds: etaTotalSeconds,
					eta_remaining_seconds: Number.isFinite(elapsedSeconds)
						? Math.max(5, etaTotalSeconds - elapsedSeconds)
						: etaTotalSeconds,
				}
			: {}),
	};

	// Poll the provider that owns this job. BYOK providers re-resolve the key per
	// poll (the client resends it, or it loads from the session store).
	let result;
	let byokPoll = null;
	try {
		if (BYOK_PROVIDER_FACTORIES[provider]) {
			// Same priority as submit, house key included: a job started on the
			// platform's Tripo key is polled with it, since the client never held a key.
			const found = await resolveProviderKeyWithSource(req, null, provider);
			if (found.rejected) {
				return json(res, 200, {
					job_id: jobId,
					status: 'failed',
					error_code: 'invalid_key',
					error: found.rejected.message,
					...metaFields,
				});
			}
			const key = found.key;
			if (!key) {
				return json(res, 200, {
					job_id: jobId,
					status: 'failed',
					error: 'Your API key is required to check this job. Re-enter it and retry.',
					...metaFields,
				});
			}
			byokPoll = { key, source: found.source, label: KEY_SHAPES[provider]?.label };
			const gp = BYOK_PROVIDER_FACTORIES[provider](key);
			result = await gp.status({ kind: liveToken.kind, taskId: upstreamId });
		} else if (provider === 'replicate_byok') {
			// Replicate BYOK polls the caller's own account (key name 'replicate').
			const key = await resolveProviderKey(req, null, 'replicate');
			if (!key) {
				return json(res, 200, {
					job_id: jobId,
					status: 'failed',
					error: 'Your API key is required to check this job. Re-enter it and retry.',
					...metaFields,
				});
			}
			let rep;
			try {
				rep = createRegenProvider({ apiToken: key });
			} catch {
				return unconfigured(res);
			}
			result = await rep.status(upstreamId);
		} else if (provider === 'nvidia') {
			let nv;
			try {
				nv = await loadNvidiaProvider();
			} catch {
				return json(res, 501, {
					error: 'backend_unconfigured',
					message: 'The free NVIDIA NIM 3D lane is not available on this deployment yet.',
				});
			}
			result = await pollNvidiaStatus({ nv, upstreamId, clientKey });
		} else if (provider === 'pollinations') {
			const { createRegenProvider: createPollinations } = await import('./_providers/pollinations.js');
			result = await createPollinations().status(upstreamId);
		} else if (provider === 'gcp' && isHfToolJob(upstreamId)) {
			// A rig job on the free Space lane (startRigJob): its record lives with
			// the Space provider, not behind a worker URL.
			result = await createHfToolProvider().status(upstreamId);
		} else if (provider === 'gcp') {
			// Serves every self-host lane (Hunyuan3D, TripoSG sketch), the job
			// envelope carries the worker URL it was submitted to.
			let gcp;
			try {
				gcp = createGcpProvider();
			} catch {
				return json(res, 501, {
					error: 'backend_unconfigured',
					message: 'Self-hosted generation is not configured on this deployment.',
				});
			}
			result = await pollGcpStatus({ gcp, upstreamId, clientKey, createdAt: meta?.created_at });
		} else {
			let rep;
			try {
				rep = createRegenProvider();
			} catch {
				return unconfigured(res);
			}
			// liveHandle, not jobId: a failover successor on the paid default lane
			// keeps Replicate's bare prediction id as its handle.
			result = await rep.status(liveHandle);
		}
	} catch {
		// A transient poll error shouldn't fail the job: it reads as still running,
		// so the client's loop retries. Past the allowance the stall check below
		// hands it on: a worker that stopped answering must not keep a caller
		// polling forever, or end a job another lane could still serve.
		result = { status: 'running' };
	}

	// "Match my photo" has a hard allowance: a job still pending past it moves to
	// the standard photo lane through the failover below instead of making the user
	// wait out a cold start that measured 16 minutes (see _lib/forge-pixal3d-guard.js).
	if (allowanceExceeded({ backend: meta?.backend, status: result.status || 'running', createdAt: meta?.created_at })) {
		result = { status: 'failed', error: `Match my photo did not finish inside ${PIXAL3D_ALLOWANCE_S}s; continuing on the standard engine.` };
	}

	// A job the finalizer already failed, or one still pending past its allowance
	// (forge-job-deadline.js), takes the failure path below like a failure its
	// lane reported, so it moves to the next lane instead of ending there.
	const stalled = stalledHandover({ pendingStatus: result.status || 'running', row: meta });
	if (stalled) result = stalled;

	let durable = null;
	if (result.status === 'done' && result.resultGlbUrl) {
		// The compression choice a caller requested at submit time (see
		// _lib/forge-job-options.js): this poll is a LATER, separate invocation
		// with no access to that original request body, so it was bound to the
		// job handle then and is looked up now. Absent when nothing non-default
		// was requested, or Redis is unavailable: both fail open to uncompressed.
		const boundOpts = await optionsForJob(jobId);
		// Copy the mesh into our own storage so the model is permanent (provider
		// delivery URLs expire) and serve the durable CDN url. Falls back to the
		// provider url where the store is unavailable. Always scored for quality
		// (glb-quality.js): free, deterministic, and the signal every lane's
		// completion should carry regardless of which provider produced it.
		durable = await materializeCreation({
			replicateJobId: upstreamId,
			clientKey,
			userId: await sessionUserIdFromReq(req),
			glbUrl: result.resultGlbUrl,
			quality: true,
			compress: boundOpts?.compression || null,
			derivePbr: boundOpts?.derivePbr !== false,
			bbox: boundOpts?.bbox ?? null,
			lods: boundOpts?.lods === true,
			workerStats: result.workerStats ?? null,
			rejectInvalidModel: true,
		});
		// A lane that said done but served something that is not a model has
		// failed: the failure path below cools it and hands the job on.
		if (durable?.invalidModel) result = { status: 'failed', error: durable.error };
	}
	if (result.status === 'done' && result.resultGlbUrl) {
		// Post-generation vision-QA verdict for the async self-host lanes: the
		// High/MAX realism path (self-host TRELLIS / Hunyuan3D) completes here.
		// Tier-scoped (default High only) and fail-open, so draft/standard pay no
		// scoring latency and a vision outage never withholds the delivered model.
		// Surfaced so the client can show the score and offer a one-click regenerate
		// on a failing verdict.
		let qualityGate;
		if (durable?.glbUrl && qualityGateAppliesTo(meta?.tier)) {
			qualityGate = await scoreQualityGate({
				glbUrl: durable.glbUrl,
				prompt: meta?.prompt || null,
				tier: meta?.tier || null,
				backend: meta?.backend || null,
				referenceImageUrl: meta?.preview_image_url || null,
			});
		}
		// Populate the result cache this job was bound to at submit time (text→3D,
		// non-high-tier, platform-keyed lanes only: see forgeResultCacheKey). A
		// job with no binding (image mode, high tier, BYOK) is a no-op here.
		// Written after the vision verdict and with the creation row, so a model
		// that failed the verdict is never cached and a removed one is never served.
		const boundCacheKey = await cacheKeyForJob(jobId);
		if (boundCacheKey && durable?.glbUrl) {
			await putCachedForgeResult(boundCacheKey, {
				glb_url: durable.glbUrl,
				creation_id: durable.id ?? null,
				backend: meta?.backend || null,
				tier: meta?.tier || null,
				path: meta?.path || null,
				quality: durable.quality || null,
				quality_gate: qualityGate || null,
			});
		}
		// `json` here is the raw sender, not the token-minting wrapper: a job
		// coalesced across headerless callers is polled by all of them under the
		// shared anon key, so findByJob would hand each one the first caller's
		// row. Only a real client key scopes the lookup to the poller's own row;
		// headerless callers already got their manage_token on submit.
		return (ownerClientKey(clientKey) && meta ? json : sendJson)(res, 200, {
			job_id: jobId,
			creation_id: durable?.id ?? meta?.id ?? null,
			status: 'done',
			glb_url: durable?.glbUrl ?? result.resultGlbUrl,
			durable: Boolean(durable),
			quality: durable?.quality || null,
			quality_gate: qualityGate || undefined,
			compression: durable?.compression || null,
			// AniGen's GLB already carries a skeleton and skin weights. Tell the
			// client so it can skip offering a separate rerig step.
			rigged: result.rigged || undefined,
			joint_count: result.jointCount ?? undefined,
			// PartCrafter / HoloPart / segment all hand back the same named-part
			// manifest shape, so Restyle Studio's part picker reads it the same
			// way regardless of which worker produced the mesh.
			parts: result.parts ?? undefined,
			part_count: result.partCount ?? undefined,
			parts_manifest_url: result.manifestUrl ?? undefined,
			// Worker-measured queue/GPU time and the parameters that actually ran
			// (TRELLIS.2). Absent when the serving worker does not report them.
			worker_stats: result.workerStats ?? undefined,
			...metaFields,
		});
	}
	if (result.status === 'failed') {
		// Persist the RAW provider error for operators, but never relay it: the
		// adapter strings can name the vendor ("meshy task not found"), its billing
		// state, a task id, an IP, or a leaked key. Mask to neutral copy on the wire.
		// A row the finalizer already failed is not written (or refunded) twice.
		if (!result.alreadyFailed) {
			await markFailed({ replicateJobId: upstreamId, clientKey, error: result.error });
			// A rig the worker failed does not count against the caller's allowance.
			await refundFailedRigJob({ meta, upstreamId }).catch(() => {});
		}

		// Cool the platform lane that actually failed so health-aware routing
		// steers new submits away immediately: the poll-time twin of the
		// submit-side cooldown. BYOK lanes are excluded (never auto-selected).
		const failedBackend = meta?.backend || null;
		const platformLaneFailed = Boolean(failedBackend && BACKENDS[failedBackend] && !BACKENDS[failedBackend].byok);
		// A worker that refuses the INPUT is healthy: the image was the problem, and
		// cooling the lane would send the next user's good request elsewhere.
		const inputUnusable = isUnusableInputError(result.error);
		// One job that ran out of time is not evidence the lane is broken: a
		// stalled job moves on without cooling the lane for everyone else.
		if (platformLaneFailed && !inputUnusable && !result.stalled) await markLaneUnhealthy(failedBackend);

		// Automatic redispatch (see _lib/forge-failover.js): recover the original
		// inputs from the creation row and continue the SAME job on the next
		// configured lane: the client keeps polling this id and sees
		// status:"running" with a new backend instead of a dead end. Scoped to
		// platform jobs with a stored reference view, and BYOK vendors are never
		// silently swapped. A sketch job whose scribble worker failed continues on
		// the standard image lanes, which read the drawing as a picture; a drawing
		// the worker could not read at all would fail on every lane, so it stops here.
		let attempted = [...new Set([...(live?.attempted || []), failedBackend].filter(Boolean))];
		const hop = live?.hop || 0;
		const sketchFallback = meta?.path === 'sketch';
		const redispatchable =
			platformLaneFailed &&
			hop < MAX_FAILOVER_HOPS &&
			meta?.preview_image_url &&
			!(sketchFallback && inputUnusable);
		// Every lane the redispatch asks, so an exhausted chain can name them.
		const asked = [];
		if (redispatchable) {
			try {
				const submitted = await submitNextRedispatchLane({
					attempted,
					country: requestTerritory(req),
					imageUrl: meta.preview_image_url,
					prompt: meta.prompt,
					tierId: meta.tier,
					path: sketchFallback ? 'image' : meta.path,
					asked,
				});
				if (submitted) {
					const nextLane = submitted.backend;
					// Lanes that refused the submit join the list, so they are never re-asked.
					attempted = submitted.attempted;
					// Provenance row for the successor so later polls resolve its meta
					// and the success path materializes into the store as usual. The
					// redispatch reconstructs from the primary stored view, so a
					// multi-view original degrades visibly (views_used: 1), never silently.
					const successorId = await createCreation({
						clientKey,
						userId: await sessionUserIdFromReq(req),
						ipHash: hashIp(clientIp(req)),
						prompt: meta.prompt,
						previewImageUrl: meta.preview_image_url,
						replicateJobId: submitted.extJobId,
						viewsRequested: 1,
						viewsUsed: 1,
						multiview: false,
						backend: nextLane,
						tier: meta.tier,
						// The successor is an image job whatever the original was, so its
						// outcome is counted against the lane that actually serves it.
						path: sketchFallback ? 'image' : meta.path,
						// A poll carries no request body, so the successor inherits what
						// the original submit said it was for.
						destination: meta.destination,
						internal: meta.internal === true,
						visibility: meta.visibility ?? null,
						source: meta.source ?? null,
						// The X user the original was made for (acting-for.js) follows it.
						actingFor: meta.acting_for ?? null,
					});
					// Report "running" ONLY once the successor is durably chaseable -
					// otherwise the client would poll a dead handle forever.
					const bound = await bindJobSuccessor(jobId, {
						handle: submitted.handle,
						backend: nextLane,
						hop: hop + 1,
						attempted,
					});
					if (bound) {
						// Link the failed attempt to the successor now that the chain is
						// durable, so the outcome ledger records a recovery rather than a
						// loss (the health sensor and npm run forge:errors both read it).
						if (successorId) {
							await markSupersededBy({ replicateJobId: upstreamId, clientKey, successorId });
						}
						await recordHandover('handed_over', { from: failedBackend, to: nextLane, lanesTried: attempted });
						console.warn(
							`[forge] job failed on ${failedBackend}; auto-failover #${hop + 1} → ${nextLane}`,
						);
						return json(res, 200, {
							job_id: jobId,
							status: 'running',
							...metaFields,
							...timingFields,
							backend: nextLane,
							failover_from: failedBackend,
							...(sketchFallback ? { failover_note: SKETCH_FALLBACK_NOTE } : {}),
						});
					}
				}
			} catch (err) {
				console.warn(`[forge] poll-time failover redispatch failed: ${err?.message || err}`);
			}
		}

		// Terminal (no failover took it), so the generation's charge goes back,
		// unless the person's own photo was the problem (forge-charge-ledger.js).
		await refundFailedGeneration(jobId, result.error);

		// The job could have moved on, but every lane that could take it failed,
		// refused or is over its handover budget: one specific answer, counted,
		// naming the lanes tried.
		const exhausted = Boolean(redispatchable);
		const lanesTried = [...new Set([...attempted, ...asked])];
		if (exhausted) await recordHandover('exhausted', { from: failedBackend, lanesTried });

		// Terminal: but never a bare dead end: name the configured lanes that can
		// still serve a fresh retry of this request, so a client can offer a
		// one-click engine switch instead of a bare error. Sketch keeps its single
		// purpose-built lane (reconstruct models do badly on drawings).
		const suggestions =
			meta?.path === 'sketch'
				? []
				: retryBackendSuggestions({ attempted: lanesTried, hasImage: Boolean(meta?.preview_image_url), country: requestTerritory(req) });
		// A job that ran on the caller's own provider account is explained in terms
		// of that account (rejected key, out of credits, refused content), not the
		// platform's generic "temporarily unavailable" copy. A house-key job stays on
		// the neutral copy: the account in question is ours, not the caller's.
		const ownKeyFailure =
			byokPoll && byokPoll.source !== 'house' && !result.stalled ? byokPollFailure(result, byokPoll.label, byokPoll.key) : null;
		return json(res, 200, {
			job_id: jobId,
			status: 'failed',
			error: ownKeyFailure
				? ownKeyFailure.error
				: sketchFallback && inputUnusable
					? SKETCH_UNREADABLE_MESSAGE
					: exhausted && asked.length
						? ALL_LANES_FAILED_POLL_MESSAGE
						: result.publicError || sanitizeJobError(result.error) || '3D generation hit a snag, please try again.',
			...(ownKeyFailure ? { error_code: ownKeyFailure.error_code } : {}),
			...(exhausted ? { reason: ALL_LANES_FAILED, lanes_tried: lanesTried } : {}),
			...metaFields,
			...(suggestions.length ? { retryable: true, retry_backends: suggestions } : {}),
		});
	}
	// A job still QUEUED on a scale-to-zero self-host worker is waiting on a
	// container boot, and that is the one wait a client can explain instead of
	// showing a stalled bar. Resolved from the cached lane-health snapshot (one
	// probe per 20s per instance, shared across every concurrent poll), and only
	// while queued: a worker that answered "running" is up by definition, so the
	// flag clears on a real signal rather than on a timer.
	const pendingStatus = result.status || 'running';
	const cold = pendingStatus === 'queued' ? await laneColdStart(metaFields.backend) : false;
	return json(res, 200, {
		job_id: jobId,
		status: pendingStatus,
		...metaFields,
		...timingFields,
		...(cold
			? { cold_start: true, cold_start_seconds: coldStartSecondsFor(metaFields.backend) }
			: {}),
	});
}

export default wrap(async (req, res) => {
	// The Airtable extension (integrations/airtable) submits and polls from its block
	// iframe with the user's own API key as a bearer, never a cookie.
	if (cors(req, res, { methods: 'GET,POST,DELETE,OPTIONS', extraOrigins: [AIRTABLE_BLOCKS_ORIGIN, ...DESIGN_APP_ORIGINS], nullOrigin: true })) return;
	if (!method(req, res, ['GET', 'POST', 'DELETE'])) return;

	const url = new URL(req.url, 'http://localhost');

	// ?line: the waiting line in front of the image step (_lib/forge-line.js). GET
	// is a check-in that keeps the caller's place and says where they are; DELETE
	// gives the place up (the page sends it when the person leaves).
	if (url.searchParams.has('line')) {
		const rl = await limits.mcp3dStatus(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);
		const identity = lineIdentityFor({
			accountId: await sessionUserIdFromReq(req),
			clientKey: clientKeyFrom(req),
			ipHash: hashIp(clientIp(req)),
		});
		if (req.method === 'DELETE') await lineLeave(REFERENCE_LINE, identity);
		if (req.method === 'POST') return json(res, 405, { error: 'method_not_allowed', message: 'Use GET to check in or DELETE to leave.' });
		return json(res, 200, lineStatusBody(await lineStatus(REFERENCE_LINE, identity)), { 'cache-control': 'private, no-store' });
	}
	if (req.method === 'DELETE') {
		return json(res, 405, { error: 'method_not_allowed', message: 'DELETE is only for leaving the waiting line (?line=1).' });
	}

	if (req.method === 'POST') {
		const isRig = (url.searchParams.get('action') || '').trim() === 'rig';
		// Every generation POST is counted by how it ended, the ones that never
		// made a job included (_lib/forge-prejob.js). Installed before the sign-in
		// check so its refusals are seen too.
		const submit = isRig ? null : observeForgeSubmit(res, { req, internal: isShowcaseSeedRequest(req) || isSmokeRequest(req) });
		// Making a model needs an account or a platform job (see
		// _lib/creator-account.js). Checked before idempotency, rate limits and
		// any provider spend, so an anonymous caller learns the one thing they
		// can act on and costs nothing.
		if (!(await requireCreator(req, res, { action: isRig ? 'rig a 3D model' : 'make a 3D model' }))) return;
		// ?action=rig auto-rigs an existing GLB; the default POST reconstructs a
		// mesh from a prompt (text→3D) or a reference image (image→3D).
		const caller = async () => {
			const userId = await sessionUserIdFromReq(req);
			return forgeCallerKey(userId ? `user:${userId}` : `ip:${clientIp(req)}`, req);
		};
		if (isRig) {
			return withForgeIdempotency(req, res, { scope: 'rig', caller, run: () => startRigJob(req, res) });
		}
		await submit.run(() => withForgeIdempotency(req, res, { scope: 'generate', caller, run: () => withPaidGenerationScope(() => startJob(req, res)) }));
		if (res.statusCode === 200 && !res.getHeader?.('idempotent-replayed')) recordConversion(req, 'forge_generation');
		return;
	}

	// ?catalog: the tier + backend + cost/time matrix the composer renders.
	// Public, no secrets; lets the UI communicate the time/cost trade-off and
	// which backends are live before the user commits. The payload only changes
	// on a redeploy (tiers/backends are static; `configured` reflects env
	// presence; `tools` also asks each worker on the server's own network for
	// its /health, cached 30 s), so it is heavily CDN-cacheable: one of the hottest GETs on the
	// site (every /forge load), now served almost entirely from the edge instead
	// of recomputing per request. stale-while-revalidate keeps it instant even as
	// the cache refreshes in the background.
	if (url.searchParams.has('catalog')) {
		// Paid-first mode with the account out of credit: name the free default that will run.
		const catalogBody = buildCatalog({ freeOnly: paidFirst() && (await paidLaneDown()) });
		// Measured health of "Match my photo", so the page states its real typical
		// time and whether new photos are currently routed to the standard engine.
		const pixalEntry = catalogBody.backends?.find((b) => b.id === 'pixal3d');
		if (pixalEntry?.configured) pixalEntry.health = await pixal3dLaneHealth();
		return json(res, 200, { ...catalogBody, tools: await forgeToolAvailabilityLive() }, {
			'cache-control': 'public, max-age=60, s-maxage=600, stale-while-revalidate=86400',
		});
	}

	// ?territory: the engines this visitor may not use because a model licence
	// excludes their region (or their region could not be resolved). Per
	// request, so it never shares the catalog's edge cache; the composer uses it
	// to disable those engines before anyone clicks Generate.
	if (url.searchParams.has('territory')) {
		return json(res, 200, territoryReport(req), { 'cache-control': 'private, no-store' });
	}

	// ?health: live-probes every platform backend's upstream (auth + quota
	// gates, zero vendor spend) so the UI and uptime checks see what a
	// generation would actually hit, not just which env vars exist. Cached
	// briefly per instance; rate-limited like status polling.
	if (url.searchParams.has('health')) {
		const rl = await limits.mcp3dStatus(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);
		const { probeForgeHealth } = await import('./_lib/forge-health.js');
		// The probe already memoizes per instance (60s TTL); a short edge cache
		// collapses an influx of identical health polls into one shared response
		// every ~30s instead of one origin probe per client. stale-while-revalidate
		// means a client never waits on a refresh: it sees the live status surface
		// update within ~30s while the CDN absorbs the load.
		return json(res, 200, await probeForgeHealth(), {
			'cache-control': 'public, max-age=15, s-maxage=30, stale-while-revalidate=120',
		});
	}

	// ?status: the `free` block of ?health on its own, for the status line on the
	// pages and for bots: is free generation up, and the one thing to do about it.
	// Same probe, same memo and same limits as ?health.
	if (url.searchParams.has('status') && !url.searchParams.has('job')) {
		const rl = await limits.mcp3dStatus(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);
		const { probeForgeHealth } = await import('./_lib/forge-health.js');
		return json(res, 200, (await probeForgeHealth()).free, {
			'cache-control': 'public, max-age=15, s-maxage=30, stale-while-revalidate=120',
		});
	}

	// ?progress: the pre-submit crumbs for a trace id the caller passed on its own
	// still-open POST (see _lib/forge-progress.js). Answers instantly from the
	// shared cache, and an unknown trace is an empty list rather than an error:
	// polling ahead of the first milestone is the normal case, not a fault.
	if (url.searchParams.has('progress')) {
		const traceId = (url.searchParams.get('progress') || '').trim();
		if (!normalizeTraceId(traceId)) {
			return json(res, 400, {
				error: 'invalid_progress_id',
				message: 'Pass ?progress=<id> using the same id sent as progress_id on the POST.',
			});
		}
		const rl = await limits.mcp3dStatus(clientIp(req));
		if (!rl.success) return rateLimited(res, rl);
		return json(res, 200, { progress: await readForgeProgress(traceId) });
	}

	const jobId = (url.searchParams.get('job') || '').trim();
	if (!jobId) {
		return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll a job.' });
	}
	return pollJob(req, res, jobId);
});
