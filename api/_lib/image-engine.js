// The self-hosted reference-image engine: our own NVIDIA L4 running an
// open-weights text-to-image model (workers/model-image), reached at
// MODEL_IMAGE_URL with the shared worker bearer (GCP_RECONSTRUCTION_KEY).
//
// Two callers, both in api/_mcp3d/text-to-image.js:
//   1. The LAST rung of the concept-image ladder. Taken only after the keyless
//      rung failed or stated a wait, and only while what is left of the ladder
//      budget can absorb the engine's start-up (imageEngineAdmission). The
//      service scales to zero, so a cold engine is skipped on a short budget
//      instead of holding the caller's socket through a model load.
//   2. A sampled shadow run (startImageEngineShadow) on a share of the prompts
//      another rung already served. Never on the caller's path, never served:
//      it records success, the engine's own generation time and the blank-frame
//      check as a probe row (lane image_selfhost_shadow), which /api/nvidia/stats
//      folds into the image_selfhost lane.
//
// With MODEL_IMAGE_URL unset, imageEngineUrl() is null and neither caller does
// anything: the ladder is exactly the one that ran before the engine existed.
//
// Env:
//   MODEL_IMAGE_URL              the worker's base URL (unset: engine absent)
//   GCP_RECONSTRUCTION_KEY       shared bearer every GPU worker checks
//   IMAGE_ENGINE_COLD_START_MS   budget a cold engine needs (default 150000)
//   IMAGE_ENGINE_SHADOW_RATE     share of served prompts shadowed, 0..1 (default 0.05)

import { cacheGet, cacheSet } from './cache.js';
import { statedRetryAfterSeconds } from './image-rung-breaker.js';
import { isWorkerWarm } from './worker-warmth.js';

export const IMAGE_ENGINE_RUNG = 'selfhost';
export const IMAGE_ENGINE_SHADOW_LANE = 'image_selfhost_shadow';

// Marks a recent success. Cloud Run keeps an idle instance for up to ~15
// minutes after its last request; ten is the conservative edge, so "warm" is a
// promise the instance is very likely still up, never a guess past the reap.
const WARM_KEY = 'image-engine:warm';
const WARM_TTL_SECONDS = 600;
// A warm L4 answers a 1024 px image in a few seconds; this is the slice of the
// ladder budget a warm request needs to be worth starting, upload included.
export const WARM_NEED_MS = 15_000;
// A cold start loads ~10 GB of weights onto the GPU before the first image.
// Replaced by the measured number once the L4 bench has run (see
// docs/nvidia/evals/image-engine-2026-12-08.md); env-overridable without a deploy.
export const DEFAULT_COLD_START_MS = 150_000;
// The longest one engine call may run, cold start included.
const ENGINE_CEILING_MS = 180_000;
const DEFAULT_SHADOW_RATE = 0.05;

