// Exact lip sync from Grok text to speech timestamps.
//
// POST /api/tts/grok returns the audio plus xAI's per-character timings: for
// every input character, the [start, end] seconds it is spoken. This module
// turns those into the same viseme timeline viseme-fallback.js samples (one
// key per mouth shape change, `{ t, c, open, wide, round }`), then plays the
// clip on an AudioContext and drives the mouth from the audio clock itself, so
// the mouth cannot drift from the sound: both read ctx.currentTime.
//
// When a response carries no timings (`timing: "estimated"`), the text is laid
// out with textToVisemes and stretched to the measured clip duration. That is
// an estimate and is reported as one; exact timings are never invented.

import { VISEME_SHAPES, visemeClassOf, textToVisemes, sampleVisemes } from './viseme-fallback.js';
import { outputLatencySec } from './stream-speech-player.js';

/** A silence between spoken characters longer than this closes the mouth. */
export const REST_GAP_S = 0.08;
/** Scheduling headroom so the first sample is never late. */
const LEAD_S = 0.05;
/** Share of a syllable character's span spent on its onset before the vowel opens. */
const SYLLABLE_ONSET_SHARE = 0.3;
/** The onset is held at least this long, so a short syllable still shows it. */
const SYLLABLE_ONSET_MIN_S = 0.025;
/** A syllable's final lip closure lands at this share of its span. */
const SYLLABLE_CODA_AT = 0.8;

const DIACRITICS = /[\u0300-\u036f]/g;
const LETTER = /[\p{L}\p{N}]/u;
// Speech tags are read as characters in graph_chars but are performed, not
// pronounced, so their spans count as silence for the mouth.
const SPEECH_TAG = /\[[a-z]+(?:-[a-z]+)*\]|<\/?[a-z]+(?:-[a-z]+)*>/g;

// Cyrillic letters, each to the class of the Latin sound it spells. The soft
// and hard signs are silent.
const CYRILLIC = new Map();
for (const [cls, letters] of Object.entries({
	a: 'ая', e: 'еэє', i: 'иыйії', o: 'оё', u: 'ую',
	closed: 'мбп', teeth: 'фв', consonant: 'гґджзклнрстхцчшщ',
})) for (const letter of letters) CYRILLIC.set(letter, cls);

// Japanese kana by gojūon row: every kana in a row shares its onset, and its
// column is the vowel. Katakana is hiragana shifted by 0x60.
const KANA_VOWELS = 'aiueo';
const KANA_ROWS = [
	['あいうえお', null], ['かきくけこ', 'consonant'], ['がぎぐげご', 'consonant'],
	['さしすせそ', 'consonant'], ['ざじずぜぞ', 'consonant'], ['たちつてと', 'consonant'],
	['だぢづでど', 'consonant'], ['なにぬねの', 'consonant'], ['はひふへほ', null],
	['ばびぶべぼ', 'closed'], ['ぱぴぷぺぽ', 'closed'], ['まみむめも', 'closed'],
	['らりるれろ', 'consonant'], ['ぁぃぅぇぉ', null],
];
const KANA = new Map();
for (const [row, onset] of KANA_ROWS) {
	[...row].forEach((kana, i) => KANA.set(kana, { onset, vowel: KANA_VOWELS[i], coda: null }));
}
for (const [kana, vowel] of [['や', 'a'], ['ゆ', 'u'], ['よ', 'o'], ['ゃ', 'a'], ['ゅ', 'u'], ['ょ', 'o'], ['わ', 'a'], ['ゎ', 'a'], ['を', 'o'], ['ゔ', 'u']]) {
	KANA.set(kana, { onset: kana === 'ゔ' ? 'teeth' : null, vowel, coda: null });
}
// ん is a nasal and っ a held stop: a brief mouth movement with no vowel.
KANA.set('ん', { onset: null, vowel: 'consonant', coda: null });
KANA.set('っ', { onset: null, vowel: 'consonant', coda: null });

// Hangul: the 21 medial vowels in Unicode order, and which initials and finals
// close the lips (ㅁ ㅂ ㅃ ㅍ as initials; ㄻ ㄿ ㅁ ㅂ ㅄ ㅍ as finals).
const HANGUL_VOWELS = ['a', 'e', 'a', 'e', 'a', 'e', 'a', 'e', 'o', 'a', 'e', 'e', 'o', 'u', 'o', 'e', 'i', 'u', 'i', 'i', 'i'];
const HANGUL_CLOSED_ONSETS = new Set([6, 7, 8, 17]);
// ㅇ is silent and ㅎ breathy: neither shows on the lips before the vowel.
const HANGUL_OPEN_ONSETS = new Set([11, 18]);
const HANGUL_CLOSED_CODAS = new Set([10, 14, 16, 17, 18, 26]);

