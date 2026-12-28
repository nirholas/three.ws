// Text → image helper for the 3D Studio MCP.
//
// The ladder, walked in this order (first that serves wins):
//   1. Vertex AI Gemini image (GOOGLE_CLOUD_PROJECT and a GCP credential, see
//      gcp-credentials.js; VERTEX_IMAGEN_ENABLED=0 turns it off; leads unless
//      VERTEX_IMAGEN_FIRST=0)
//   2. NVIDIA NIM FLUX.2 klein 4B (NVIDIA_API_KEY, free)
//   3. Vertex in its legacy position (only when VERTEX_IMAGEN_FIRST=0)
//   4. Hugging Face routed fal-ai, then 5. WaveSpeed (HF_TOKEN)
//   6. Livepeer federation (LIVEPEER_FEDERATION_ENABLED, dark by default; see
//      api/_providers/livepeer.js)
//   7. Pollinations (keyless, protected in position: always after every keyed
//      rung and ahead of the paid backstop)
//   8. Replicate flux-schnell (REPLICATE_API_TOKEN, paid backstop, $0.003/image)
//   9. Our own NVIDIA L4 engine (MODEL_IMAGE_URL, workers/model-image; see
//      api/_lib/image-engine.js). Taken only after the keyless rung failed or
//      stated a wait, and only while the budget left holds its start-up. Unset,
//      the rung does not exist.
//
// Each rung's breaker lives in api/_lib/image-rung-breaker.js; the order above
// is mirrored there (imageLadderRungs) for the health endpoint.
//
//   VERTEX_IMAGEN_MODEL     : override the Vertex image model (default and fallback: api/_lib/image-model.js)
//   REPLICATE_TXT2IMG_MODEL : optional Replicate model override
//
// The image-to-3D backend (TRELLIS / Hunyuan3D / TripoSR) reconstructs a
// textured GLB from the generated image. Both steps share the same call site.

import {
	IMAGE_RUNG_KEYS,
	readRungStates,
	admitRung,
	recordRungFailure,
	recordRungSuccess,
	classifyRungFailure,
	statedRetryAfterSeconds,
	MAX_STATED_WAIT_SECONDS,
} from '../_lib/image-rung-breaker.js';
import { SPEND_REFUSED_HEADER, isSpendRefusal } from '../_lib/spend-guard.js';
import { paidLaneDown, notePaidLaneFailure } from '../_lib/forge-capacity.js';
import { fetchUpstream } from '../_lib/upstream-fetch.js';
import { vertexImageConfigured } from '../_lib/gcp-credentials.js';
import { reserveProviderRateSlot, SCALE_LIMITS } from '../_lib/forge-scale.js';
import { persistImageBase64, persistImageBytes, looksLikeImageBytes } from '../_lib/image-persist.js';
import { editXaiImage, xaiImageConfigured } from '../_lib/xai-image.js';
import { xaiKeyFor, xaiCallKey } from '../_lib/xai-access.js';
import { NIM_FLUX_MODEL, NIM_FLUX_URL, NIM_FLUX_TIMEOUT_MS, nimFluxBody } from '../_lib/nim-flux.js';
import {
	IMAGE_ENGINE_RUNG,
	imageEngineUrl,
	imageEngineAdmission,
	imageEngineGenerate,
	engineImageIsBlank,
	startImageEngineShadow,
} from '../_lib/image-engine.js';

const REPLICATE_BASE = 'https://api.replicate.com/v1';
const DEFAULT_TXT2IMG_MODEL = 'black-forest-labs/flux-schnell';
// The wait stated when our own spending limit closes the paid rung: the keyless
// rung's interval, the next moment a free image can be made.
const SPEND_REFUSED_RETRY_S = 45;

// `Prefer: wait` asks Replicate to hold the create request open until the
// prediction finishes, but it only waits ~60s and, under load or with a cold
// model, returns the prediction still `starting`/`processing` and output-less.
// flux-schnell finishes in a few seconds, so we poll the prediction's status
// URL to a terminal state rather than dead-ending the FREE, never-fail text→3D
// lane on a transient "did not complete (status: starting)". Bounded so a truly
// stuck prediction still fails over instead of stalling the serverless budget.
const REPLICATE_POLL_TIMEOUT_MS = 45_000;
const REPLICATE_POLL_INTERVAL_MS = 1_500;
const REPLICATE_TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'canceled']);

// Poll a Replicate prediction's `get` URL until it reaches a terminal state.
// Returns the final prediction object on success; throws on a failed/canceled
// prediction; returns the last seen object (caller surfaces a clear error) when
// the poll budget is exhausted. A transient poll blip is retried within budget,
// never fatal — the prediction keeps running upstream regardless.
async function pollReplicatePrediction(getUrl, token, { timeoutMs = REPLICATE_POLL_TIMEOUT_MS } = {}) {
	const deadline = Date.now() + Math.min(REPLICATE_POLL_TIMEOUT_MS, Math.max(1_000, timeoutMs));
	let last = null;
	while (Date.now() < deadline) {
		await sleep(REPLICATE_POLL_INTERVAL_MS);
		let res;
		try {
			res = await fetch(getUrl, {
				headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
				signal: AbortSignal.timeout(15_000),
			});
		} catch {
			continue;
		}
		const data = await res.json().catch(() => ({}));
		if (!res.ok) continue;
		last = data;
		if (data.status === 'succeeded') return data;
		if (data.status === 'failed' || data.status === 'canceled') {
			const reason = data.error ? `: ${String(data.error).slice(0, 160)}` : '';
			throw new Error(`text-to-image ${data.status}${reason}`);
		}
	}
	return last;
}

// Every keyed rung sits behind one classified breaker
// (api/_lib/image-rung-breaker.js): a billing, credits or auth refusal parks a
// rung for 5 minutes, a stated Retry-After is honored to the second, a timeout,
// 5xx or unusable body parks it for 60 s, and a refusal about the prompt parks
// nothing. When the window ends one probe goes through; its success closes the
// breaker, so no rung stays disabled until a restart. The breaker keys are the
// legacy cooldown keys, so forge-reference-image.js and the Vertex lane's own
// breaker in vertex-image-breaker.js, which marks its errors breakerRecorded,
// read and write the same state.
export const VERTEX_IMAGE_COOLDOWN_KEY = IMAGE_RUNG_KEYS.vertex;

// NVIDIA NIM FLUX: a synchronous genai invoke (no 202/poll) that returns
// { artifacts: [{ base64, finishReason }] }. The pinned model (FLUX.2 klein 4B,
// because FLUX.1 hangs on NVIDIA's gateway), its body and its 30s cap live in
// nim-flux.js, shared with the health check and the hourly production probe.
const NIM_TIMEOUT_MS = NIM_FLUX_TIMEOUT_MS;

