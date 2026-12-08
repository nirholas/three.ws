// Our own Audio2Face-3D service: the lane taken when NVIDIA's hosted function fails.
//
// workers/model-a2f runs NVIDIA's open Audio2Face-3D SDK (MIT) with the James
// v2.3.1 regression model (NVIDIA Open Model License) on a Cloud Run L4, with
// a TensorRT engine cached in gs://three-ws-model-weights. This module is the
// API side of that worker: one POST per clip, answered in the exact track
// shape the hosted lane returns (api/_lib/a2f-nvidia.js animateNvidiaA2F), so
// the browser player cannot tell which lane animated the face.
//
// Order of the lanes, set by the callers (api/a2f.js, digital-human-stream.js):
//   1. the hosted NVIDIA function, unless its breaker says it is down
//   2. this worker, only after the hosted lane failed or was skipped
//   3. the amplitude track computed from the audio (a2f-fallback.js)
//
// The lane exists only when A2F_SELFHOST_URL and A2F_SELFHOST_KEY are both set.
// Unset, every caller behaves exactly as it did before this file existed.
//
// Worker contract (workers/model-a2f/main.py):
//   POST {A2F_SELFHOST_URL}/animate   Authorization: Bearer A2F_SELFHOST_KEY
//   { audio: <base64 s16le mono 16 kHz>, sampleRateHz: 16000,
//     emotion: { <A2F emotion>: 0..1 } | null }
//   -> { ok, fps, blendShapeNames, frames: [{ t, w }], durationSec, model,
//        gpu, tensorrt, engine: { key, source }, timings: { inferenceMs, totalMs },
//        instance: { requests, uptimeSec } }

import { env } from './env.js';
import { createA2fBreaker, isServiceFailure, validateA2fTrack } from './a2f-fallback.js';
import { A2F_EMOTIONS } from '../../src/voice/a2f-emotion-intent.js';

export const SELFHOST_MODEL = 'audio2face-3d-v2.3.1-james';
const SAMPLE_RATE_HZ = 16000;
const FPS = 30;
// NVIDIA's documented default emotion strength, the hosted lane's default too.
const EMOTION_STRENGTH_DEFAULT = 0.6;

// The channel list and order the hosted function answers (measured from a
// live /api/a2f track, docs/nvidia-gtc-2027/data/a2f-track-sample.json): the
// 52 ARKit shapes, then head rotation. Our track uses the same list so a turn
// that switches lanes mid-way keeps one track in the browser.
export const HOSTED_A2F_NAMES = Object.freeze([
	'EyeBlinkLeft', 'EyeLookDownLeft', 'EyeLookInLeft', 'EyeLookOutLeft', 'EyeLookUpLeft',
	'EyeSquintLeft', 'EyeWideLeft', 'EyeBlinkRight', 'EyeLookDownRight', 'EyeLookInRight',
	'EyeLookOutRight', 'EyeLookUpRight', 'EyeSquintRight', 'EyeWideRight', 'JawForward',
	'JawLeft', 'JawRight', 'JawOpen', 'MouthClose', 'MouthFunnel', 'MouthPucker', 'MouthLeft',
	'MouthRight', 'MouthSmileLeft', 'MouthSmileRight', 'MouthFrownLeft', 'MouthFrownRight',
	'MouthDimpleLeft', 'MouthDimpleRight', 'MouthStretchLeft', 'MouthStretchRight',
	'MouthRollLower', 'MouthRollUpper', 'MouthShrugLower', 'MouthShrugUpper', 'MouthPressLeft',
	'MouthPressRight', 'MouthLowerDownLeft', 'MouthLowerDownRight', 'MouthUpperUpLeft',
	'MouthUpperUpRight', 'BrowDownLeft', 'BrowDownRight', 'BrowInnerUp', 'BrowOuterUpLeft',
	'BrowOuterUpRight', 'CheekPuff', 'CheekSquintLeft', 'CheekSquintRight', 'NoseSneerLeft',
	'NoseSneerRight', 'TongueOut', 'HeadRoll', 'HeadPitch', 'HeadYaw',
]);
const canon = (n) => String(n).toLowerCase().replace(/[^a-z0-9]/g, '');
const HOSTED_INDEX = new Map(HOSTED_A2F_NAMES.map((n, i) => [canon(n), i]));