// Devanagari: independent vowels and vowel signs (matras), lip-closing
// consonants, and the marks that add no vowel of their own.
const DEVANAGARI_VOWELS = new Map();
for (const [cls, chars] of Object.entries({
	a: 'अआाऍॅ', i: 'इईिीऋृ', u: 'उऊुू', e: 'एऐेैऎॆ', o: 'ओऔोौऒॊ',
})) for (const ch of chars) DEVANAGARI_VOWELS.set(ch, cls);
const DEVANAGARI_CLOSED = new Set([...'पफबभम']);
const DEVANAGARI_TEETH = new Set([...'व']);
const DEVANAGARI_VIRAMA = '\u094d';
const isDevanagariConsonant = (cp) => (cp >= 0x915 && cp <= 0x939) || (cp >= 0x958 && cp <= 0x95f);

/**
 * The parts of one syllable-sized graph character in a script whose characters
 * are syllables or carry their own vowel: Japanese kana, Hangul, CJK
 * ideographs, and Devanagari letters and vowel signs. `onset` is the mouth
 * shape the syllable starts on (or null), `vowel` the class it opens to, and
 * `coda` a lip closure it ends on (Hangul finals). Null for every other
 * script, including Latin, which xAI already times letter by letter. PURE.
 * @returns {{ onset: string|null, vowel: string|null, coda: string|null } | null}
 */
export function syllableOf(ch) {
	const graph = String(ch ?? '').normalize('NFC');
	const cps = [...graph];
	if (!cps.length) return null;
	const cp = cps[0].codePointAt(0);
	if (cp >= 0xac00 && cp <= 0xd7a3) {
		const index = cp - 0xac00;
		const initial = Math.floor(index / 588);
		const medial = Math.floor((index % 588) / 28);
		const final = index % 28;
		return {
			onset: HANGUL_CLOSED_ONSETS.has(initial) ? 'closed' : HANGUL_OPEN_ONSETS.has(initial) ? null : 'consonant',
			vowel: HANGUL_VOWELS[medial],
			coda: HANGUL_CLOSED_CODAS.has(final) ? 'closed' : null,
		};
	}
	const hira = cp >= 0x30a1 && cp <= 0x30f6 ? String.fromCodePoint(cp - 0x60) : cps[0];
	if (KANA.has(hira)) return { ...KANA.get(hira) };
	// An ideograph has no reading here, so it gets one generic syllable beat.
	if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0xf900 && cp <= 0xfaff)) {
		return { onset: 'consonant', vowel: 'e', coda: null };
	}
	if (cp >= 0x900 && cp <= 0x97f) {
		const consonant = cps.find((c) => isDevanagariConsonant(c.codePointAt(0)));
		const sign = [...cps].reverse().find((c) => DEVANAGARI_VOWELS.has(c));
		if (consonant) {
			const onset = DEVANAGARI_CLOSED.has(consonant) ? 'closed' : DEVANAGARI_TEETH.has(consonant) ? 'teeth' : 'consonant';
			// A consonant with no vowel sign speaks its inherent a, unless a virama kills it.
			const vowel = sign ? DEVANAGARI_VOWELS.get(sign) : cps.at(-1) === DEVANAGARI_VIRAMA ? null : 'a';
			return { onset, vowel, coda: null };
		}
		if (sign) return { onset: null, vowel: DEVANAGARI_VOWELS.get(sign), coda: null };
		return null;
	}
	return null;
}

/**
 * Mouth class of one graph character. Accented Latin letters take their base
 * letter's class, Cyrillic letters the class of the sound they spell, and a
 * syllable character (syllableOf) its vowel; letters of other scripts take the
 * mid-open `e` shape; spaces, punctuation and symbols are silent (null).
 */
export function classOfGraph(ch) {
	const first = String(ch ?? '').normalize('NFD').replace(DIACRITICS, '').toLowerCase();
	const cp = [...first][0];
	if (!cp) return null;
	const latin = visemeClassOf(cp);
	if (latin) return latin;
	if (CYRILLIC.has(cp)) return CYRILLIC.get(cp);
	if (cp === 'ь' || cp === 'ъ') return null;
	const syllable = syllableOf(ch);
	if (syllable) return syllable.vowel;
	return LETTER.test(cp) ? 'e' : null;
}