// NVCF fronts the free NIM lane with a gateway that answers a cold model or a
// momentary capacity/routing blip with a transient 502/503/504 that returns
// FAST (not the slow-job path — that comes back 200/202). The TRELLIS provider
// already retries these once and it measurably keeps the free lane from
// dead-ending straight to the (often equally throttled) paid backstop and
// surfacing to the user as a hard 502; mirror that here. A genuine socket/DNS
// blip (non-timeout network error) gets the same single retry. A real *timeout*
// is deliberately NOT retried: the request already burned the full window, so a
// second attempt would just double the wait before failover (the same reasoning
// that makes the TRELLIS submit timeout terminal). Bounded to one extra attempt
// so a genuinely-down gateway still hands off fast.
// ── Ladder budget ─────────────────────────────────────────────────────────
// Every lane below is bounded on its own (Vertex 90s, NIM 30s, Replicate 45s
// of polling), but the LADDER once was not: a stalled leading lane burned its
// full window, then the next lane burned its own, and the caller's socket
// (ChatGPT Actions allow ~45s, the OKX/MCP clients 90s) was long gone before a
// job even existed. Measured on 2026-08-25: text submits hung 95s+ with no
// answer, or took 156s to say "busy", while image submits answered in 3.7s.
//
// The ladder now shares ONE budget (TEXT_TO_IMAGE_BUDGET_MS, default 60s, or
// the caller's `budgetMs`). Each lane gets min(its own ceiling, what is left),
// and while a fallback lane still remains the current lane is capped at
// max(a quarter of the budget, 60% of what is left) so a stalled leader hands
// off with real time to spare. The keyless rung's slice (keylessReserveMs) is
// held back first: the lanes ahead of it split only the pool above it. A lane
// without a real slice of that pool left is skipped, and an exhausted ladder
// surfaces a retryable rate_limited error the forge boundary already maps to a
// fast 429 with a Retry-After.
// Vertex's own ceiling lives in vertex-imagen.js (90s); mirrored here so the
// ladder math can cap it without importing the lane eagerly.
const VERTEX_LANE_CEILING_MS = 90_000;
const DEFAULT_BUDGET_MS = 60_000;
export function ladderBudgetMs(override) {
	const env = Number(readEnv('TEXT_TO_IMAGE_BUDGET_MS'));
	const chosen = Number(override) || (Number.isFinite(env) && env > 0 ? env : DEFAULT_BUDGET_MS);
	return Math.max(5_000, chosen);
}
// Pure: how long the current lane may run. `budgetMs` is the ladder total,
// `remainingMs` what is left of it, `laneRemains` whether a fallback follows,
// `reserveMs` the slice held back for the rung that must still get to run (the
// keyless one). The lanes ahead of it split only what is left after the reserve.
export function laneTimeoutMs(ownCeilingMs, { budgetMs, remainingMs, laneRemains, reserveMs = 0 }) {
	const pool = remainingMs - reserveMs;
	if (pool <= 0) return 0;
	let cap = pool;
	if (laneRemains) cap = Math.min(pool, Math.max((budgetMs - reserveMs) * 0.25, pool * 0.6));
	return Math.max(0, Math.min(ownCeilingMs, Math.floor(cap)));
}
// The slice of the budget the keyless rung is guaranteed. Without it, on
// 2026-11-26 a hanging NIM rung and the HF rungs could spend the budget down to
// the 10% skip line, and the one rung that was serving was skipped. Pollinations
// answers in 2 to 3 s and up to ~8 s under load: half a small budget up to 8 s,
// 30% of a large one, never more than 15 s.
export function keylessReserveMs(budgetMs) {
	return Math.floor(Math.min(15_000, Math.max(budgetMs * 0.3, Math.min(8_000, budgetMs * 0.5))));
}
function budgetExhausted(budgetMs) {
	return Object.assign(
		new Error('Image generation is taking longer than usual, please retry in a few seconds.'),
		{ code: 'rate_limited', queued: true, retryAfter: 15, budgetMs },
	);
}

const NIM_GATEWAY_RETRY_STATUSES = new Set([502, 503, 504]);
const NIM_MAX_ATTEMPTS = 2;
const NIM_RETRY_DELAY_MS = 1_200;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// FLUX wants explicit pixel dimensions (multiples of 64). Map the caller's
// aspect ratio to a sensible ~1MP size; anything unmapped falls back to square.
const NIM_DIMENSIONS = {
	'1:1': [1024, 1024],
	'16:9': [1344, 768],
	'9:16': [768, 1344],
	'4:3': [1024, 768],
	'3:4': [768, 1024],
	'3:2': [1216, 832],
	'2:3': [832, 1216],
};

function readEnv(name) {
	if (typeof process !== 'undefined' && process.env && process.env[name]) return process.env[name];
	return null;
}

// Record which provider actually served an image so spend attribution and
// debugging work (the forge job also persists result.model as text_to_image_model).
function logImageProvider(result) {
	if (result?.model) console.log(`[text-to-image] served by ${result.model}`);
	return result;
}

// Pull the first https image URL out of Replicate's `output`, which flux models
// emit as an array of URLs (sometimes a bare string for single-image models).
function extractImageUrl(output) {
	if (!output) return null;
	if (typeof output === 'string') return /^https?:\/\//.test(output) ? output : null;
	if (Array.isArray(output)) {
		for (const v of output) if (typeof v === 'string' && /^https?:\/\//.test(v)) return v;
	}
	if (typeof output === 'object') {
		for (const k of ['image', 'url', 'output']) {
			if (typeof output[k] === 'string' && /^https?:\/\//.test(output[k])) return output[k];
		}
	}
	return null;
}

// Best-effort retry hint (in seconds) for a throttled request. Prefers the
// standard Retry-After header; falls back to the "resets in ~Ns" phrasing
// Replicate uses in its throttle message. Defaults to a short, sane backoff.
function parseRetryAfter(headers, message) {
	const header = headers?.get?.('retry-after');
	const fromHeader = header ? Number.parseInt(header, 10) : NaN;
	if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.min(MAX_STATED_WAIT_SECONDS, fromHeader);
	const m = /resets in ~?(\d+)\s*s/i.exec(message || '');
	if (m) return Math.min(MAX_STATED_WAIT_SECONDS, Number.parseInt(m[1], 10));
	return 10;
}

// ── Hugging Face routed providers ──────────────────────────────────────────
// HF's own inference backend deprecated every text-to-image model (410 on
// FLUX and SDXL, verified 2026-08-27), but the same HF_TOKEN routes to the
// inference providers HF fronts, billed through the HF account the 3D lane
// already uses. Two independent providers, two rungs: a fal-ai outage does
// not take WaveSpeed with it. Both serve FLUX.1-schnell in a few seconds.
//
// The second rung was nscale until the router began refusing every
// /nscale/... request with 400 "Direct requests to /nscale are no longer
// supported" and HF dropped nscale from FLUX.1-schnell's provider mapping
// (probed 2026-11-25). The live mappings are listed at
// https://huggingface.co/api/models/black-forest-labs/FLUX.1-schnell?expand[]=inferenceProviderMapping
const HF_ROUTER = 'https://router.huggingface.co';
const HF_IMAGE_TIMEOUT_MS = 45_000;
const WAVESPEED_POLL_INTERVAL_MS = 500;

function waitOrAbort(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal.aborted) return reject(signal.reason);
		const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
		const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
		signal.addEventListener('abort', onAbort, { once: true });
	});
}

// WaveSpeed answers a submit with a task, not an image: poll its result URL
// until the task completes, then download the first output. The poll goes
// through the HF router (same path, /wavespeed prefix) so the HF token
// authorizes it, exactly as HF's own client does
// (huggingface.js packages/inference/src/providers/wavespeed.ts).
async function wavespeedResult(data, { signal, headers }) {
	const task = data?.data;
	if (task?.status === 'completed' && task.outputs?.[0]) return downloadWavespeedOutput(task.outputs[0], signal);
	const getUrl = task?.urls?.get;
	if (!getUrl) throw new Error(`wavespeed returned no task: ${String(data?.message || '').slice(0, 120)}`);
	const resultUrl = `${HF_ROUTER}/wavespeed${new URL(getUrl).pathname}`;
	for (;;) {
		const res = await fetch(resultUrl, { headers: { authorization: headers.authorization, accept: 'application/json' }, signal });
		if (!res.ok) {
			const detail = await res.text().catch(() => '');
			throw Object.assign(new Error(`wavespeed task status ${res.status}: ${detail.slice(0, 160)}`), { providerStatus: res.status });
		}
		const result = (await res.json())?.data;
		if (result?.status === 'completed') {
			if (!result.outputs?.[0]) throw new Error('wavespeed completed with no output url');
			return downloadWavespeedOutput(result.outputs[0], signal);
		}
		if (result?.status === 'failed') throw new Error(`wavespeed task failed: ${String(result.error || 'no reason given').slice(0, 160)}`);
		await waitOrAbort(WAVESPEED_POLL_INTERVAL_MS, signal);
	}
}

