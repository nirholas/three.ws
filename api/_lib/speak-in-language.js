// Speak one line in another language: translate it on the NVIDIA translation
// lane, check the translation by back-translation (./translation-check.js), and
// synthesize it on the Magpie speech lane (./tts-nvidia.js) with a voice of the
// target language (./speak-languages.js). Served by POST
// /api/tts/speak-in-language; docs/multilingual-avatar.md.
//
// Answers are cached by line, source, target, voice and kept tokens, so a line
// repeated in a language it was already spoken in costs no model call: first a
// per-instance memory cache, then (when object storage is configured) a durable
// JSON object under speak-lines/v1/ that every instance and every deploy reads.
// Concurrent requests for the same line share one in-flight answer.
//
// The speech lane is called exactly as api/tts/speak.js calls it (same function
// id, same request); only the voice id is chosen here. There is deliberately no
// OpenAI backstop: an OpenAI voice would not be the language's own voice, and a
// visitor is better served by the translated text and a plain message.

import { createHash } from 'node:crypto';
import { env } from './env.js';
import { SPEAK_LANGUAGES, resolveSpeakLanguage, unsupportedLanguageError, magpieVoiceFor } from './speak-languages.js';
import { translateChecked, MAX_LINE_CHARS } from './translation-check.js';
import { synthesizeNvidiaTts } from './tts-nvidia.js';
import { objectStorageConfigured, putObject, getObjectBuffer } from './r2.js';

const CACHE_VERSION = 1;
const STORE_PREFIX = `speak-lines/v${CACHE_VERSION}/`;
// About 4 s of 44.1 kHz WAV is 350 KB as base64; 48 lines keeps the memory
// cache near 20 MB per instance.
const MEMORY_ENTRIES = 48;

const memory = new Map();
const inflight = new Map();

/** Forget the per-instance memory cache (tests, and a manual flush). */
export function clearSpeakMemoryCache() {
	memory.clear();
	inflight.clear();
}