function tagMask(chars) {
	const mask = new Array(chars.length).fill(false);
	const offsets = [];
	let joined = '';
	for (const ch of chars) {
		offsets.push(joined.length);
		joined += ch;
	}
	// Matches arrive in order, so one cursor walks the characters once.
	let i = 0;
	for (const m of joined.matchAll(SPEECH_TAG)) {
		const end = m.index + m[0].length;
		while (i < chars.length && offsets[i] < m.index) i++;
		while (i < chars.length && offsets[i] < end) mask[i++] = true;
	}
	return mask;
}

/**
 * Build a viseme timeline from xAI's aligned `graph_chars` / `graph_times`.
 * Runs of one mouth class merge into one key; a silence (spaces, punctuation,
 * speech tags, or a gap in the timings) longer than REST_GAP_S gets a rest key
 * where the last spoken character ends. Shorter silences keep the mouth moving
 * between words, as real speech does.
 * @param {string[]} chars
 * @param {number[][]} times `[start, end]` seconds per character
 * @returns {{ keys: Array<{ t:number, c:number, open:number, wide:number, round:number }>, duration:number }}
 */
export function visemesFromTimestamps(chars, times) {
	const n = Math.min(chars?.length ?? 0, times?.length ?? 0);
	const keys = [];
	const tags = tagMask(Array.from({ length: n }, (_, i) => String(chars[i] ?? '')));
	let prevCls = 'rest';
	let lastEnd = 0;
	let duration = 0;
	const push = (t, c, cls) => {
		const last = keys[keys.length - 1];
		const time = Math.max(t, last ? last.t : 0);
		if (last && last.t === time) keys.pop();
		keys.push({ t: time, c, ...VISEME_SHAPES[cls] });
		prevCls = cls;
	};
	for (let i = 0; i < n; i++) {
		const start = Number(times[i][0]);
		const end = Number(times[i][1]);
		duration = Math.max(duration, end);
		const syllable = tags[i] ? null : syllableOf(chars[i]);
		const cls = tags[i] ? null : syllable ? syllable.vowel ?? syllable.onset : classOfGraph(chars[i]);
		if (!cls) continue;
		if (prevCls !== 'rest' && start - lastEnd > REST_GAP_S) push(lastEnd, i, 'rest');
		if (!keys.length && start > 0) push(0, i, 'rest');
		if (syllable) {
			// One character is a whole syllable here, so it is keyed inside its own
			// span: the onset at its start, the vowel a moment later, and a lip
			// closure near its end. Without this a line of same-vowel syllables
			// merges into one key and the mouth freezes open.
			const span = Math.max(0, end - start);
			let vowelAt = start;
			if (syllable.onset && syllable.vowel) {
				push(start, i, syllable.onset);
				vowelAt = start + Math.min(span, Math.max(SYLLABLE_ONSET_MIN_S, span * SYLLABLE_ONSET_SHARE));
			}
			if (cls !== prevCls) push(vowelAt, i, cls);
			if (syllable.coda && span > 0) push(start + span * SYLLABLE_CODA_AT, i, syllable.coda);
		} else if (cls !== prevCls) {
			push(start, i, cls);
		}
		lastEnd = Math.max(lastEnd, end);
	}
	if (prevCls !== 'rest') push(lastEnd, n, 'rest');
	if (!keys.length) push(0, 0, 'rest');
	return { keys, duration: Math.max(duration, keys[keys.length - 1].t) };
}

/**
 * The estimate used when a clip came back without timings: the letter layout
 * textToVisemes makes, stretched so it ends with the measured audio.
 */
export function estimatedVisemes(text, duration) {
	const base = textToVisemes(text);
	const d = Number(duration);
	if (!(d > 0) || !(base.duration > 0)) return base;
	const k = d / base.duration;
	return { keys: base.keys.map((key) => ({ ...key, t: key.t * k })), duration: d };
}

/**
 * Timeline for one /api/tts/grok answer: exact when `timing` holds chars and
 * times, estimated otherwise. `exact` says which, for the caller's status line.
 */
export function timelineForClip({ text, timing, duration }) {
	if (timing && Array.isArray(timing.chars) && Array.isArray(timing.times) && timing.chars.length) {
		return { timeline: visemesFromTimestamps(timing.chars, timing.times), exact: true };
	}
	return { timeline: estimatedVisemes(text, duration), exact: false };
}