async function downloadWavespeedOutput(url, signal) {
	if (!/^https:\/\//.test(url)) throw new Error('wavespeed returned a non-https output url');
	const res = await fetchUpstream(url, { signal }, { name: 'wavespeed:image-download', timeoutMs: 30_000, attempts: 2 });
	return Buffer.from(await res.arrayBuffer());
}

export const HF_IMAGE_PROVIDERS = Object.freeze([
	{
		id: 'fal-ai',
		model: 'hf/fal-ai/flux-schnell',
		url: `${HF_ROUTER}/fal-ai/fal-ai/flux/schnell`,
		body: (prompt, width, height, seed) => ({
			prompt,
			image_size: { width, height },
			num_inference_steps: 4,
			num_images: 1,
			// fal schema: integer seed, no max documented; the uint32 seed is sent as is.
			...(Number.isInteger(seed) ? { seed } : {}),
		}),
		// fal answers with a hosted URL; the bytes are fetched and persisted so the
		// reference image lives on our storage like every other lane's.
		extract: async (data, { signal }) => {
			const url = data?.images?.[0]?.url;
			if (!url || !/^https:\/\//.test(url)) throw new Error('fal-ai returned no image url');
			// The caller's signal cancels an abandoned request, but it does not bound
			// a hosted URL that accepts the connection and then stalls, so the
			// download carries its own deadline and one retry on top.
			const res = await fetchUpstream(
				url,
				{ signal },
				{ name: 'fal:image-download', timeoutMs: 30_000, attempts: 2 },
			);
			return Buffer.from(await res.arrayBuffer());
		},
	},
	{
		id: 'wavespeed',
		model: 'hf/wavespeed/flux-schnell',
		url: `${HF_ROUTER}/wavespeed/api/v3/wavespeed-ai/flux-schnell`,
		// WaveSpeed takes the size as "W*H", not "WxH" or an object.
		body: (prompt, width, height, seed) => ({
			prompt,
			size: `${width}*${height}`,
			num_inference_steps: 4,
			num_images: 1,
			// WaveSpeed schema: integer seed, no max documented (-1 means random);
			// the uint32 seed is sent as is.
			...(Number.isInteger(seed) ? { seed } : {}),
		}),
		extract: wavespeedResult,
	},
]);

async function hfRoutedImage(provider, prompt, aspectRatio, seed, { timeoutMs = HF_IMAGE_TIMEOUT_MS } = {}) {
	const token = readEnv('HF_TOKEN');
	const [width, height] = NIM_DIMENSIONS[aspectRatio] || NIM_DIMENSIONS['1:1'];
	const signal = AbortSignal.timeout(Math.max(1_000, Math.min(HF_IMAGE_TIMEOUT_MS, timeoutMs)));
	const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' };
	const transportError = (err) => {
		const aborted = err?.name === 'AbortError' || err?.name === 'TimeoutError';
		return Object.assign(new Error(aborted ? `hf ${provider.id} timed out` : `hf ${provider.id} unreachable: ${err?.message}`), {
			code: aborted ? 'rate_limited' : 'provider_unreachable',
			...(aborted ? { timedOut: true } : {}),
		});
	};
	let res;
	try {
		res = await fetch(provider.url, {
			method: 'POST',
			headers,
			body: JSON.stringify(provider.body(prompt, width, height, seed)),
			signal,
		});
	} catch (err) {
		throw transportError(err);
	}
	if (!res.ok) {
		const detail = await res.text().catch(() => '');
		const err = new Error(`hf ${provider.id} returned ${res.status}: ${detail.slice(0, 160)}`);
		err.providerStatus = res.status;
		if (res.status === 429 || res.status === 402) err.code = 'rate_limited';
		const wait = res.status === 429 ? statedRetryAfterSeconds(res.headers) : undefined;
		if (wait) err.retryAfter = wait;
		throw err;
	}
	let bytes;
	try {
		bytes = await provider.extract(await res.json(), { signal, headers });
	} catch (err) {
		// A task that outlives the lane's deadline mid-poll is a timeout, not a fault.
		if (signal.aborted) throw transportError(err);
		throw err;
	}
	if (!looksLikeImageBytes(bytes)) throw new Error(`hf ${provider.id} returned a non-image body`);
	return { imageUrl: await persistImageBytes(bytes, { generated: true }), model: provider.model };
}

// ── Pollinations (keyless) ─────────────────────────────────────────────────
// The last free rung. No key, no account, a real FLUX image in ~2-3 s, lower
// fidelity than the keyed lanes, which is why it sits behind them. It exists
// so that a day when every keyed provider is down still produces a model
// instead of a 429; the text chain already relies on the same service.
const POLLINATIONS_TIMEOUT_MS = 40_000;
// Pollinations validates `seed <= 2147483647` and answers 400 above it. Every
// other lane, the public image API and the Forge page (which mints seeds from a
// Uint32Array) work in uint32, so half of all seeded requests were refused here
// on 2026-11-26, the day this was the only rung serving. Fold instead of
// rejecting: the mapping is fixed, so a replayed seed still reproduces its image.
const POLLINATIONS_SEED_MAX = 2_147_483_647;
const pollinationsSeed = (seed) => seed % (POLLINATIONS_SEED_MAX + 1);
// How long a refusal's stated wait is believed for. Pollinations says 45 s; a
// bogus header must not park a user's retry for minutes.
const POLLINATIONS_MAX_RETRY_AFTER_S = 120;

// Pollinations explains a refusal in a JSON body, e.g. 402
// {"error":{"code":"FREE_LIMIT","message":"Free limit reached: 1 image every
// 45 seconds per IP..."}}. Surface it so a log says why, not just the status.
async function pollinationsErrorDetail(res) {
	const text = await res.text().catch(() => '');
	if (!text) return '';
	let detail = text;
	try {
		const body = JSON.parse(text);
		const e = body?.error;
		if (e && typeof e === 'object') detail = [e.code, e.message].filter(Boolean).join(' ');
		else if (typeof e === 'string') detail = e;
	} catch {
		// not JSON: keep the raw text
	}
	return `: ${detail.replace(/\s+/g, ' ').trim().slice(0, 200)}`;
}
async function pollinationsImage(prompt, aspectRatio, seed, { timeoutMs = POLLINATIONS_TIMEOUT_MS } = {}) {
	const [width, height] = NIM_DIMENSIONS[aspectRatio] || NIM_DIMENSIONS['1:1'];
	const q = new URLSearchParams({
		width: String(width),
		height: String(height),
		nologo: 'true',
		model: 'flux',
		...(Number.isInteger(seed) && seed >= 0 ? { seed: String(pollinationsSeed(seed)) } : {}),
	});
	const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt.slice(0, 1_000))}?${q}`;
	let res;
	try {
		res = await fetch(url, { signal: AbortSignal.timeout(Math.max(1_000, Math.min(POLLINATIONS_TIMEOUT_MS, timeoutMs))) });
	} catch (err) {
		const aborted = err?.name === 'AbortError' || err?.name === 'TimeoutError';
		throw Object.assign(new Error(aborted ? 'pollinations timed out' : `pollinations unreachable: ${err?.message}`), {
			code: aborted ? 'rate_limited' : 'provider_unreachable',
			...(aborted ? { timedOut: true } : {}),
		});
	}
	if (!res.ok) {
		const err = new Error(`pollinations returned ${res.status}${await pollinationsErrorDetail(res)}`);
		err.providerStatus = res.status;
		// 402 here is Pollinations' own free-tier throttle, not a platform billing
		// state: tag it rate_limited (as the HF rung above already does for both
		// 429 and 402) so a caller never mistakes a dead free lane for the
		// platform's own paid Replicate/TRELLIS account running out of credit.
		if (res.status === 429 || res.status === 402) {
			err.code = 'rate_limited';
			// The free tier serves one image per 45 s per IP and says so in
			// Retry-After. Carry that wait: the forge boundary turns it into the
			// countdown the user sees, and without it the default (10 s) invited a
			// retry that was certain to be refused again.
			const wait = Number(res.headers.get('retry-after'));
			if (Number.isFinite(wait) && wait > 0) {
				err.retryAfter = Math.min(POLLINATIONS_MAX_RETRY_AFTER_S, Math.ceil(wait));
				err.queued = true;
			}
		}
		throw err;
	}
	const bytes = Buffer.from(await res.arrayBuffer());
	if (!looksLikeImageBytes(bytes)) throw new Error('pollinations returned a non-image body');
	return { imageUrl: await persistImageBytes(bytes, { generated: true }), model: 'pollinations/flux' };
}

// Image persistence moved to api/_lib/image-persist.js (shared by the NIM
// lane, the Vertex reference-image lane, and the Livepeer federation
// provider). See that module for why every synthesized image is persisted to
// R2 and handed on as a durable https URL, and why the format is sniffed from
// magic bytes rather than trusted from the provider's declared type.

// Vertex Imagen returns the PNG inline as a data: URI — persist it the same way
// the NIM lane persists its base64 artifact.
async function persistDataUriImage(result) {
	if (!result?.imageUrl?.startsWith('data:')) return result;
	const b64 = result.imageUrl.split(',')[1] || '';
	return { ...result, imageUrl: await persistImageBase64(b64, { generated: true }) };
}

// Free lane: FLUX.1-schnell on NVIDIA NIM. Synchronous invoke — the artifact
// comes back inline as base64, no poll. Caller guarantees NVIDIA_API_KEY is set.
// Throws on any failure (timeout, throttle, malformed body) so the caller can
// degrade to the paid lanes; never returns a half-result.
// No `seed`: the FLUX schema forbids extra fields and seed is not one of
// its inputs, so sending it turns every request into a 422 extra_forbidden.
async function nimFluxImage(prompt, aspectRatio, { timeoutMs = NIM_TIMEOUT_MS } = {}) {
	const key = readEnv('NVIDIA_API_KEY');
	const [width, height] = NIM_DIMENSIONS[aspectRatio] || NIM_DIMENSIONS['1:1'];
	const laneTimeout = Math.max(1_000, Math.min(NIM_TIMEOUT_MS, Number(timeoutMs) || NIM_TIMEOUT_MS));

	let lastErr = null;
	for (let attempt = 1; attempt <= NIM_MAX_ATTEMPTS; attempt++) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), laneTimeout);
		let res;
		try {
			res = await fetch(NIM_FLUX_URL, {
				method: 'POST',
				headers: {
					authorization: `Bearer ${key}`,
					accept: 'application/json',
					'content-type': 'application/json',
				},
				body: JSON.stringify(nimFluxBody(prompt, width, height)),
				signal: controller.signal,
			});
		} catch (err) {
			const aborted = err?.name === 'AbortError' || err?.name === 'TimeoutError';
			lastErr = Object.assign(
				new Error(aborted ? 'nim flux timed out' : `nim flux unreachable: ${err?.message}`),
				{ code: aborted ? 'rate_limited' : 'provider_unreachable', ...(aborted ? { timedOut: true } : {}) },
			);
			// A timeout already burned the full window — don't retry it (a second
			// attempt just doubles the wait before failover). A non-timeout network
			// blip gets one retry, mirroring the TRELLIS provider.
			if (!aborted && attempt < NIM_MAX_ATTEMPTS) {
				await sleep(NIM_RETRY_DELAY_MS);
				continue;
			}
			throw lastErr;
		} finally {
			clearTimeout(timer);
		}

		if (!res.ok) {
			const detail = await res.text().catch(() => '');
			const message = `nim flux returned ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`;
			// A fast transient gateway 5xx (cold model / capacity blip) gets one
			// retry before we surface it and cascade to the paid lanes.
			if (NIM_GATEWAY_RETRY_STATUSES.has(res.status) && attempt < NIM_MAX_ATTEMPTS) {
				lastErr = Object.assign(new Error(message), { providerStatus: res.status });
				await sleep(NIM_RETRY_DELAY_MS);
				continue;
			}
			// 429 (credit-metered free tier) is retryable upstream; surface it so a
			// caller can route, with the wait NVIDIA stated so the breaker honors it.
			const wait = res.status === 429 ? statedRetryAfterSeconds(res.headers) : undefined;
			throw Object.assign(new Error(message), {
				providerStatus: res.status,
				...(res.status === 429 ? { code: 'rate_limited' } : {}),
				...(wait ? { retryAfter: wait } : {}),
			});
		}

		const data = await res.json().catch(() => ({}));
		const artifact = data?.artifacts?.[0];
		const b64 = artifact?.base64;
		if (!b64) throw new Error('nim flux finished but produced no image');
		// A content filter answers 200 with a solid black frame and says so only in
		// finishReason. Persisting that frame as the reference sent every 3D backend
		// an image with no subject in it, and all three crashed on the empty mask
		// (TRELLIS, Hunyuan3D and TripoSG on 2026-10-08). Hand off to the next lane.
		const finish = artifact.finishReason ?? artifact.finish_reason;
		if (finish && finish !== 'SUCCESS') {
			throw Object.assign(new Error(`nim flux withheld the image (${finish})`), { code: 'safety_blocked' });
		}
		if (await isBlankFrame(Buffer.from(b64, 'base64'))) {
			throw Object.assign(new Error('nim flux returned a blank frame'), { code: 'safety_blocked' });
		}
		return { imageUrl: await persistImageBase64(b64, { generated: true }), model: NIM_FLUX_MODEL };
	}
	// Exhausted retries on a transient status/blip without a terminal verdict.
	throw lastErr || new Error('nim flux failed after retries');
}

// A frame with no subject in it: every channel flat to within a couple of
// levels, which is what a filtered render looks like whatever color it is
// filled with. No real reference photo comes close; even a plain-background
// product shot varies by tens of levels across the subject. An image sharp
// cannot read is not judged blank here; the 3D backend reports it properly.
export async function isBlankFrame(bytes) {
	try {
		const { default: sharp } = await import('sharp');
		const { channels } = await sharp(bytes).stats();
		return channels.length > 0 && channels.every((c) => c.stdev < 2);
	} catch {
		return false;
	}
}

// Background / lighting / composition cues that signal the caller already
// controls the scene. When one is present we leave the prompt untouched;
// otherwise we append cues that steer the image toward a single, evenly-lit
// subject on a plain background, which reconstructs into a far cleaner 3D mesh
// (TRELLIS / Hunyuan3D build geometry + texture from this one image).
//
// These are deliberately NOT art-style words. A "cartoon" or "stylized" subject
// still needs isolation + a plain background for good reconstruction — gating
// the suffix on style words (as an earlier version did, which also listed
// cartoon / stylized / colorful / vibrant) let "a cartoon fox" render a full
// illustrated forest scene on the Gemini lane: background clutter the 3D backend
// then tries, and fails, to reconstruct. Match whole words so a substring like
// "light" inside "lightsaber" can't wrongly suppress the cue either. The suffix
// only ever gets ADDED relative to the old behavior, so it can only push toward
// cleaner single-subject references, never toward busier scenes.
const COMPOSITION_CUE_WORDS = [
	'studio', 'light', 'bright', 'backlit', 'background', 'plain', 'white bg', 'isolated',
];
const COMPOSITION_CUE_RE = new RegExp(`\\b(?:${COMPOSITION_CUE_WORDS.join('|')})\\b`, 'i');
const FLUX_STYLE_SUFFIX = ', isolated subject, bright studio lighting, plain white background';

// Deliberate art-style words — when the caller names a rendering style
// (cartoon, voxel, watercolor…) the realism cues below must NOT fight it. This
// list is only ever consulted to SKIP adding realism words; it never suppresses
// the isolation suffix (see the regression note above — a cartoon fox still
// needs a plain background to reconstruct cleanly).
const ART_STYLE_WORDS = [
	'cartoon', 'anime', 'manga', 'toon', 'chibi', 'stylized', 'low[- ]poly', 'voxel',
	'pixel[- ]art', '8[- ]bit', '16[- ]bit', 'claymation', 'plasticine', 'illustration',
	'illustrated', 'painting', 'painterly', 'watercolor', 'sketch', 'hand[- ]drawn',
	'comic', 'cel[- ]shaded', 'origami', 'papercraft', 'plush', 'crochet', 'knitted',
	'lego', 'minecraft', 'abstract',
];
const ART_STYLE_RE = new RegExp(`\\b(?:${ART_STYLE_WORDS.join('|')})\\b`, 'i');

// Realism cues, added by default: the reference image is the sole source of the
// 3D model's texture and proportions, so photographic language here is what
// makes the final mesh read as a real object/person rather than a render.
// Skipped when the caller named an art style (respect the ask) — and the whole
// suffix pipeline stays untouched when the prompt already carries composition
// cues, exactly as before.
const REALISM_SUFFIX =
	', photorealistic, true-to-life materials and surface detail, sharp focus, professional product photograph';

// A human/humanoid subject needs portrait-photography language, not
// product-photography language — "professional product photograph" reads
// wrong for a person and steers FLUX toward glossy-mannequin skin instead of
// the pores/asymmetry/texture that make a reconstructed avatar look like an
// actual IRL person. Matched as whole words so "personality" or "manatee"
// can't false-positive off "person"/"man".
const PERSON_SUBJECT_WORDS = [
	'person', 'human', 'man', 'woman', 'guy', 'girl', 'boy', 'lady', 'gentleman',
	'people', 'face', 'portrait', 'selfie', 'model(?!s? of)', 'character(?!\\s+prop)',
	'warrior', 'knight', 'soldier', 'wizard', 'ninja', 'astronaut', 'pirate',
	'king', 'queen', 'hero', 'villain', 'avatar',
];
const PERSON_SUBJECT_RE = new RegExp(`\\b(?:${PERSON_SUBJECT_WORDS.join('|')})\\b`, 'i');
const PERSON_REALISM_SUFFIX =
	', photorealistic human, natural skin texture with visible pores and subtle asymmetry, ' +
	'realistic hair strands, natural catchlight in the eyes, portrait photography, shot on a DSLR ' +
	'with an 85mm lens, sharp focus';

export function enhanceFluxPrompt(raw) {
	const text = String(raw || '').trim();
	if (!text) return text;
	if (COMPOSITION_CUE_RE.test(text)) return text;
	let realism = '';
	if (!ART_STYLE_RE.test(text)) {
		realism = PERSON_SUBJECT_RE.test(text) ? PERSON_REALISM_SUFFIX : REALISM_SUFFIX;
	}
	return text + realism + FLUX_STYLE_SUFFIX;
}

// Generate a single image from a text prompt.
//
// Walks the rungs in order (Vertex, NIM, HF fal-ai, HF WaveSpeed, Livepeer,
// the keyless Pollinations rung, the paid Replicate backstop, then our own
// engine when MODEL_IMAGE_URL is set) and returns the first image served. A
// rung that fails hands off to the next one; a rung its breaker has parked
// costs nothing; the keyless rung always gets a reserved slice of the budget.
// When nothing serves, the thrown error carries the whole walk (`err.ladder`),
// the most useful cause (`err.ladderCause`) and, when any rung stated a wait,
// the shortest one as a retryable rate_limited error.
export async function textToImage(prompt, opts = {}) {
	const attempts = [];
	const at = { rung: null };
	const deadline = Date.now() + ladderBudgetMs(opts.budgetMs);
	let served;
	try {
		served = await walkLadder(prompt, opts, attempts, at);
	} catch (err) {
		const failed = finalizeLadderError(err, attempts, at.rung);
		if (!imageEngineUrl()) throw failed;
		const engine = await engineLastRung(prompt, opts, attempts, deadline);
		if (engine) return engine;
		throw finalizeLadderError(failed, attempts, null);
	}
	// A sampled share of served prompts is replayed on our engine in the
	// background and measured, never served (a no-op when it is not configured).
	startImageEngineShadow(enhanceFluxPrompt(prompt), {
		aspectRatio: opts.aspectRatio || '1:1',
		seed: Number.isInteger(opts.seed) && opts.seed >= 0 ? opts.seed : undefined,
		servedBy: served?.model ?? null,
	});
	return served;
}

// The self-hosted engine, the last rung. Reached only when the walk threw, the
// keyless rung was part of that walk (it failed, or it was parked on a wait it
// stated), and what is left of the budget holds the engine's start-up: a warm
// engine needs a few seconds, a cold one a model load, so a cold engine is
// skipped on a short budget rather than holding the caller's socket. Returns
// the image, or null after recording in `attempts` why it did not serve.
async function engineLastRung(prompt, { aspectRatio = '1:1', seed } = {}, attempts, deadline) {
	if (!attempts.some((a) => a.rung === 'pollinations')) return null;
	const remainingMs = deadline - Date.now();
	const { admit, warm, needMs } = await imageEngineAdmission(remainingMs);
	if (!admit) {
		attempts.push({
			rung: IMAGE_ENGINE_RUNG,
			outcome: 'skipped',
			failureClass: 'cold_start_over_budget',
			detail: `${warm ? 'warm' : 'cold'} engine needs ${needMs} ms, ${Math.max(0, remainingMs)} ms of the budget left`,
		});
		return null;
	}
	const key = IMAGE_RUNG_KEYS.selfhost;
	const entry = (await readRungStates([key])).get(key);
	if (!(await admitRung(key, entry))) {
		const record = entry?.record;
		const wait =
			record?.failureClass === 'rate_limited' && record.retryAfter > 0 && entry.retryInMs > 0
				? Math.ceil(entry.retryInMs / 1000)
				: undefined;
		attempts.push({ rung: IMAGE_ENGINE_RUNG, outcome: 'skipped', failureClass: record?.failureClass ?? null, ...(wait ? { retryAfter: wait } : {}) });
		return null;
	}
	try {
		const out = await imageEngineGenerate(enhanceFluxPrompt(prompt), {
			aspectRatio,
			seed: Number.isInteger(seed) && seed >= 0 ? seed : undefined,
			timeoutMs: remainingMs,
		});
		// Same guard as the NIM rung: a flat frame has no subject for the 3D step.
		if (await engineImageIsBlank(out.imageUrl)) {
			throw Object.assign(new Error('image engine returned a blank frame'), { code: 'safety_blocked' });
		}
		await recordRungSuccess(key, entry);
		return logImageProvider({ imageUrl: out.imageUrl, model: out.model });
	} catch (err) {
		const failure = await recordRungFailure(key, err);
		attempts.push({ rung: IMAGE_ENGINE_RUNG, outcome: 'failed', failureClass: failure.failureClass, status: failure.status, retryAfter: failure.retryAfter, detail: failure.detail, error: err });
		console.warn(`[text-to-image] ${IMAGE_ENGINE_RUNG} failed (${failure.failureClass}): ${err?.message}`);
		return null;
	}
}

// The useful cause of a failed walk: the rung that stated the shortest wait,
// else the last rung that really failed. When a wait was stated anywhere, the
// error becomes a retryable rate_limited one carrying it, so the caller's
// countdown is the true earliest moment a retry can be served.
function finalizeLadderError(err, attempts, rung) {
	if (!err || typeof err !== 'object') return err;
	if (rung && !attempts.some((a) => a.error === err)) {
		const failure = classifyRungFailure(err);
		attempts.push({ rung, outcome: 'failed', failureClass: failure.failureClass, status: failure.status, retryAfter: failure.retryAfter, detail: failure.detail, error: err });
	}
	const ladder = attempts.map(({ error, ...rest }) => rest);
	const waits = ladder.filter((a) => a.failureClass === 'rate_limited' && a.retryAfter > 0);
	const shortest = waits.reduce((best, a) => (!best || a.retryAfter < best.retryAfter ? a : best), null);
	const lastFailed = [...ladder].reverse().find((a) => a.outcome === 'failed') || null;
	Object.defineProperty(err, 'ladder', { value: ladder, enumerable: false, configurable: true, writable: true });
	err.ladderCause = shortest || lastFailed;
	if (shortest && err.code !== 'safety_blocked' && err.code !== 'unconfigured') {
		err.code = 'rate_limited';
		err.retryAfter = shortest.retryAfter;
		err.queued = true;
	}
	return err;
}

async function walkLadder(prompt, { aspectRatio = '1:1', skipNim = false, seed, budgetMs } = {}, attempts, at) {
	prompt = enhanceFluxPrompt(prompt);
	const budget = ladderBudgetMs(budgetMs);
	const deadline = Date.now() + budget;
	const remaining = () => deadline - Date.now();
	// Optional deterministic seed. Honored on the lanes that expose one (HF
	// routed, Pollinations, Livepeer, Replicate flux); NIM FLUX.2 klein and the
	// Vertex/Gemini image API have no seed input, so it is not sent there.
	const hasSeed = Number.isInteger(seed) && seed >= 0;
	const replicateToken = readEnv('REPLICATE_API_TOKEN');
	// An account known to be out of credit is no backstop: the ladder then ends at
	// the keyless rung, as it does with no token, and holds back no time for a call
	// certain to be refused. The health probe brings the account back.
	const replicateDry = !!replicateToken && (await paidLaneDown().catch(() => false));
	const token = replicateDry ? null : replicateToken;
	if (replicateDry) attempts.push({ rung: 'replicate', outcome: 'skipped', failureClass: 'credits' });
	// A project, a credential, and VERTEX_IMAGEN_ENABLED not switched off. Without
	// a credential the rung is skipped here, before its breaker is ever consulted.
	const hasVertex = vertexImageConfigured();
	const { livepeerFederationEnabled, livepeerTextToImage } = await import('../_providers/livepeer.js');
	const hasLivepeer = livepeerFederationEnabled();
	// Quality-first ordering: the Vertex Gemini image model outdraws 4-step
	// distilled FLUX for photoreal reference images, and it burns the GCP credit
	// pool the platform is funded to spend, so when the lane is configured it
	// leads by default. VERTEX_IMAGEN_FIRST=0 restores the legacy NIM-first order
	// without touching the lane's on/off gate (VERTEX_IMAGEN_ENABLED).
	const vertexFirst = hasVertex && readEnv('VERTEX_IMAGEN_FIRST') !== '0';
	const hasHf = !!readEnv('HF_TOKEN');

	// Every breaker is read once, up front: one cache round trip, and a rung the
	// breaker has parked is skipped without a network call.
	const states = await readRungStates(Object.values(IMAGE_RUNG_KEYS));
	const keylessOpen = states.get(IMAGE_RUNG_KEYS.pollinations)?.state === 'open';
	// Hold back the keyless rung's slice while it can serve, or the paid
	// backstop's slice while it is the one that follows. With the keyless rung
	// parked and no token, nothing follows, so the keyed rungs get it all.
	const reserve = !keylessOpen || token ? keylessReserveMs(budget) : 0;
	const laneMs = (ownCeilingMs, laneRemains, reserveMs = 0) =>
		laneTimeoutMs(ownCeilingMs, { budgetMs: budget, remainingMs: remaining(), laneRemains, reserveMs });
	// A rung ahead of the keyless one may start only with a real slice of the
	// pool left above the reserve.
	const canTryAhead = () => remaining() - reserve >= Math.max(1_000, budget * 0.1);
	const canTry = () => remaining() >= budget * 0.1;

	const skipped = (rung, entry) => {
		const record = entry?.record;
		const wait =
			record?.failureClass === 'rate_limited' && record.retryAfter > 0 && entry.retryInMs > 0
				? Math.ceil(entry.retryInMs / 1000)
				: undefined;
		attempts.push({ rung, outcome: 'skipped', failureClass: record?.failureClass ?? null, ...(wait ? { retryAfter: wait } : {}) });
		return wait;
	};
	// Run one rung behind its breaker. Returns the image, or null to hand off.
	const attemptRung = async (rung, key, call, { probe = {}, record = {}, sharedBreaker = false } = {}) => {
		const entry = key ? states.get(key) : null;
		if (key && !(await admitRung(key, entry, probe))) {
			skipped(rung, entry);
			return null;
		}
		at.rung = rung;
		try {
			const served = logImageProvider(await call());
			if (key) await recordRungSuccess(key, entry, { countsRefusals: !!record.refusedPrompt });
			return served;
		} catch (err) {
			let failure;
			// The Vertex lane's own breaker already classified and recorded this
			// failure with its own window; never overwrite it.
			if (!key || (sharedBreaker && err?.breakerRecorded)) failure = classifyRungFailure(err, record);
			else failure = await recordRungFailure(key, err, record);
			if (failure.failureClass === 'cooling') {
				attempts.push({ rung, outcome: 'skipped', failureClass: 'cooling' });
				return null;
			}
			attempts.push({ rung, outcome: 'failed', failureClass: failure.failureClass, status: failure.status, retryAfter: failure.retryAfter, detail: failure.detail, error: err });
			console.warn(`[text-to-image] ${rung} failed (${failure.failureClass}), falling back: ${err?.message}`);
			return null;
		} finally {
			at.rung = null;
		}
	};

	// The keyless rung always remains behind Vertex, so Vertex is never forced
	// past its own breaker.
	const tryVertex = async () => {
		const { generateImage, isConfigured } = await import('./vertex-imagen.js');
		if (!isConfigured() || !canTryAhead()) return null;
		return attemptRung(
			'vertex',
			IMAGE_RUNG_KEYS.vertex,
			async () =>
				persistDataUriImage(
					await generateImage(prompt, { aspectRatio, timeoutMs: laneMs(VERTEX_LANE_CEILING_MS, true, reserve) }),
				),
			{ sharedBreaker: true },
		);
	};

	if (vertexFirst) {
		const served = await tryVertex();
		if (served) return served;
	}

	// ── NVIDIA NIM FLUX (free) ────────────────────────────────────────────────
	// `skipNim`: the caller just watched a sibling NVCF lane time out this same
	// request, so a second NIM window would only stack timeouts.
	if (readEnv('NVIDIA_API_KEY') && !skipNim && canTryAhead()) {
		// `escalate`: until a probe proves the rung healthy, each failed probe
		// doubles its cooldown, so a dead NVIDIA function (FLUX.1 for weeks in
		// 2026-11) stops costing a real request every minute.
		const served = await attemptRung(
			'nim',
			IMAGE_RUNG_KEYS.nim,
			() => nimFluxImage(prompt, aspectRatio, { timeoutMs: laneMs(NIM_TIMEOUT_MS, true, reserve) }),
			{ record: { escalate: true, refusedPrompt: prompt } },
		);
		if (served) return served;
	}

	// ── Vertex AI Imagen path (legacy position, only when not already led) ──
	if (hasVertex && !vertexFirst) {
		const served = await tryVertex();
		if (served) return served;
	}

	// ── Hugging Face routed providers (fal-ai, then WaveSpeed) ───────────────
	// Two independent providers, two breakers: an out-of-credit fal-ai parks
	// only itself.
	if (hasHf) {
		for (const provider of HF_IMAGE_PROVIDERS) {
			if (!canTryAhead()) break;
			const served = await attemptRung(`hf:${provider.id}`, IMAGE_RUNG_KEYS[`hf:${provider.id}`], () =>
				hfRoutedImage(provider, prompt, aspectRatio, hasSeed ? seed : undefined, {
					timeoutMs: laneMs(HF_IMAGE_TIMEOUT_MS, true, reserve),
				}),
			);
			if (served) return served;
		}
	}

	// ── Livepeer federation lane (Phase 4, behind LIVEPEER_FEDERATION_ENABLED) ──
	// One class of GPU job routed to the decentralized compute network. Sits
	// after the first-party free lanes (they cost nothing) and before the paid
	// Replicate backstop (it costs real money per image). Off by default; the
	// measured case for flipping it is in docs/ops/livepeer-federation.md. It has
	// no breaker of its own; a failure always falls through to the keyless rung.
	if (hasLivepeer && canTryAhead()) {
		const served = await attemptRung('livepeer', null, () =>
			livepeerTextToImage(prompt, { aspectRatio, seed, timeoutMs: laneMs(REPLICATE_POLL_TIMEOUT_MS, true, reserve) }),
		);
		if (served) return served;
	}

	// ── Pollinations, keyless ─────────────────────────────────────────────────
	// Parked only on a wait it stated itself (its free tier: one image per 45 s
	// per IP). Every request in the window may try it, since it is the last free
	// rung; a 402 here is that throttle, not a billing state.
	const keyless = states.get(IMAGE_RUNG_KEYS.pollinations);
	if (keylessOpen) {
		const wait = skipped('pollinations', keyless);
		if (!token) {
			throw Object.assign(new Error('Image generation is briefly busy upstream, please retry in a few seconds.'), {
				code: 'rate_limited',
				queued: true,
				retryAfter: wait || 15,
			});
		}
	} else if (canTry()) {
		const served = await attemptRung(
			'pollinations',
			IMAGE_RUNG_KEYS.pollinations,
			() =>
				pollinationsImage(prompt, aspectRatio, hasSeed ? seed : undefined, {
					timeoutMs: laneMs(POLLINATIONS_TIMEOUT_MS, !!token),
				}),
			{ probe: { singleProbe: false }, record: { paymentIsThrottle: true, statedWaitOnly: true } },
		);
		if (served) return served;
		if (!token) {
			const last = attempts[attempts.length - 1];
			throw last.error;
		}
	} else if (!token) {
		throw budgetExhausted(budget);
	}

	// ── Replicate fallback ───────────────────────────────────────────────────
	if (!token) {
		throw Object.assign(
			new Error(
				'text-to-image is not configured: set NVIDIA_API_KEY (NIM), GOOGLE_CLOUD_PROJECT with GCP_SERVICE_ACCOUNT_JSON (Vertex AI), or REPLICATE_API_TOKEN (Replicate)',
			),
			{ code: 'unconfigured' },
		);
	}

	if (!canTry()) throw budgetExhausted(budget);
	at.rung = 'replicate';

	const modelRef = readEnv('REPLICATE_TXT2IMG_MODEL') || DEFAULT_TXT2IMG_MODEL;
	const isVersionHash = /^[a-f0-9]{40,64}$/i.test(modelRef);
	const slug = modelRef.match(/^([a-z0-9-]+)\/([a-z0-9._-]+)(?::([a-f0-9]+))?$/i);

	const input = {
		prompt,
		aspect_ratio: aspectRatio,
		num_outputs: 1,
		output_format: 'png',
		// A clean, evenly-lit, single-subject image on a plain background
		// reconstructs into a far better mesh than a busy scene — steer flux
		// toward that without overriding a caller's own composition cues.
		go_fast: true,
		// Deterministic seed when the caller supplied one (flux accepts `seed`:
		// integer, no max documented, seeds a torch.Generator, so uint32 is safe).
		...(hasSeed ? { seed } : {}),
	};

	let endpoint;
	let body;
	if (isVersionHash) {
		endpoint = `${REPLICATE_BASE}/predictions`;
		body = JSON.stringify({ version: modelRef, input });
	} else if (slug) {
		const [, owner, name, pinned] = slug;
		endpoint = `${REPLICATE_BASE}/models/${owner}/${name}/predictions`;
		body = JSON.stringify(pinned ? { version: pinned, input } : { input });
	} else {
		throw new Error(`invalid REPLICATE_TXT2IMG_MODEL reference: ${modelRef}`);
	}

	// Pace creation to the platform account's rate before firing. On a reduced-rate
	// (low-credit) Replicate account this caps at 6/min, burst 1 — and this paid
	// backstop has no further free lane to shed to, so we QUEUE for the next slot
	// rather than stampede the limit into account-wide throttle 429s. Reserve the
	// slot; if it opens within the bounded wait, hold this worker until then; if the
	// queue is deeper than the budget, surface a retryable rate-limit the forge
	// boundary maps to a "queued — retry shortly" 429 (with an accurate Retry-After).
	const slot = await reserveProviderRateSlot('replicate', {
		ratePerMin: SCALE_LIMITS.replicateRatePerMin,
		burst: SCALE_LIMITS.replicateRateBurst,
		maxWaitMs: SCALE_LIMITS.replicateQueueMaxMs,
	});
	if (!slot.ok) {
		throw Object.assign(
			new Error('Image generation is queued behind other requests — please retry in a few seconds.'),
			{ code: 'rate_limited', queued: true, retryAfter: Math.max(1, Math.ceil(slot.waitMs / 1000)) },
		);
	}
	if (slot.waitMs > 0) await sleep(slot.waitMs);

	let res;
	try {
		res = await fetch(endpoint, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${token}`,
				'content-type': 'application/json',
				prefer: 'wait',
			},
			body,
			// The create call previously had NO timeout, so a `prefer: wait` that
			// never returned held the ladder open indefinitely.
			signal: AbortSignal.timeout(Math.max(1_000, laneMs(REPLICATE_POLL_TIMEOUT_MS, false))),
		});
	} catch (err) {
		throw Object.assign(new Error(`text-to-image provider unreachable: ${err?.message}`), {
			code: 'provider_unreachable',
		});
	}

	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		const detail = data?.detail || data?.title || '';
		// Replicate throttles prediction creation (notably when account credit is
		// low). Surface it as a retryable rate limit, not a generic failure, so the
		// caller can return 429 + retry hint instead of a hard 5xx. The throttle
		// `detail` names the account's credit balance ("…less than $5.0 in credit…")
		// — parse its reset hint for backoff and log it, but never relay that
		// internal state to the buyer.
		// Our own daily spending limit, answered by spend-guard.js without a call. Its
		// wait runs to the end of the day; the free rungs above are back far sooner,
		// and a wait of hours here would hold everyone in the waiting line.
		if (isSpendRefusal(res)) {
			throw Object.assign(new Error('Image generation is briefly busy upstream, please retry in a few seconds.'), {
				code: 'rate_limited',
				provider: 'replicate',
				bucket: res.headers.get(SPEND_REFUSED_HEADER),
				providerDetail: detail,
				retryAfter: SPEND_REFUSED_RETRY_S,
			});
		}
		if (res.status === 429) {
			if (detail) console.warn(`[text-to-image] replicate throttled: ${detail}`);
			throw Object.assign(
				new Error('Image generation is briefly busy upstream, please retry in a few seconds.'),
				{
					code: 'rate_limited',
					providerDetail: detail,
					retryAfter: parseRetryAfter(res.headers, detail),
				},
			);
		}
		// Hard out-of-credit / billing failure. Replicate returns this as a 402,
		// but the same "purchase credit at replicate.com/billing" copy can ride in
		// on other 4xx codes too — match on status OR content so a status change
		// upstream can never spill the vendor's billing page onto the buyer. Keep
		// the raw detail for logs (providerDetail); surface a neutral, buyer-safe
		// message the caller maps to "temporarily unavailable" (never "go buy
		// credit"). The free NIM lane is the primary path — this backstop being
		// dry must read as a transient platform issue, not a user-facing dead end.
		if (res.status === 402 || /credit|billing|purchase|payment required/i.test(detail)) {
			if (detail) console.warn(`[text-to-image] replicate billing/credit failure: ${detail}`);
			const billing = Object.assign(new Error('image provider billing error'), {
				code: 'billing',
				providerStatus: 402,
				providerDetail: detail,
			});
			await notePaidLaneFailure(billing).catch(() => {});
			throw billing;
		}
		throw Object.assign(new Error(detail || `text-to-image returned ${res.status}`), {
			providerStatus: res.status,
		});
	}

	// With `Prefer: wait` the prediction usually completes inline. When Replicate
	// returns before completion (slow model, cold start, wait window elapsed) it
	// hands back a non-terminal status and no output — poll the prediction to a
	// terminal state so the free text→3D lane never dead-ends on a transient
	// "starting", instead of surfacing the partial state as a hard failure.
	let url = extractImageUrl(data.output);
	if (!url) {
		const getUrl = data?.urls?.get;
		const nonTerminal = data.status && !REPLICATE_TERMINAL_STATUSES.has(data.status);
		if (getUrl && nonTerminal) {
			const finished = await pollReplicatePrediction(getUrl, token, { timeoutMs: laneMs(REPLICATE_POLL_TIMEOUT_MS, false) });
			url = extractImageUrl(finished?.output);
			if (url) {
				return logImageProvider({ imageUrl: url, predictionId: finished?.id || data.id, model: modelRef });
			}
			throw new Error(
				`text-to-image did not complete (status: ${finished?.status || data.status})`,
			);
		}
		if (data.status && data.status !== 'succeeded') {
			throw new Error(`text-to-image did not complete (status: ${data.status})`);
		}
		throw new Error('text-to-image finished but produced no image');
	}
	return logImageProvider({ imageUrl: url, predictionId: data.id, model: modelRef });
}