export function a2fSelfhostConfigured() {
	return Boolean(env.A2F_SELFHOST_URL && env.A2F_SELFHOST_KEY);
}

// Our worker's own health memory, separate from the hosted lane's: a cold or
// failing worker never marks NVIDIA down, and the reverse.
export const a2fSelfhostBreaker = createA2fBreaker();

/**
 * The emotion the worker should apply, as a channel map already scaled by the
 * requested strength (the SDK's regression model takes the explicit emotion
 * vector as-is; it has no separate strength or Audio2Emotion stage here).
 * @param {{ enabled?:boolean, strength?:number, input?:Record<string,number> }} [emotion]
 * @returns {Record<string,number>|null}
 */
export function selfhostEmotionVector(emotion) {
	if (!emotion || emotion.enabled === false || !emotion.input) return null;
	const s = Number.isFinite(Number(emotion.strength)) ? Number(emotion.strength) : EMOTION_STRENGTH_DEFAULT;
	const strength = Math.max(0, Math.min(1, s));
	const out = {};
	for (const name of A2F_EMOTIONS) {
		const v = Number(emotion.input[name]);
		if (Number.isFinite(v) && v > 0) out[name] = round4(Math.min(1, v) * strength);
	}
	return Object.keys(out).length ? out : null;
}

const round4 = (v) => Math.round(v * 1e4) / 1e4;

// The applied emotion is constant over the clip, so the track is two frames:
// clip start and clip end, in A2F_EMOTIONS order, with the same summary fields
// the hosted lane's EmotionTrackBuilder produces.
function emotionTrack(vector, input, durationSec) {
	if (!vector) return null;
	const names = A2F_EMOTIONS.slice();
	const v = names.map((n) => vector[n] || 0);
	const mean = {};
	const peak = {};
	let dominant = null;
	let best = 0.05;
	names.forEach((n, i) => {
		mean[n] = v[i];
		peak[n] = v[i];
		if (v[i] > best) {
			best = v[i];
			dominant = n;
		}
	});
	return {
		names,
		frames: [
			{ t: 0, v },
			{ t: round4(durationSec), v },
		],
		input: input || null,
		a2e: null,
		mean,
		peak,
		dominant,
	};
}

function fail(code, message, extra = {}) {
	return Object.assign(new Error(message), { code, ...extra });
}

function codeForStatus(status) {
	if (status === 401 || status === 403) return 'invalid_key';
	if (status === 429) return 'rate_limited';
	if (status === 503 || status === 502 || status === 504) return 'provider_unreachable';
	return 'provider_error';
}

/**
 * Reorder a worker track into the hosted channel list. Channels the hosted
 * list does not carry (the SDK's separate tongue solve) are dropped; hosted
 * channels the SDK does not produce (head rotation) hold 0. Weights are
 * clamped to 0..1 like the hosted function's enable_clamping_bs_weight.
 */
export function alignToHostedNames(names, frames) {
	const map = names.map((n) => (HOSTED_INDEX.has(canon(n)) ? HOSTED_INDEX.get(canon(n)) : -1));
	const width = HOSTED_A2F_NAMES.length;
	return frames.map((f) => {
		const w = new Array(width).fill(0);
		for (let c = 0; c < map.length; c++) {
			const dst = map[c];
			if (dst < 0) continue;
			const v = Number(f.w[c]);
			w[dst] = Number.isFinite(v) ? round4(Math.max(0, Math.min(1, v))) : 0;
		}
		return { t: round4(Number(f.t)), w };
	});
}

/**
 * Animate a 16 kHz mono clip on our worker.
 * @param {{ mono16k: Int16Array, durationSec: number, emotion?: object, timeoutMs: number, signal?: AbortSignal }} args
 * @param {{ fetchImpl?: typeof fetch }} [deps]
 * @returns {Promise<object>} hosted-shape animation plus { worker }
 */
