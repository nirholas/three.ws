// One spoken line for the browser digital human, with every stage overlapped.
//
// Before: /api/a2f synthesized the whole sentence (Magpie, blocking RPC), then
// streamed the finished clip through Audio2Face-3D, then returned one JSON body
// once the last frame existed. The browser could not make a sound until all
// three had finished (~2.3 s for a short line, measured 2026-11-16).
//
// Now: Magpie's streaming synthesis feeds two consumers at once. Each PCM chunk
// is (a) sent to the browser straight away so playback starts on the first
// chunk, and (b) resampled to 16 kHz and written into a live Audio2Face-3D
// session, whose blendshape frames are forwarded as they arrive. A2F failing
// never silences the avatar: the audio keeps flowing and the stream says
// `degraded`, so the browser drives the mouth from the audio amplitude instead.
//
// Events passed to `emit(type, data)`:
//   meta     { voiceName, sampleRateHz, encoding: 'pcm_s16le', a2fSampleRateHz }
//   audio    { seq, pcm: <base64 s16le mono at meta.sampleRateHz> }
//   header   { blendShapeNames, fps }
//   frames   { frames: [{ t, w }] }
//   emotion  { names, frames: [{ t, v }] }  the emotion A2F applied (v in names
//            order), forwarded as it is reported; absent when emotion is off
//   degraded { stage: 'a2f', code, message }
//   audio_end { audioBytes, audioSeconds, ttsEndMs }  every audio chunk of the
//            line has been sent; frames may still follow. The browser starts
//            the next sentence's stream here instead of waiting for `done`.
//   done     { timings, functionId, healedFrom, audioBytes, frameCount, degraded,
//              emotion: { input, a2e, mean, peak, dominant, frameCount } | null }
// Throws (with .stage = 'tts') only when no audio could be produced at all.
//
// With `rescue` (our own Audio2Face-3D worker, api/_lib/a2f-selfhost.js) a
// hosted failure does not degrade at once: the line's 16 kHz audio is kept,
// and after synthesis the whole clip goes to our worker, whose track arrives
// as `header` { ..., source: 'selfhost' } and `frames`. `degraded` is emitted
// only if ours fails too (with `selfhost: <code>`). `done` then also carries
// lane ('hosted' | 'selfhost' | null), hostedFailed and timings.selfhostMs.

import { synthesizeNvidiaTtsStream, STREAM_SAMPLE_RATE_HZ } from './tts-nvidia.js';
import { openA2fSession, StreamingResampler, A2F_SAMPLE_RATE_HZ } from './a2f-nvidia.js';
import { EmotionTrackBuilder } from './a2f-emotion-wire.js';
import { A2F_EMOTIONS } from '../../src/voice/a2f-emotion-intent.js';

const A2F_FPS = 30;

// How long Audio2Face may keep a line open after its last audio chunk. Hosted
// A2F runs faster than real time, so a healthy session finishes well inside
// this; one that does not is hung, and waiting the full session timeout
// (40 s) used to stall the line and the sentence queued behind it.
const A2F_TAIL_MIN_MS = 4000;
const A2F_TAIL_MAX_MS = 20_000;

/** Post-audio wait for A2F's last frames: max(4 s, 1x the line), capped at 20 s. */
export function a2fTailBudgetMs(audioSeconds) {
	const sec = Number.isFinite(audioSeconds) && audioSeconds > 0 ? audioSeconds : 0;
	return Math.round(Math.min(A2F_TAIL_MAX_MS, Math.max(A2F_TAIL_MIN_MS, sec * 1000)));
}