// Turnaround-view instructions for multi-view 3D conditioning. Each rotates the
// SAME subject; the identity-preservation phrasing ("this exact same subject,
// identical materials/wear/lighting") is what keeps the Gemini edit from
// redesigning the object between views (verified live 2026-07-16: front/side/
// back of one worn leather chair kept its chassis, scuffs and lighting).
const TURNAROUND_VIEW_INSTRUCTIONS = [
	'Show this exact same subject in direct left side profile view (rotated 90 degrees). Keep the identical subject with identical materials, colors, wear marks and details, and identical lighting, on a plain neutral background. Same camera distance and framing.',
	'Show this exact same subject from directly behind (rotated 180 degrees). Keep the identical subject with identical materials, colors, wear marks and details, and identical lighting, on a plain neutral background. Same camera distance and framing.',
];

// Synthesize additional turnaround views (side, then back) of the subject in
// `primaryImageUrl` for multi-view 3D reconstruction. The self-host TRELLIS
// worker fuses up to 6 views of one asset; geometry the primary view can't
// see (backs, sides) stops being hallucinated when real views cover it.
//
// Two painters, both image+instruction edits: the Vertex Gemini edit lane and
// Grok Imagine editing (api/_lib/xai-image.js). Vertex leads when it is
// configured, as before; Grok paints when Vertex is not (the state since the
// Google Cloud project closed, when this step silently returned nothing) and
// leads when FORGE_REF_IMAGE_PROVIDER=xai. Grok paints only for a caller with an
// xAI key (xaiKeyFor in api/_lib/xai-access.js): their own saved key, or the
// platform key for internal accounts. Strictly best-effort: any per-view
// failure (lane unconfigured, safety block, throttle) just yields fewer views;
// the primary view alone is always a complete input, and forge-views.js vets
// every painted view before it joins the fusion.
async function vertexTurnaroundPainter() {
	try {
		const vertex = await import('./vertex-imagen.js');
		if (!vertex.isConfigured()) return null;
		return (url, instruction) => vertex.editImage(url, instruction).then(persistDataUriImage);
	} catch {
		return null;
	}
}