export async function animateSelfhostA2F({ mono16k, durationSec, emotion, timeoutMs, signal }, deps = {}) {
	if (!a2fSelfhostConfigured()) throw fail('not_configured', 'A2F_SELFHOST_URL is not set');
	const doFetch = deps.fetchImpl || globalThis.fetch;
	const base = String(env.A2F_SELFHOST_URL).replace(/\/+$/, '');
	const vector = selfhostEmotionVector(emotion);
	const pcm = Buffer.from(mono16k.buffer, mono16k.byteOffset, mono16k.byteLength);
	const timeout = AbortSignal.timeout(Math.max(1000, timeoutMs));
	const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;

	let res;
	try {
		res = await doFetch(`${base}/animate`, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${env.A2F_SELFHOST_KEY}`,
				'content-type': 'application/json',
				accept: 'application/json',
			},
			body: JSON.stringify({ audio: pcm.toString('base64'), sampleRateHz: SAMPLE_RATE_HZ, emotion: vector }),
			signal: abort,
		});
	} catch (e) {
		if (signal?.aborted) throw fail('cancelled', 'client disconnected');
		if (timeout.aborted || e?.name === 'TimeoutError')
			throw fail('timeout', `self-hosted Audio2Face gave no answer within ${timeoutMs} ms`);
		throw fail('provider_unreachable', `self-hosted Audio2Face unreachable: ${e?.message || e}`);
	}
	let body = null;
	try {
		body = await res.json();
	} catch {
		body = null;
	}
	if (!res.ok) {
		const detail = body?.error_description || body?.error || `HTTP ${res.status}`;
		throw fail(codeForStatus(res.status), `self-hosted Audio2Face answered ${res.status}: ${detail}`, {
			status: res.status,
		});
	}
	if (!body || !Array.isArray(body.blendShapeNames) || !Array.isArray(body.frames)) {
		throw fail('malformed_track', 'self-hosted Audio2Face answered without a track');
	}
	const fps = Number(body.fps) || FPS;
	const frames = alignToHostedNames(body.blendShapeNames, body.frames);
	const animation = {
		fps,
		frameCount: frames.length,
		durationSec: round4(durationSec),
		blendShapeNames: HOSTED_A2F_NAMES.slice(),
		frames,
		sampleRateHz: SAMPLE_RATE_HZ,
		model: body.model || SELFHOST_MODEL,
		functionId: null,
		healedFrom: null,
		emotion: emotionTrack(vector, emotion?.input, durationSec),
		worker: {
			gpu: body.gpu || null,
			tensorrt: body.tensorrt || null,
			engine: body.engine?.source || null,
			inferenceMs: Number.isFinite(body.timings?.inferenceMs) ? body.timings.inferenceMs : null,
			// 1 means this request started the instance (a cold start).
			instanceRequests: Number.isFinite(body.instance?.requests) ? body.instance.requests : null,
		},
	};
	const check = validateA2fTrack(animation, durationSec);
	if (!check.ok) throw fail('malformed_track', `self-hosted Audio2Face answered an unusable track: ${check.reason}`);
	return animation;
}

/**
 * Take our lane for one clip, through its breaker. Returns null when the lane
 * is not configured (the caller's path is then exactly what it was before),
 * else { ok:true, animation, ms } or { ok:false, code, message, ms }.
 */
export async function rescueWithSelfhost({ mono16k, durationSec, emotion, timeoutMs, signal }, deps = {}) {
	if (!a2fSelfhostConfigured()) return null;
	if (!a2fSelfhostBreaker.allow()) {
		return { ok: false, code: 'breaker_open', message: 'self-hosted Audio2Face is paused after repeated failures', ms: 0 };
	}
	const start = Date.now();
	try {
		const animation = await animateSelfhostA2F({ mono16k, durationSec, emotion, timeoutMs, signal }, deps);
		a2fSelfhostBreaker.success();
		return { ok: true, animation, ms: Date.now() - start };
	} catch (e) {
		const code = e?.code || 'provider_error';
		if (isServiceFailure(code)) a2fSelfhostBreaker.failure(code);
		return { ok: false, code, message: e?.message || String(e), ms: Date.now() - start };
	}
}

// A cold GPU instance (min instances 0) loads the model and the TensorRT
// engine before its first answer, so our lane gets whatever is left of the
// request's 60 s window rather than the hosted lane's per-clip budget.
export const SELFHOST_WINDOW_MS = 55_000;
export function selfhostBudgetMs(startedAt, now = Date.now()) {
	return Math.max(3000, SELFHOST_WINDOW_MS - (now - startedAt));
}
