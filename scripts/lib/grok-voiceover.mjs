// Pure helpers for scripts/grok-voiceover.mjs: the voiceover pipeline that
// turns a silent demo edit into a narrated, captioned clip with Grok.
//
// Nothing here touches the network, the disk or a child process, so every
// timing, caption and ffmpeg decision is unit tested in
// tests/grok-voiceover.test.js. The CLI owns the I/O.
//
// API shapes, read from the xAI docs on 2026-12-19:
//   image understanding: base64 data URLs in chat completions content parts
//   text to speech:      POST /v1/tts, with_timestamps -> { audio, duration,
//                        audio_timestamps: { graph_chars, graph_times } }
//   speed:               0.7 to 1.5, 1.0 normal
//   replace:             { phrase: spoken form } applied before synthesis

export const DEFAULT_MODEL = 'grok-4.7';
export const DEFAULT_VOICE = 'eve';
export const TTS_SPEED_MIN = 0.7;
export const TTS_SPEED_MAX = 1.5;
/** Faster than this stops sounding natural, so a longer line is rewritten instead. */
export const DEFAULT_MAX_SPEED = 1.2;
/** Loudness of a music bed before ducking: 14 LU under the -16 LUFS voice. */
export const DEFAULT_MUSIC_LUFS = -30;
/** Seconds of silence kept between two narration segments. */
export const DEFAULT_GAP = 0.35;
/** Most frames sent to Grok for one video. */
export const DEFAULT_MAX_FRAMES = 60;
/** A natural narration pace, used for word budgets in prompts and rewrites. */
export const WORDS_PER_SECOND = 2.5;
/** $15.00 per 1M characters (docs.x.ai/developers/models, "Voice Pricing", read 2026-12-19). */
export const TTS_PRICE_PER_CHAR = 15 / 1_000_000;
/** Chat prices per 1M tokens (docs.x.ai/developers/models, read 2026-12-19), prompts under 200k tokens. */
export const CHAT_PRICES = Object.freeze({
	'grok-4.7': { input: 2.0, cached: 0.5, output: 6.0 },
	'grok-4.3': { input: 1.25, cached: 0.2, output: 2.5 },
});
/** One USD is 10,000,000,000 ticks (REST reference, usage.cost_in_usd_ticks). */
const TICKS_PER_USD = 1e10;

const INLINE_TAG = /\[[a-z]+(?:-[a-z]+)*\]/g;
const WRAP_TAG = /<\/?[a-z]+(?:-[a-z]+)*>/g;

/**
 * The times, in seconds, of the frames Grok looks at: one every `every`
 * seconds, widened so a long video never sends more than `maxFrames`.
 * The first frame is at 0 and the last sits just before the end.
 */
export function frameTimes(duration, { every = 1, maxFrames = DEFAULT_MAX_FRAMES } = {}) {
	if (!(duration > 0)) throw new Error('video duration must be a positive number of seconds');
	if (!(every > 0)) throw new Error('--every must be a positive number of seconds');
	if (!(maxFrames >= 1)) throw new Error('--max-frames must be at least 1');
	const step = Math.max(every, duration / maxFrames);
	const last = Math.max(0, duration - 0.05);
	const times = [];
	for (let t = 0; t <= last + 1e-9 && times.length < maxFrames; t += step) times.push(round2(t));
	return times;
}

/** The JSON schema Grok answers the watch step in. */
export const SCRIPT_SCHEMA = Object.freeze({
	type: 'object',
	properties: {
		title: { type: 'string', description: 'A short working title for the video' },
		segments: {
			type: 'array',
			items: {
				type: 'object',
				properties: {
					start: { type: 'number', description: 'Seconds from the start of the video when this line begins' },
					text: { type: 'string', description: 'The words to speak, exactly as they should be said' },
					shows: { type: 'string', description: 'A few words naming what is on screen, for the editor; never spoken' },
				},
				required: ['start', 'text', 'shows'],
				additionalProperties: false,
			},
		},
	},
	required: ['title', 'segments'],
	additionalProperties: false,
});

const DEFAULT_STYLE = 'Clear, friendly and concrete. Short sentences. Say what the viewer is looking at and why it matters. No hype words.';