const TAIL_TIMEOUT = Symbol('tail-timeout');
function withinTail(promise, ms) {
	let timer;
	const limit = new Promise((resolve) => {
		timer = setTimeout(() => resolve(TAIL_TIMEOUT), ms);
		timer.unref?.();
	});
	return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/**
 * @param {object} opts
 * @param {string} opts.text
 * @param {string} [opts.voice]
 * @param {string} [opts.language]
 * @param {boolean} [opts.animate=true]  false skips A2F (caller knows it is down)
 * @param {object} [opts.emotion]  { enabled, strength, input } for A2F (see
 *   resolveEmotionRequest in a2f-emotion-wire.js)
 * @param {(type: string, data: object) => void} opts.emit
 * @param {AbortSignal} [opts.signal]     client went away: stop both upstreams
 * @param {number} [opts.ttsTimeoutMs]
 * @param {number} [opts.a2fTimeoutMs]
 * @param {number} [opts.a2fTailMs]  max wait for A2F after the last audio chunk
 *   (default a2fTailBudgetMs(line seconds))
 * @param {(args: { mono16k: Int16Array, durationSec: number, emotion?: object, signal?: AbortSignal }) =>
 *   Promise<{ ok: boolean, animation?: object, code?: string, ms?: number } | null>} [opts.rescue]
 *   our own Audio2Face-3D lane, taken when the hosted session fails or is skipped
 * @param {object} [deps] { synthesize, openSession, now } for tests
 */
export async function streamSpeechAnimation(
	{
		text,
		voice,
		language,
		animate = true,
		emotion,
		emit,
		signal,
		ttsTimeoutMs = 20_000,
		a2fTimeoutMs = 30_000,
		a2fTailMs = null,
		rescue = null,
	},
	deps = {},
) {
	const synthesize = deps.synthesize || synthesizeNvidiaTtsStream;
	const openSession = deps.openSession || openA2fSession;
	const now = deps.now || Date.now;
	const t0 = now();
	const timings = {
		ttsFirstMs: null,
		ttsEndMs: null,
		a2fFirstMs: null,
		a2fEndMs: null,
		totalMs: null,
	};

	let session = null;
	let degraded = null;
	// The hosted lane's failure. Without a rescue it is the degrade itself; with
	// one, the browser hears about it only if our worker fails as well.
	let hostedDown = null;
	let frameCount = 0;
	const emotionOn = emotion?.enabled !== false;
	const emotionTrack = new EmotionTrackBuilder();
	let emotionError = null;
	let rescuedEmotion = null;
	const all16k = rescue ? [] : null; // the line's 16 kHz audio, for our worker
	const degrade = (code, message) => {
		if (hostedDown) return;
		hostedDown = {
			stage: 'a2f',
			code: code || 'provider_error',
			message: message || 'Audio2Face unavailable',
		};
		if (!rescue) {
			degraded = hostedDown;
			emit('degraded', degraded);
		}
		try {
			session?.cancel();
		} catch {}
		session = null;
	};

	// Open A2F first: its channel setup overlaps Magpie's time to first audio.
	const sessionReady = animate
		? openSession({
				timeoutMs: a2fTimeoutMs,
				emotion,
				onAnimationData: emotionOn
					? (data) => {
							if (emotionError) return;
							try {
								const fresh = emotionTrack.addAnimationData(data);
								if (fresh.length) emit('emotion', { names: A2F_EMOTIONS, frames: fresh });
							} catch (e) {
								// A bad emotion payload never costs the mouth.
								emotionError = e?.message || String(e);
							}
						}
					: undefined,
				onHeader: (blendShapeNames) => emit('header', { blendShapeNames, fps: A2F_FPS }),
				onFrames: (frames) => {
					if (timings.a2fFirstMs === null) timings.a2fFirstMs = now() - t0;
					frameCount += frames.length;
					emit('frames', { frames });
				},
			}).then(
				(s) => {
					session = s;
					return s;
				},
				(e) => {
					degrade(e?.code, e?.message);
					return null;
				},
			)
		: Promise.resolve(null);
	if (!animate) degrade('skipped', 'Animation skipped for this line');

	const resampler = new StreamingResampler(STREAM_SAMPLE_RATE_HZ, A2F_SAMPLE_RATE_HZ);
	const pending16k = []; // audio produced before the A2F session finished opening
	let seq = 0;
	let audioBytes = 0;
	let voiceName = null;
	let metaSent = false;

	const onAbort = () => {
		try {
			session?.cancel();
		} catch {}
	};
	signal?.addEventListener('abort', onAbort, { once: true });

	try {
		const tts = await synthesize({
			text,
			voice,
			language,
			sampleRateHz: STREAM_SAMPLE_RATE_HZ,
			timeoutMs: ttsTimeoutMs,
			onChunk: (raw) => {
				if (signal?.aborted)
					throw Object.assign(new Error('client disconnected'), { code: 'cancelled' });
				if (timings.ttsFirstMs === null) timings.ttsFirstMs = now() - t0;
				if (!metaSent) {
					metaSent = true;
					emit('meta', {
						sampleRateHz: STREAM_SAMPLE_RATE_HZ,
						encoding: 'pcm_s16le',
						a2fSampleRateHz: A2F_SAMPLE_RATE_HZ,
					});
				}
				audioBytes += raw.length;
				emit('audio', { seq: seq++, pcm: raw.toString('base64') });
				if (hostedDown && !all16k) return;
				const even = raw.length - (raw.length % 2);
				const samples = new Int16Array(
					raw.buffer.slice(raw.byteOffset, raw.byteOffset + even),
				);
				const down = resampler.push(samples);
				if (all16k) all16k.push(Int16Array.from(down));
				if (hostedDown) return;
				if (session) session.write(down);
				else pending16k.push(Int16Array.from(down));
			},
		});
		voiceName = tts.voiceName;
		timings.ttsEndMs = now() - t0;
	} catch (e) {
		onAbort();
		// The session may still be opening; cancel it when it lands.
		sessionReady.then((late) => late?.cancel());
		const err = e instanceof Error ? e : new Error(String(e));
		err.stage = 'tts';
		err.partial = audioBytes > 0;
		throw err;
	} finally {
		signal?.removeEventListener('abort', onAbort);
	}

	const audioSeconds = audioBytes / 2 / STREAM_SAMPLE_RATE_HZ;
	emit('audio_end', { audioBytes, audioSeconds, ttsEndMs: timings.ttsEndMs });

	let functionId = null;
	let healedFrom = null;
	const tailMs = a2fTailMs ?? a2fTailBudgetMs(audioSeconds);
	const tailTimedOut = () =>
		degrade(
			'timeout',
			`Audio2Face did not finish within ${(tailMs / 1000).toFixed(1)} s of the last audio`,
		);
	const tailStart = now();
	const s = animate && !hostedDown ? await withinTail(sessionReady, tailMs) : null;
	if (s === TAIL_TIMEOUT) {
		tailTimedOut();
		sessionReady.then((late) => late?.cancel());
	} else if (s && !hostedDown) {
		for (const chunk of pending16k) s.write(chunk);
		s.end();
		try {
			const left = Math.max(0, tailMs - (now() - tailStart));
			const result = await withinTail(s.done, left);
			if (result === TAIL_TIMEOUT) tailTimedOut();
			else {
				functionId = result.functionId;
				healedFrom = result.healedFrom;
			}
		} catch (e) {
			degrade(e?.code, e?.message);
		}
		timings.a2fEndMs = now() - t0;
	}

	// The hosted lane failed or was skipped: our worker animates the whole line.
	let lane = rescue && !hostedDown ? 'hosted' : null;
	if (rescue && hostedDown && !signal?.aborted) {
		const total = all16k.reduce((n, c) => n + c.length, 0);
		const mono16k = new Int16Array(total);
		let off = 0;
		for (const c of all16k) {
			mono16k.set(c, off);
			off += c.length;
		}
		let r = null;
		if (total) {
			try {
				r = await rescue({ mono16k, durationSec: total / A2F_SAMPLE_RATE_HZ, emotion, signal });
			} catch (e) {
				r = { ok: false, code: e?.code || 'provider_error', message: e?.message, ms: null };
			}
		}
		timings.selfhostMs = r?.ms ?? null;
		if (r?.ok) {
			const a = r.animation;
			emit('header', { blendShapeNames: a.blendShapeNames, fps: a.fps || A2F_FPS, source: 'selfhost' });
			if (timings.a2fFirstMs === null) timings.a2fFirstMs = now() - t0;
			frameCount += a.frames.length;
			emit('frames', { frames: a.frames });
			if (emotionOn && a.emotion) {
				emit('emotion', { names: a.emotion.names, frames: a.emotion.frames });
				const { frames: emotionFrames, ...rest } = a.emotion;
				rescuedEmotion = { ...rest, frameCount: emotionFrames.length };
			}
			timings.a2fEndMs = now() - t0;
			lane = 'selfhost';
		} else {
			degraded = { ...hostedDown, selfhost: r?.code || 'no_audio' };
			emit('degraded', degraded);
		}
	}
	timings.totalMs = now() - t0;

	const summary = {
		timings,
		voiceName,
		functionId,
		healedFrom,
		audioBytes,
		audioSeconds,
		frameCount,
		degraded: degraded ? degraded.code : null,
		emotion: emotionOn ? (rescuedEmotion ?? emotionTrack.summary()) : null,
		...(emotionError ? { emotionError } : {}),
		...(rescue ? { lane, hostedFailed: hostedDown ? hostedDown.code : null } : {}),
	};
	emit('done', summary);
	return summary;
}