/**
 * Timeline seconds the listener is hearing now: the audio clock since the clip
 * started, minus the measured output latency. PURE; pinned by tests.
 */
export function heardTimelineTime(ctx, startAt) {
	return ctx.currentTime - startAt - outputLatencySec(ctx);
}

/** Decode a base64 string to bytes in the browser or Node. */
export function base64ToBytes(b64) {
	if (typeof atob === 'function') {
		const bin = atob(b64);
		const out = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
		return out;
	}
	return new Uint8Array(Buffer.from(b64, 'base64'));
}

/**
 * Ask the Grok lane for speech with timings. Resolves to the clip; rejects
 * with `code: 'grok_tts_unavailable'` (and the server's `fallback` path) when
 * the lane is not available on this deployment, so the caller speaks on its
 * usual lane instead.
 * @returns {Promise<{ audioBytes: Uint8Array, mime: string, timing: object|string, duration: number|null }>}
 */
export async function requestGrokSpeech({
	text,
	voice,
	language,
	speed,
	signal,
	endpoint = '/api/tts/grok',
	credentials = 'same-origin',
}) {
	const res = await fetch(endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		credentials,
		body: JSON.stringify({ text, voice, language, speed }),
		signal,
	});
	let body = null;
	try {
		body = await res.json();
	} catch {
		body = null;
	}
	if (!res.ok || !body?.audio_b64) {
		const code = body?.error || `http_${res.status}`;
		const err = new Error(body?.error_description || body?.message || `Grok speech failed (${res.status})`);
		// 503 is the documented no-key answer; 404 is a server that predates the lane.
		err.code = res.status === 503 || res.status === 404 ? 'grok_tts_unavailable' : code;
		err.status = res.status;
		err.fallback = body?.fallback || null;
		throw err;
	}
	return {
		audioBytes: base64ToBytes(body.audio_b64),
		mime: body.mime,
		timing: body.timing,
		duration: body.duration ?? null,
	};
}

/**
 * Play a decoded clip on `ctx` and move `mouth` to its timeline. The source is
 * scheduled on the context clock, and each frame samples the timeline at
 * heardTimelineTime, so the mouth tracks what is audible with zero drift.
 * @param {{ ctx: AudioContext, audioBytes: Uint8Array|ArrayBuffer, mime?: string,
 *   timeline: { keys: object[], duration: number }, mouth: { setMouthShape(s: object): void },
 *   destination?: AudioNode, signal?: AbortSignal, onStart?: (info: { startAt: number, duration: number }) => void }} opts
 * @returns {Promise<{ duration: number }>} resolves when the clip has been heard to the end
 */
export async function playTimedSpeech({ ctx, audioBytes, timeline, mouth, destination, signal, onStart }) {
	const view = audioBytes instanceof ArrayBuffer ? new Uint8Array(audioBytes) : audioBytes;
	// decodeAudioData detaches its argument, so hand it a copy.
	const buffer = await ctx.decodeAudioData(view.slice().buffer);
	if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError', code: 'aborted' });
	if (ctx.state === 'suspended') await ctx.resume();

	const source = ctx.createBufferSource();
	source.buffer = buffer;
	source.connect(destination || ctx.destination);
	const startAt = ctx.currentTime + LEAD_S;
	source.start(startAt);
	onStart?.({ startAt, duration: buffer.duration });

	return new Promise((resolve, reject) => {
		let raf = 0;
		let settled = false;
		const rest = () => {
			try {
				mouth?.setMouthShape({ ...VISEME_SHAPES.rest });
			} catch {}
		};
		const finish = (err) => {
			if (settled) return;
			settled = true;
			cancelAnimationFrame(raf);
			signal?.removeEventListener('abort', onAbort);
			rest();
			if (err) reject(err);
			else resolve({ duration: buffer.duration });
		};
		const onAbort = () => {
			try {
				source.stop();
			} catch {}
			finish(Object.assign(new Error('aborted'), { name: 'AbortError', code: 'aborted' }));
		};
		const frame = () => {
			const t = heardTimelineTime(ctx, startAt);
			if (t >= buffer.duration) return finish();
			try {
				mouth?.setMouthShape(sampleVisemes(timeline, t));
			} catch {}
			raf = requestAnimationFrame(frame);
		};
		signal?.addEventListener('abort', onAbort, { once: true });
		raf = requestAnimationFrame(frame);
	});
}