/** The system prompt for the watch step. */
export function watchSystemPrompt({ duration, gap = DEFAULT_GAP, style = DEFAULT_STYLE } = {}) {
	const lastEnd = Math.max(0.5, duration - 0.5);
	return [
		'You write voiceover narration for a screen-recorded product demo.',
		'You see frames sampled from the finished silent edit, each labeled with its time in seconds.',
		`The video is ${round2(duration)} seconds long.`,
		'',
		'Rules:',
		'- Return segments in time order. Each has a start time in seconds, the words to speak, and what is on screen.',
		'- Start a line when the thing it talks about is on screen, at most half a second after it appears.',
		`- A line must finish before the next one starts, with ${gap} seconds of silence between them. The last line must finish by ${round2(lastEnd)} s.`,
		`- Budget words by time: a natural pace is about ${WORDS_PER_SECOND} words per second, so a 4 second window holds about 10 words. Fewer words is better than more, and silence over a visual moment is fine.`,
		'- Write words to be spoken: no markdown, no emoji, no stage directions, no timestamps inside the text.',
		'- Keep names, URLs and abbreviations in their normal written form (3D, AI, example.com). Never spell them out letter by letter: the text doubles as the captions, and pronunciation is handled separately.',
		'- You may use these speech tags sparingly: [pause], [breath], <emphasis>words</emphasis>.',
		'- Describe only what is visible in the frames or stated in the brief. Never invent numbers, features, prices or claims.',
		'',
		`Style: ${style}`,
	].join('\n');
}

/**
 * The chat completions messages for the watch step: the brief, then each
 * frame as a labeled image part.
 */
export function buildWatchMessages({ duration, frames, brief = '', style, gap }) {
	const content = [
		{
			type: 'text',
			text: brief.trim()
				? `What this demo is about (from the person who recorded it):\n${brief.trim()}`
				: 'No brief was given. Narrate what the frames show.',
		},
	];
	for (const f of frames) {
		content.push({ type: 'text', text: `t=${f.t.toFixed(2)}s` });
		content.push({ type: 'image_url', image_url: { url: f.dataUrl, detail: 'high' } });
	}
	content.push({ type: 'text', text: 'Write the narration now.' });
	return [
		{ role: 'system', content: watchSystemPrompt({ duration, style, gap }) },
		{ role: 'user', content },
	];
}

/**
 * Validate and tidy a script (from Grok or an edited script.json): drop empty
 * lines, sort by start, clamp into the video, and refuse anything unusable.
 */
export function normalizeScript(raw, duration) {
	const obj = typeof raw === 'string' ? JSON.parse(stripFences(raw)) : raw;
	if (!obj || !Array.isArray(obj.segments)) throw new Error('script has no segments array');
	const segments = obj.segments
		.map((s, i) => {
			const start = Number(s?.start);
			const text = typeof s?.text === 'string' ? s.text.replace(/\s+/g, ' ').trim() : '';
			if (!Number.isFinite(start)) throw new Error(`segment ${i + 1} has no numeric start`);
			return { start: round2(Math.min(Math.max(0, start), Math.max(0, duration - 0.5))), text, shows: typeof s.shows === 'string' ? s.shows.trim() : '' };
		})
		.filter((s) => spokenText(s.text).length > 0)
		.sort((a, b) => a.start - b.start);
	if (!segments.length) throw new Error('script has no spoken lines');
	return { title: typeof obj.title === 'string' ? obj.title.trim() : '', segments };
}

function stripFences(s) {
	const m = /```(?:json)?\s*([\s\S]*?)```/.exec(s);
	return (m ? m[1] : s).trim();
}

/** The text a viewer reads: speech tags removed, spacing tidied. */
export function spokenText(text) {
	return String(text).replace(INLINE_TAG, ' ').replace(WRAP_TAG, '').replace(/\s+/g, ' ').trim();
}

export function wordCount(text) {
	const t = spokenText(text);
	return t ? t.split(' ').length : 0;
}

/**
 * The time each segment has before the next one starts (or the video ends),
 * minus the gap. This is the slot its audio must fit in.
 */