// Grok can answer WebP; the persist step and every reconstructor expect JPEG
// or PNG, so anything else is transcoded to PNG first.
async function grokTurnaroundView(url, instruction, key, userId) {
	const out = await editXaiImage(instruction, [url], { ...key, track: { tool: 'forge_turnaround_view', userId } });
	let bytes = out.bytes;
	if (!looksLikeImageBytes(bytes)) {
		const { default: sharp } = await import('sharp');
		bytes = await sharp(bytes).png().toBuffer();
	}
	return { imageUrl: await persistImageBytes(bytes, { generated: true }), model: out.model };
}

async function grokTurnaroundPainter(userId) {
	const grant = await xaiKeyFor(userId, { platformConfigured: xaiImageConfigured() });
	if (!grant) return null;
	const key = xaiCallKey(grant);
	return (url, instruction) => grokTurnaroundView(url, instruction, key, userId);
}

async function turnaroundPainter(userId) {
	if (String(process.env.FORGE_REF_IMAGE_PROVIDER || '').trim().toLowerCase() === 'xai') {
		const grok = await grokTurnaroundPainter(userId);
		if (grok) return grok;
	}
	return (await vertexTurnaroundPainter()) || grokTurnaroundPainter(userId);
}

// userId is the account the job belongs to; without one only Vertex paints.
export async function synthesizeTurnaroundViews(primaryImageUrl, { count = 2, userId = null } = {}) {
	const wanted = TURNAROUND_VIEW_INSTRUCTIONS.slice(0, Math.max(0, count));
	if (!wanted.length) return [];
	const paint = await turnaroundPainter(userId);
	if (!paint) return [];
	const results = await Promise.allSettled(wanted.map((instruction) => paint(primaryImageUrl, instruction)));
	const views = [];
	for (const r of results) {
		if (r.status === 'fulfilled' && r.value?.imageUrl) {
			views.push(r.value.imageUrl);
		} else if (r.status === 'rejected') {
			console.warn(`[text-to-image] turnaround view failed, continuing: ${r.reason?.message}`);
		}
	}
	return views;
}
