// Grok text to speech on the platform's xAI key, with per-character timestamps
// so an avatar's mouth can follow the exact moment each character is spoken.
//
// synthesizeXaiSpeech takes text plus options (voice, language, speed, the
// timestamps flag, a timeout and usage tracking) and resolves to the audio
// bytes, their mime type, the character timings, the clip duration, the ledger
// model key, the cost and the latency.
//
// One request to POST XAI_TTS_URL (chat-models.js). Request and response shapes:
// https://docs.grok.com/developers/model-capabilities/audio/text-to-speech.md,
// read 2026-12-19. With `with_timestamps: true` the answer is a JSON envelope
// `{ audio: <base64>, content_type, duration, audio_timestamps: { graph_chars,
// graph_times } }`; without it the body is the raw audio.
//
// Model-written text can carry speech tags xAI does not know, which it would
// read aloud. stripInvalidSpeechTags removes those (and stray markup) first,
// keeping the words they wrap, the same rule as the SDK helper of that name.
//
// Every failure throws an XaiTtsError whose `kind` the caller switches on:
//   no_key        GROK_API_KEY / XAI_API_KEY unset (no request is made)
//   auth          401, 403, or the 400 xAI answers for a malformed key
//   bad_request   empty or over-long text, a 400, or a 404 (unknown voice_id)
//   rate_limited  429
//   upstream      5xx, a network failure, or a 2xx with no usable audio
//   timeout       no answer within timeoutMs
//
// A success queues one xai_usage row (lane 'voice', units = characters billed)
// through xai-usage.js. Only the platform key is ever used here, so every row
// is platform spend. The write never fails the call.

import { env } from './env.js';
import { XAI_TTS_URL, XAI_TTS_MODEL, XAI_TTS_MAX_CHARS, GROK_VOICE_DEFAULT_VOICE } from './chat-models.js';
import { priceTableCostMicro } from './xai-pricing.js';

export const XAI_TTS_DEFAULT_TIMEOUT_MS = 45_000;
export const XAI_TTS_SPEED_MIN = 0.7;
export const XAI_TTS_SPEED_MAX = 1.5;

// The speech tags xAI's voices perform, as the official SDK lists them
// (@grok/sdk 0.2.17, dist/generated/voice.js, generated from the docs page).
export const XAI_INLINE_SPEECH_TAGS = Object.freeze([
	'pause', 'long-pause', 'hum-tune', 'laugh', 'chuckle', 'giggle', 'cry', 'tsk',
	'tongue-click', 'lip-smack', 'breath', 'inhale', 'exhale', 'sigh',
]);
export const XAI_WRAPPING_SPEECH_TAGS = Object.freeze([
	'soft', 'whisper', 'loud', 'build-intensity', 'decrease-intensity', 'higher-pitch',
	'lower-pitch', 'slow', 'fast', 'sing-song', 'singing', 'emphasis',
]);

const INLINE = new Set(XAI_INLINE_SPEECH_TAGS);
const WRAPPING = new Set(XAI_WRAPPING_SPEECH_TAGS);
const TAG_NAME = /^[a-z]+(?:-[a-z]+)*$/;
const MARKUP = /^<\/?[A-Za-z][\w.:-]*(?:[\t\n\r ][^<>]*|\/)?>$/;
const BAD_KEY_TEXT = /incorrect api key|invalid api key|api key not valid/i;
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

export class XaiTtsError extends Error {
	constructor(kind, message, { status = null, code = null } = {}) {
		super(message);
		this.name = 'XaiTtsError';
		this.kind = kind;
		this.providerStatus = status;
		this.providerCode = code;
		if (kind === 'rate_limited') this.code = 'rate_limited';
	}
}

export function xaiTtsConfigured() {
	return Boolean(env.GROK_API_KEY);
}

// A bracketed word reads as a tag when it is a known tag, a hyphenated
// tag-shaped name, or a near miss of a known inline tag ("[laughs]",
// "[pausee]"). Anything else in brackets, such as "[sic]", is ordinary text.
function looksLikeInlineTag(name) {
	if (!TAG_NAME.test(name)) return false;
	if (INLINE.has(name) || WRAPPING.has(name) || name.includes('-')) return true;
	return XAI_INLINE_SPEECH_TAGS.some(
		(tag) => name.startsWith(tag) || (name.length >= 4 && name.slice(0, 2) === tag.slice(0, 2) && Math.abs(name.length - tag.length) <= 2),
	);
}