export function segmentWindows(segments, duration, gap = DEFAULT_GAP) {
	return segments.map((s, i) => {
		const next = i + 1 < segments.length ? segments[i + 1].start : duration;
		return round2(Math.max(0, next - s.start - (i + 1 < segments.length ? gap : 0.25)));
	});
}

/**
 * Decide what to do with a line whose audio measured `measured` seconds at
 * `speed` in a slot of `window` seconds:
 *   ok       it fits
 *   speed    it fits at `speed` (at most maxSpeed); synthesize again
 *   shorten  it would need more than maxSpeed; rewrite it to `targetWords`
 */
export function fitDecision({ measured, window, speed = 1, maxSpeed = DEFAULT_MAX_SPEED, words }) {
	if (measured <= window) return { action: 'ok', speed };
	const needed = speed * (measured / window) * 1.03;
	if (needed <= maxSpeed) return { action: 'speed', speed: round2(Math.min(TTS_SPEED_MAX, Math.max(TTS_SPEED_MIN, needed))) };
	const target = Math.max(1, Math.floor((words || 1) * (window / measured) * (maxSpeed / speed) * 0.92));
	return { action: 'shorten', speed: round2(Math.min(maxSpeed, TTS_SPEED_MAX)), targetWords: target };
}

/**
 * Whether a shortened line from Grok can replace the original. The reply must
 * be one line within the word budget (plus two words of slack) and keep at
 * least half of the original's longer words; anything else (a remark about the
 * task, a refusal, an unrelated sentence) would be spoken into the video.
 */