function env(name) {
	const v = typeof process !== 'undefined' ? process.env?.[name] : undefined;
	return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** The engine's base URL, or null when the engine is not configured. */
export function imageEngineUrl() {
	const raw = env('MODEL_IMAGE_URL');
	if (!raw || !/^https?:\/\//i.test(raw)) return null;
	return raw.replace(/\/+$/, '');
}

export function imageEngineColdStartMs() {
	const n = Number(env('IMAGE_ENGINE_COLD_START_MS'));
	return Number.isFinite(n) && n > 0 ? n : DEFAULT_COLD_START_MS;
}

export function imageEngineShadowRate() {
	const raw = env('IMAGE_ENGINE_SHADOW_RATE');
	if (raw == null) return DEFAULT_SHADOW_RATE;
	const n = Number(raw);
	return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : DEFAULT_SHADOW_RATE;
}

// Warm when this platform saw the engine serve inside the last ten minutes, or
// when Cloud Monitoring counts a running instance (worker-warmth.js reads the
// instance count without touching the container, so asking never wakes it).
export async function imageEngineIsWarm() {
	try {
		if (await cacheGet(WARM_KEY)) return true;
	} catch {
		// Cache down: ask Monitoring.
	}
	const url = imageEngineUrl();
	if (!url) return false;
	try {
		return (await isWorkerWarm(url)) === true;
	} catch {
		return false;
	}
}

export async function markImageEngineWarm() {
	try {
		await cacheSet(WARM_KEY, { at: Date.now() }, WARM_TTL_SECONDS);
	} catch {
		// Cache down: the next request treats the engine as cold, which only
		// means it is skipped on a short budget.
	}
}

/**
 * Whether the ladder may call the engine with `remainingMs` of its budget left.
 * @returns {Promise<{ admit: boolean, warm: boolean, needMs: number }>}
 */
export async function imageEngineAdmission(remainingMs) {
	const warm = await imageEngineIsWarm();
	const needMs = warm ? WARM_NEED_MS : imageEngineColdStartMs();
	return { admit: remainingMs >= needMs, warm, needMs };
}

/**
 * One image from the engine. Errors carry the fields the rung breaker reads
 * (providerStatus, retryAfter, timedOut, code), so a 503 "loading" with a
 * Retry-After parks the rung for exactly that wait.
 * @returns {Promise<{ imageUrl: string, model: string, seed: number|null, width: number|null,
 *   height: number|null, genMs: number|null, cold: boolean, loadMs: number|null,
 *   vramPeakMb: number|null, roundTripMs: number }>}
 */
export async function imageEngineGenerate(prompt, { aspectRatio = '1:1', seed, timeoutMs, shadow = false } = {}) {
	const base = imageEngineUrl();
	if (!base) throw Object.assign(new Error('image engine is not configured (MODEL_IMAGE_URL)'), { code: 'unconfigured' });
	const key = env('GCP_RECONSTRUCTION_KEY');
	const limitMs = Math.max(1_000, Math.min(ENGINE_CEILING_MS, Number(timeoutMs) || ENGINE_CEILING_MS));
	const started = Date.now();
	let res;
	try {
		res = await fetch(`${base}/generate`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', accept: 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
			body: JSON.stringify({
				prompt,
				aspect_ratio: aspectRatio,
				...(Number.isInteger(seed) && seed >= 0 ? { seed } : {}),
				...(shadow ? { shadow: true } : {}),
			}),
			signal: AbortSignal.timeout(limitMs),
		});
	} catch (err) {
		const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
		throw Object.assign(
			new Error(timedOut ? `image engine timed out after ${limitMs} ms` : `image engine unreachable: ${err?.message}`),
			timedOut ? { timedOut: true } : { code: 'provider_unreachable' },
		);
	}
	const data = await res.json().catch(() => ({}));
	if (!res.ok) {
		const wait = res.status === 429 || res.status === 503 ? statedRetryAfterSeconds(res.headers) : undefined;
		const detail = typeof data?.detail === 'string' ? `: ${data.detail.slice(0, 160)}` : '';
		throw Object.assign(new Error(`image engine returned ${res.status}${detail}`), {
			providerStatus: res.status,
			...(res.status === 429 || (res.status === 503 && wait) ? { code: 'rate_limited' } : {}),
			...(wait ? { retryAfter: wait } : {}),
		});
	}
	if (typeof data.image_url !== 'string' || !/^https:\/\//i.test(data.image_url)) {
		throw new Error('image engine answered without an image URL');
	}
	await markImageEngineWarm();
	const num = (v) => (Number.isFinite(v) ? v : null);
	return {
		imageUrl: data.image_url,
		model: `selfhost/${data.model || 'unknown'}`,
		seed: num(data.seed),
		width: num(data.width),
		height: num(data.height),
		genMs: num(data.gen_ms),
		cold: data.cold === true,
		loadMs: num(data.load_ms),
		vramPeakMb: num(data.vram_peak_mb),
		roundTripMs: Date.now() - started,
	};
}

/**
 * Whether the image at `url` is a flat frame (no subject). An image that cannot
 * be fetched or read is not judged blank here, matching isBlankFrame.
 */
export async function engineImageIsBlank(url, { timeoutMs = 15_000 } = {}) {
	let bytes;
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
		if (!res.ok) return false;
		bytes = Buffer.from(await res.arrayBuffer());
	} catch {
		return false;
	}
	const { isBlankFrame } = await import('../_mcp3d/text-to-image.js');
	return isBlankFrame(bytes);
}

// ── Shadow run ───────────────────────────────────────────────────────────────
// In flight shadow promises, so a test (or a graceful shutdown) can wait for
// them. Never awaited on the caller's path.
const inFlight = new Set();

/**
 * Maybe start a shadow run for a prompt another rung already served. Returns
 * immediately; the run records one probe row and never throws.
 * `servedBy` is the model that served the caller, kept in the row's detail.
 */
export function startImageEngineShadow(prompt, { aspectRatio = '1:1', seed, servedBy = null, random = Math.random } = {}) {
	if (!imageEngineUrl()) return false;
	const rate = imageEngineShadowRate();
	if (rate <= 0 || random() >= rate) return false;
	const run = runShadow(prompt, { aspectRatio, seed, servedBy }).finally(() => inFlight.delete(run));
	inFlight.add(run);
	return true;
}

/** Resolves when every shadow run started so far has recorded its row. */
export async function imageEngineShadowSettled() {
	while (inFlight.size) await Promise.allSettled([...inFlight]);
}

async function runShadow(prompt, { aspectRatio, seed, servedBy }) {
	let row;
	try {
		const out = await imageEngineGenerate(prompt, { aspectRatio, seed, shadow: true });
		const blank = await engineImageIsBlank(out.imageUrl);
		const engineModel = out.model.replace(/^selfhost\//, '');
		row = {
			status: blank ? 'degraded' : 'ok',
			http_status: 200,
			// The engine's own generation time: the API instance may be CPU
			// throttled once the caller's response has gone, so its wall clock
			// would measure our container, not the GPU.
			latency_ms: out.genMs ?? out.roundTripMs,
			model: engineModel,
			detail: [
				blank ? 'blank frame' : null,
				out.cold ? `cold start, load ${out.loadMs ?? '?'} ms` : 'warm',
				out.vramPeakMb ? `vram peak ${out.vramPeakMb} MB` : null,
				servedBy ? `caller served by ${servedBy}` : null,
			]
				.filter(Boolean)
				.join('; '),
		};
	} catch (err) {
		row = {
			status: 'down',
			http_status: typeof err?.providerStatus === 'number' ? err.providerStatus : null,
			latency_ms: null,
			model: null,
			detail: String(err?.message || 'shadow run failed').slice(0, 200),
		};
	}
	try {
		const { recordProbe } = await import('./nvidia-lanes.js');
		await recordProbe(IMAGE_ENGINE_SHADOW_LANE, row);
	} catch (err) {
		console.warn(`[image-engine] shadow row not recorded: ${err?.message}`);
	}
}