function scanTags(text) {
	const tags = [];
	for (const m of text.matchAll(/\[([^[\]]*)\]/g)) {
		if (looksLikeInlineTag(m[1])) tags.push({ kind: 'inline', name: m[1], start: m.index, end: m.index + m[0].length });
	}
	for (const m of text.matchAll(/<(\/?)([^<>]*)>/g)) {
		const span = { start: m.index, end: m.index + m[0].length };
		if (TAG_NAME.test(m[2])) tags.push({ kind: m[1] ? 'close' : 'open', name: m[2], ...span });
		else if (MARKUP.test(m[0])) tags.push({ kind: 'markup', name: m[0], ...span });
	}
	return tags.sort((a, b) => a.start - b.start);
}

function stripOnce(text) {
	const tags = scanTags(text);
	const drop = new Set();
	const open = [];
	for (const tag of tags) {
		if (tag.kind === 'inline') {
			if (!INLINE.has(tag.name)) drop.add(tag);
		} else if (tag.kind === 'markup') {
			drop.add(tag);
		} else if (tag.kind === 'open') {
			open.push(tag);
		} else {
			const i = open.findLastIndex((o) => o.name === tag.name);
			if (i === -1) {
				drop.add(tag);
				continue;
			}
			const [opener] = open.splice(i, 1);
			const innermost = i === open.length;
			if (!innermost || !WRAPPING.has(tag.name)) {
				drop.add(opener);
				drop.add(tag);
			}
		}
	}
	for (const o of open) drop.add(o);
	let out = '';
	let last = 0;
	for (const tag of tags) {
		if (!drop.has(tag) || tag.start < last) continue;
		out += text.slice(last, tag.start);
		last = tag.end;
	}
	return out + text.slice(last);
}

/**
 * Remove speech tags xAI would read aloud: unknown inline tags, unknown or
 * misnested wrapping tags, unclosed openers and HTML-like markup. Known,
 * well-formed tags stay, and so do the words a dropped wrapping tag held.
 * Repeats until stable, since removing a tag can join text into a new one. PURE.
 */
export function stripInvalidSpeechTags(text) {
	let current = String(text ?? '');
	for (;;) {
		const next = stripOnce(current);
		if (next === current) return next;
		current = next;
	}
}

// xAI error bodies are `{ code, error }`; OpenAI-style `{ error: { message } }` is read too.
function readErrorBody(text) {
	try {
		const j = JSON.parse(text);
		const message = typeof j?.error === 'string' ? j.error : j?.error?.message || j?.message || '';
		const code = typeof j?.code === 'string' ? j.code : j?.error?.code || null;
		return { message: String(message || text).slice(0, 300), code };
	} catch {
		return { message: String(text || '').slice(0, 300), code: null };
	}
}

/** Map a non-2xx answer to the typed error. PURE. */
export function classifyXaiTtsFailure(status, bodyText) {
	const { message, code } = readErrorBody(bodyText);
	const detail = `xai tts ${status}${code ? ` ${code}` : ''}: ${message}`;
	if (status === 401 || status === 403 || (status === 400 && BAD_KEY_TEXT.test(message))) {
		return new XaiTtsError('auth', detail, { status, code });
	}
	if (status === 429) return new XaiTtsError('rate_limited', detail, { status, code });
	if (status === 400 || status === 404 || status === 413 || status === 422) {
		return new XaiTtsError('bad_request', detail, { status, code });
	}
	return new XaiTtsError('upstream', detail, { status, code });
}

function decodeAudio(b64) {
	const s = typeof b64 === 'string' ? b64.replace(/\s+/g, '') : '';
	if (!s || !BASE64.test(s)) throw new XaiTtsError('upstream', 'xai tts response carried no base64 audio', { status: 200 });
	const bytes = Buffer.from(s, 'base64');
	if (!bytes.length) throw new XaiTtsError('upstream', 'xai tts audio decoded to zero bytes', { status: 200 });
	return bytes;
}

// The timings are used only when both arrays line up and every pair is a
// finite, ordered [start, end]. Anything else is treated as absent, so the
// caller falls back to an estimate instead of trusting a broken alignment.
function readTimestamps(ts) {
	const chars = ts?.graph_chars;
	const times = ts?.graph_times;
	if (!Array.isArray(chars) || !Array.isArray(times) || !chars.length || chars.length !== times.length) return null;
	const out = [];
	for (let i = 0; i < times.length; i++) {
		const pair = times[i];
		if (typeof chars[i] !== 'string' || !Array.isArray(pair)) return null;
		const start = Number(pair[0]);
		const end = Number(pair[1]);
		if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start) return null;
		out.push([start, end]);
	}
	return { chars: chars.slice(), times: out };
}

/**
 * Read the `with_timestamps` JSON envelope. PURE.
 * @returns {{ bytes: Buffer, mime: string, chars: string[]|null, times: number[][]|null, duration: number|null }}
 */