export function acceptShortened(original, shorter, targetWords) {
	const text = String(shorter || '').trim();
	if (!text || /[\r\n]/.test(text)) return false;
	const n = wordCount(text);
	if (n < 1 || n > targetWords + 2 || n >= wordCount(original)) return false;
	const key = (s) => new Set(String(s).toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.'’-]*/gu)?.filter((w) => w.length > 3) || []);
	const kept = key(text);
	const orig = key(original);
	if (!kept.size) return true;
	let shared = 0;
	for (const w of kept) if (orig.has(w)) shared++;
	return shared / kept.size >= 0.5;
}

/** The prompt that asks Grok to shorten one line to a word budget. */
export function shortenPrompt({ text, targetWords, shows }) {
	return [
		`Shorten this voiceover line to at most ${targetWords} words.`,
		'Keep its meaning and tone, keep any speech tags only if they still fit, and do not add anything new.',
		shows ? `On screen while it plays: ${shows}` : '',
		'Answer with the new line only, no quotes.',
		'',
		text,
	].filter((l) => l !== '').join('\n');
}

/**
 * Place each clip on the timeline. A clip starts at its segment start, or
 * later if the clip before it still runs (only possible after a line could
 * not be fitted); the shift is recorded so the report can name it.
 */
export function layoutClips(clips, gap = DEFAULT_GAP) {
	let cursor = 0;
	return clips.map((c) => {
		const at = round2(Math.max(c.start, cursor));
		cursor = at + c.duration + gap;
		return { ...c, at, shift: round2(at - c.start) };
	});
}

/** ffmpeg arguments that mix the placed clips into one voice track as long as the video. */
export function voiceMixArgs({ clips, duration, out }) {
	const args = ['-y', '-hide_banner', '-loglevel', 'error'];
	for (const c of clips) args.push('-i', c.file);
	const parts = clips.map((c, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=mono,adelay=${Math.round(c.at * 1000)}:all=1[a${i}]`);
	const labels = clips.map((_, i) => `[a${i}]`).join('');
	const mix = clips.length > 1 ? `${labels}amix=inputs=${clips.length}:normalize=0:dropout_transition=0[m]` : `${labels}anull[m]`;
	const tail = `[m]apad,atrim=0:${round3(duration)},loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[v]`;
	args.push('-filter_complex', [...parts, mix, tail].join(';'), '-map', '[v]', '-ac', '2', '-ar', '48000', '-c:a', 'pcm_s16le', out);
	return args;
}

/**
 * ffmpeg arguments for the finished clip: the draft's picture, the voice
 * track, and optional music that ducks under the voice and fades out. The
 * music is first normalized to `musicLevel` LUFS, so a quiet or a loud source
 * file sits at the same level under the voice (which is normalized to -16).
 * `copyVideo: false` re-encodes the picture to H.264 for a draft whose codec
 * cannot go into an MP4 as is.
 */
export function finalMixArgs({ video, voice, music, musicLevel = DEFAULT_MUSIC_LUFS, duration, out, copyVideo = true }) {
	const D = round3(duration);
	const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', video, '-i', voice];
	let filter;
	if (music) {
		args.push('-stream_loop', '-1', '-i', music);
		const fadeAt = round3(Math.max(0, duration - 2));
		filter = [
			'[1:a]asplit=2[vo][key]',
			`[2:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${D},loudnorm=I=${musicLevel}:TP=-3:LRA=11,aresample=48000,afade=t=out:st=${fadeAt}:d=2[bed]`,
			'[bed][key]sidechaincompress=threshold=0.02:ratio=8:attack=20:release=500[ducked]',
			'[vo][ducked]amix=inputs=2:normalize=0:duration=first,alimiter=limit=0.95[a]',
		].join(';');
	} else {
		filter = '[1:a]anull[a]';
	}
	args.push('-filter_complex', filter, '-map', '0:v:0', '-map', '[a]');
	if (copyVideo) args.push('-c:v', 'copy');
	else args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p');
	args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-t', String(D), '-movflags', '+faststart', out);
	return args;
}

// xAI stretches a line's final punctuation over the silence it pads the clip
// with (observed 2026-12-19: "speech." ends 'h' at 2.79 s and '.' at 3.19 s,
// the file length), so speech ends at the last letter or digit.
const SOUNDED = /[\p{L}\p{N}]/u;
/** A short release after the last sounded character, so a fitted line is not clipped. */
export const SPEECH_TAIL = 0.12;

/** Seconds until the last letter or digit has been said (plus a short tail), or 0 without timestamps. */
export function spokenEnd(timestamps) {
	const chars = timestamps?.graph_chars;
	const times = timestamps?.graph_times;
	if (!Array.isArray(chars) || !Array.isArray(times) || !times.length) return 0;
	for (let i = Math.min(chars.length, times.length) - 1; i >= 0; i--) {
		if (SOUNDED.test(chars[i]) && Number.isFinite(times[i]?.[1])) return round2(times[i][1] + SPEECH_TAIL);
	}
	return 0;
}

/**
 * Words with their times, from xAI's per-character timestamps. Speech tags
 * and markup are dropped; their time still counts as silence. When a clip
 * has no timestamps the words are spread over its duration by length and
 * flagged as estimated.
 */
export function wordsFromTimestamps({ text, timestamps, duration }) {
	const chars = timestamps?.graph_chars;
	const times = timestamps?.graph_times;
	if (Array.isArray(chars) && Array.isArray(times) && chars.length && chars.length === times.length) {
		const words = [];
		let cur = null;
		for (let i = 0; i < chars.length; i++) {
			const ch = chars[i];
			const [s, e] = times[i] || [];
			if (/\s/.test(ch)) {
				if (cur) words.push(cur);
				cur = null;
				continue;
			}
			if (!cur) cur = { text: '', start: s, end: e };
			cur.text += ch;
			if (SOUNDED.test(ch) || !cur.sounded) cur.end = e;
			if (SOUNDED.test(ch)) cur.sounded = true;
		}
		if (cur) words.push(cur);
		const cleaned = words
			.map((w) => ({ text: spokenText(w.text), start: w.start, end: w.end }))
			.filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end));
		return { words: cleaned, estimated: false };
	}
	const list = spokenText(text).split(' ').filter(Boolean);
	const total = list.reduce((n, w) => n + w.length + 1, 0) || 1;
	let t = 0;
	const words = list.map((w) => {
		const len = ((w.length + 1) / total) * duration;
		const out = { text: w, start: round3(t), end: round3(t + len) };
		t += len;
		return out;
	});
	return { words, estimated: true };
}

const lineLength = (words) => words.reduce((n, w) => n + w.text.length, 0) + Math.max(0, words.length - 1);

/**
 * Split one sentence's words into the fewest cues that respect `maxChars` and
 * `maxDuration`, with the lines as even as possible, so a sentence never ends
 * on a one-word orphan.
 */
function splitSentence(words, maxChars, maxDuration) {
	const total = lineLength(words);
	const span = words.at(-1).end - words[0].start;
	for (let n = Math.max(Math.ceil(total / maxChars), Math.ceil(span / maxDuration), 1); n <= words.length; n++) {
		const target = total / n;
		const lines = [];
		let cur = [];
		for (let i = 0; i < words.length; i++) {
			const linesLeft = n - lines.length;
			const wordsLeft = words.length - i;
			if (cur.length && linesLeft > 1 && (lineLength([...cur, words[i]]) > target + words[i].text.length / 2 || wordsLeft < linesLeft)) {
				lines.push(cur);
				cur = [];
			}
			cur.push(words[i]);
		}
		lines.push(cur);
		if (lines.every((l) => lineLength(l) <= maxChars && l.at(-1).end - l[0].start <= maxDuration + 1e-9)) return lines;
	}
	return words.map((w) => [w]);
}

/**
 * Caption cues from placed clips: each sentence split into even lines of at
 * most `maxChars`, each cue shown at least `minDuration` seconds and never
 * overlapping the next.
 */
export function captionCues(placed, { maxChars = 42, maxDuration = 5, minDuration = 0.8 } = {}) {
	const cues = [];
	for (const clip of placed) {
		const timed = clip.words.map((w) => ({ text: w.text, start: round3(clip.at + w.start), end: round3(clip.at + w.end) }));
		let sentence = [];
		const flush = () => {
			if (!sentence.length) return;
			for (const line of splitSentence(sentence, maxChars, maxDuration)) {
				cues.push({ start: line[0].start, end: line.at(-1).end, text: line.map((w) => w.text).join(' ') });
			}
			sentence = [];
		};
		for (const w of timed) {
			sentence.push(w);
			if (/[.!?]["')\]]?$/.test(w.text)) flush();
		}
		flush();
	}
	for (let i = 0; i < cues.length; i++) {
		const next = cues[i + 1];
		const want = Math.max(cues[i].end, cues[i].start + minDuration);
		cues[i].end = round3(next ? Math.min(want, next.start - 0.02) : want);
		if (cues[i].end <= cues[i].start) cues[i].end = round3(cues[i].start + 0.1);
	}
	return cues;
}

export function srtTime(sec) {
	const ms = Math.max(0, Math.round(sec * 1000));
	const h = Math.floor(ms / 3_600_000);
	const m = Math.floor((ms % 3_600_000) / 60_000);
	const s = Math.floor((ms % 60_000) / 1000);
	const r = ms % 1000;
	return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(r, 3)}`;
}

export function toSrt(cues) {
	return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
}

// xAI matches `replace` keys made of letters, digits, apostrophes and spaces
// only (a key like "three.ws" answers 400, observed 2026-12-19).
const API_REPLACE_KEY = /^[\p{L}\p{N}' ]+$/u;

/**
 * `--say "written=spoken"` (repeatable). Keys xAI accepts go in the TTS
 * `replace` map (`api`); keys with punctuation, such as "three.ws", are
 * swapped in the text before synthesis (`local`) and swapped back in the
 * captions by restoreWritten.
 */
export function parseReplacements(list = []) {
	const api = {};
	const local = [];
	for (const item of list) {
		const i = item.indexOf('=');
		if (i <= 0 || i === item.length - 1) throw new Error(`--say needs "written=spoken", got "${item}"`);
		const written = item.slice(0, i).trim();
		const spoken = item.slice(i + 1).trim();
		if (API_REPLACE_KEY.test(written)) api[written] = spoken;
		else local.push({ written, spoken });
	}
	return { api, local };
}

function escapeRe(s) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The text sent to speech: each local replacement's written form becomes its spoken form. */
export function applyLocalReplacements(text, local = []) {
	let out = text;
	for (const { written, spoken } of local) out = out.replace(new RegExp(escapeRe(written), 'gi'), spoken);
	return out;
}

const bare = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/**
 * Caption words back in their written form: a run of words that spells a
 * local replacement's spoken form becomes one word with the written form,
 * keeping the punctuation after the last one and the run's start and end.
 */
export function restoreWritten(words, local = []) {
	if (!local.length) return words;
	const out = [];
	for (let i = 0; i < words.length; ) {
		let hit = null;
		for (const r of local) {
			const parts = r.spoken.split(/\s+/).map(bare);
			if (parts.length && parts.every((p, k) => words[i + k] && bare(words[i + k].text) === p)) {
				hit = { r, n: parts.length };
				break;
			}
		}
		if (!hit) {
			out.push(words[i]);
			i++;
			continue;
		}
		const last = words[i + hit.n - 1];
		const trail = /[^\p{L}\p{N}']+$/u.exec(last.text)?.[0] || '';
		out.push({ text: hit.r.written + trail, start: words[i].start, end: last.end });
		i += hit.n;
	}
	return out;
}

/** The POST /v1/tts body for one line. */
export function ttsBody({ text, voice = DEFAULT_VOICE, language = 'en', speed = 1, replace }) {
	const body = {
		text,
		voice_id: voice,
		language,
		with_timestamps: true,
		output_format: { codec: 'wav', sample_rate: 48000 },
	};
	if (speed !== 1) body.speed = round2(Math.min(TTS_SPEED_MAX, Math.max(TTS_SPEED_MIN, speed)));
	if (replace && Object.keys(replace).length) body.replace = replace;
	return body;
}

/**
 * Server-sent events from a streamed chat completion: the JSON payload of
 * every complete `data:` line, and the unfinished tail to prepend to the next
 * chunk. `[DONE]` and comments are skipped.
 */
export function parseSse(buffer) {
	const lines = buffer.split('\n');
	const rest = lines.pop();
	const events = [];
	for (const raw of lines) {
		const line = raw.trim();
		if (!line.startsWith('data:')) continue;
		const data = line.slice(5).trim();
		if (!data || data === '[DONE]') continue;
		try {
			events.push(JSON.parse(data));
		} catch {
			throw new Error(`xAI sent a malformed stream event: ${data.slice(0, 120)}`);
		}
	}
	return { events, rest };
}

/** USD for one chat call: xAI's own figure when it sends one, else the price table. */
export function chatCost(model, usage) {
	if (!usage) return 0;
	const ticks = Number(usage.cost_in_usd_ticks);
	if (Number.isFinite(ticks) && ticks > 0) return ticks / TICKS_PER_USD;
	const p = CHAT_PRICES[model];
	if (!p) return 0;
	const cached = Number(usage.prompt_tokens_details?.cached_tokens) || 0;
	const input = (Number(usage.prompt_tokens) || 0) - cached;
	const output = Number(usage.completion_tokens) || 0;
	return (input * p.input + cached * p.cached + output * p.output) / 1_000_000;
}

/** X counts any URL as 23 characters; everything else by code point. */
export function xLength(text) {
	const urls = String(text).match(/https?:\/\/\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S*/gi) || [];
	let rest = String(text);
	for (const u of urls) rest = rest.replace(u, '');
	return [...rest].length + urls.length * 23;
}

/** The system prompt for the optional X post draft. */
export function postPrompt({ title, script, brief, link }) {
	return [
		'Write an X post that carries this demo video.',
		'Rules: at most 280 characters (any URL counts as 23), no hashtags, no emoji, no em dashes or en dashes, no hype words, facts from the script and brief only.',
		link ? `End with this link on its own line: ${link}` : 'Do not include a link.',
		'Then write one optional reply (at most 280 characters) that says how it works, under the same rules, with no link.',
		'Answer as JSON: {"post": "...", "reply": "..."}',
		'',
		brief ? `Brief: ${brief}` : '',
		title ? `Title: ${title}` : '',
		'Narration:',
		script.map((s) => s.text).join(' '),
	].filter((l) => l !== '').join('\n');
}

export function round2(n) {
	return Math.round(n * 100) / 100;
}
function round3(n) {
	return Math.round(n * 1000) / 1000;
}
function pad(n, w) {
	return String(n).padStart(w, '0');
}