/** The form of a line the cache keys on: NFC, trimmed, whitespace collapsed. */
export function normalizeLine(text) {
	return String(text ?? '')
		.normalize('NFC')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * The cache key for one spoken answer: sha256 over a JSON array, so no field can
 * bleed into the next. Case is kept (a name's capitals reach the voice).
 */
export function speakCacheKey({ text, from, to, voiceName, keep = [] }) {
	const parts = [
		'speak-line',
		CACHE_VERSION,
		normalizeLine(text),
		from.code,
		to.code,
		String(voiceName),
		[...new Set(keep.map((k) => normalizeLine(k)).filter(Boolean))].sort(),
	];
	return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function remember(key, entry) {
	memory.delete(key);
	memory.set(key, entry);
	while (memory.size > MEMORY_ENTRIES) memory.delete(memory.keys().next().value);
}

function wavDurationSec(buf, sampleRateHz) {
	// Magpie answers a canonical 44-byte-header, 16-bit mono WAV.
	const bytes = Math.max(0, buf.length - 44);
	return Number((bytes / (sampleRateHz * 2)).toFixed(3));
}

/** The durable store over object storage, or null when none is configured. */
export function objectStore() {
	if (!objectStorageConfigured()) return null;
	return {
		async get(key) {
			try {
				const buf = await getObjectBuffer(`${STORE_PREFIX}${key}.json`);
				return buf ? JSON.parse(buf.toString('utf8')) : null;
			} catch {
				// A missing object and an unreachable store both mean "not cached":
				// the line is made fresh, which is always correct.
				return null;
			}
		},
		async put(key, entry) {
			await putObject({
				key: `${STORE_PREFIX}${key}.json`,
				body: Buffer.from(JSON.stringify(entry)),
				contentType: 'application/json',
			});
		},
	};
}

function defaultDeps() {
	return {
		translate: ({ text, from, to, keep }) => {
			const key = env.NVIDIA_API_KEY;
			if (!key) {
				const err = new Error('The translation lane is not configured on this server.');
				err.code = 'translation_unavailable';
				throw err;
			}
			return translateChecked({ text, from, to, keep, key });
		},
		synthesize: synthesizeNvidiaTts,
		store: objectStore(),
	};
}

function invalidText(message) {
	const err = new Error(message);
	err.code = 'invalid_text';
	return err;
}

/**
 * Speak `text` (written in `from`) in `to`.
 *
 *   { text, from = 'en', to, voice?, keep?: string[], deps? }
 *   -> { source, target: { code, tag, native, text }, voice, check, model,
 *        audio: { base64, contentType, format, sampleRateHz, durationSec },
 *        cached, timings: { translateMs, speechMs, totalMs } }
 *
 * Throws with .code: invalid_text, unsupported_language (.field, .supported),
 * translation_unavailable, translation_check_failed (.check),
 * translation_invalid, rate_limited, speech_unavailable (.translated: the
 * checked line, so the caller can still show it).
 */
export async function speakInLanguage({ text, from = 'en', to, voice, keep = [], deps }) {
	const line = normalizeLine(text);
	if (!line) throw invalidText('There is no line to speak.');
	if (line.length > MAX_LINE_CHARS) throw invalidText(`A line can be at most ${MAX_LINE_CHARS} characters.`);
	const source = resolveSpeakLanguage(from);
	if (!source) throw unsupportedLanguageError(from, 'from');
	const target = resolveSpeakLanguage(to);
	if (!target) throw unsupportedLanguageError(to, 'to');
	const keepList = (Array.isArray(keep) ? keep : []).map((k) => String(k ?? '').slice(0, 80)).filter((k) => k.trim()).slice(0, 12);
	const voiceName = magpieVoiceFor(target.code, voice);
	const { translate, synthesize, store } = deps || defaultDeps();

	const key = speakCacheKey({ text: line, from: source, to: target, voiceName, keep: keepList });
	const hit = memory.get(key);
	if (hit) {
		remember(key, hit);
		return { ...hit, cached: true, timings: { translateMs: 0, speechMs: 0, totalMs: 0 } };
	}
	if (inflight.has(key)) return inflight.get(key);

	const work = (async () => {
		const started = Date.now();
		if (store) {
			const stored = await store.get(key);
			if (stored?.audio?.base64) {
				remember(key, stored);
				return { ...stored, cached: true, timings: { translateMs: 0, speechMs: 0, totalMs: Date.now() - started } };
			}
		}

		let translated = { text: line, model: null, check: null };
		const t0 = Date.now();
		if (source.code !== target.code) translated = await translate({ text: line, from: source, to: target, keep: keepList });
		const translateMs = Date.now() - t0;

		const t1 = Date.now();
		let speech;
		try {
			speech = await synthesize({ text: translated.text, voice: voiceName, language: target.tag, format: 'wav', timeoutMs: 30_000 });
		} catch (e) {
			const err = new Error(`The ${target.english} voice could not speak this line right now.`);
			err.code = 'speech_unavailable';
			err.cause = e;
			err.translated = { code: target.code, native: target.native, text: translated.text, check: translated.check };
			throw err;
		}
		const speechMs = Date.now() - t1;

		const entry = {
			source: { code: source.code, text: line },
			target: { code: target.code, tag: target.tag, native: target.native, text: translated.text },
			voice: speech.voiceName || voiceName,
			model: translated.model,
			check: translated.check,
			audio: {
				base64: speech.audio.toString('base64'),
				contentType: speech.contentType || 'audio/wav',
				format: speech.format || 'wav',
				sampleRateHz: speech.sampleRateHz || 44100,
				durationSec: wavDurationSec(speech.audio, speech.sampleRateHz || 44100),
			},
			createdAt: new Date().toISOString(),
		};
		remember(key, entry);
		if (store) {
			// A failed durable write costs only a future cache miss; the visitor's
			// answer is already made.
			await store.put(key, entry).catch((e) => console.warn('[speak-in-language] cache write failed:', e?.message));
		}
		return { ...entry, cached: false, timings: { translateMs, speechMs, totalMs: Date.now() - started } };
	})();

	inflight.set(key, work);
	try {
		return await work;
	} finally {
		inflight.delete(key);
	}
}

/** The capability answer for GET: every supported language with its voices. */
export function speakCapabilities() {
	return SPEAK_LANGUAGES.map((l) => ({ code: l.code, tag: l.tag, native: l.native, english: l.english, defaultVoice: l.persona }));
}