export function parseXaiTtsTimedResponse(data) {
	const bytes = decodeAudio(data?.audio);
	const timing = readTimestamps(data?.audio_timestamps);
	const duration = Number(data?.duration);
	return {
		bytes,
		mime: typeof data?.content_type === 'string' && data.content_type ? data.content_type : 'audio/mpeg',
		chars: timing?.chars ?? null,
		times: timing?.times ?? null,
		duration: Number.isFinite(duration) && duration > 0 ? duration : timing ? timing.times.at(-1)[1] : null,
	};
}

/** The request body POST /v1/tts takes. PURE. */
export function buildXaiTtsBody({ text, voiceId, language, speed, withTimestamps }) {
	const body = {
		text,
		voice_id: String(voiceId || GROK_VOICE_DEFAULT_VOICE).toLowerCase(),
		language: String(language || 'auto'),
	};
	const s = Number(speed);
	if (Number.isFinite(s) && s !== 1) body.speed = Math.min(XAI_TTS_SPEED_MAX, Math.max(XAI_TTS_SPEED_MIN, s));
	if (withTimestamps) body.with_timestamps = true;
	return body;
}

function recordLedger(units, latencyMs, track, voiceId) {
	import('./xai-usage.js')
		.then((m) =>
			m.recordXaiUsage?.({
				lane: 'voice',
				model: XAI_TTS_MODEL,
				units,
				accountId: track?.userId ?? null,
				meta: { surface: track?.surface ?? 'tts', voice: voiceId, latency_ms: latencyMs },
			}),
		)
		.catch(() => {});
}

/**
 * Synthesize speech with Grok text to speech.
 * `apiKey` is a caller's own xAI key (BYOK, from xaiKeyFor in xai-access.js):
 * it pays, so nothing lands in the platform's xai_usage ledger. Without it the
 * platform key is used and the call is metered.
 * @param {{ text: string, voiceId?: string, language?: string, speed?: number, withTimestamps?: boolean,
 *   timeoutMs?: number, track?: { userId?: string, surface?: string }, apiKey?: string }} opts
 * @returns {Promise<{ bytes: Buffer, mime: string, chars: string[]|null, times: number[][]|null,
 *   duration: number|null, model: string, costUsd: number, latencyMs: number }>}
 */
export async function synthesizeXaiSpeech({ text, voiceId, language, speed, withTimestamps = true, timeoutMs, track, apiKey: ownKey } = {}) {
	const apiKey = ownKey || env.GROK_API_KEY;
	if (!apiKey) throw new XaiTtsError('no_key', 'xai tts lane needs GROK_API_KEY (or XAI_API_KEY)');
	const clean = stripInvalidSpeechTags(text).trim();
	if (!clean) throw new XaiTtsError('bad_request', 'xai tts text is empty');
	if (clean.length > XAI_TTS_MAX_CHARS) {
		throw new XaiTtsError('bad_request', `xai tts text exceeds ${XAI_TTS_MAX_CHARS} characters`);
	}
	const body = buildXaiTtsBody({ text: clean, voiceId, language, speed, withTimestamps });
	const budget = Math.max(1_000, Number(timeoutMs) || XAI_TTS_DEFAULT_TIMEOUT_MS);
	const startedAt = Date.now();

	let res;
	try {
		res = await fetch(XAI_TTS_URL, {
			method: 'POST',
			headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(budget),
		});
	} catch (err) {
		const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
		throw timedOut
			? new XaiTtsError('timeout', `xai tts timed out after ${budget}ms`)
			: new XaiTtsError('upstream', `xai tts unreachable: ${err?.message || err}`);
	}
	if (!res.ok) {
		const detail = await res.text().catch(() => '');
		throw classifyXaiTtsFailure(res.status, detail);
	}

	let parsed;
	try {
		const type = res.headers.get('content-type')?.split(';')[0].trim() || '';
		if (type === 'application/json') {
			parsed = parseXaiTtsTimedResponse(await res.json());
		} else {
			const bytes = Buffer.from(await res.arrayBuffer());
			if (!bytes.length) throw new XaiTtsError('upstream', 'xai tts returned an empty body', { status: 200 });
			parsed = { bytes, mime: type || 'audio/mpeg', chars: null, times: null, duration: null };
		}
	} catch (err) {
		if (err instanceof XaiTtsError) throw err;
		const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
		throw timedOut
			? new XaiTtsError('timeout', `xai tts timed out after ${budget}ms`)
			: new XaiTtsError('upstream', `xai tts body unreadable: ${err?.message || err}`, { status: res.status });
	}

	const latencyMs = Date.now() - startedAt;
	const billed = clean.length;
	if (!ownKey) recordLedger(billed, latencyMs, track, body.voice_id);
	return {
		...parsed,
		model: XAI_TTS_MODEL,
		costUsd: (priceTableCostMicro(XAI_TTS_MODEL, { units: billed }) ?? 0) / 1_000_000,
		latencyMs,
	};
}
