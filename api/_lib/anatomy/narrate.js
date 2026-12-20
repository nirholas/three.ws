// Anatomy tour narration: one tour step, spoken.
//
//   narrateStep({ design, step }) → { text, source, model, voice, audioUrl, audio }
//
// For a featured design (hand-written, every fact sourced in
// docs/anatomy/rocket-engines-sources.md) the step's verified facts are sent to
// Grok, which turns them into a short spoken paragraph. The system prompt
// forbids adding facts, and a numeral guard backs it up: an answer that holds
// a number the input does not is discarded and the authored text is read
// instead. Any other saved design, and every design when no xAI key is
// available, reads its authored step text. `source` says which happened ('grok' or
// 'authored'), so the page never credits Grok with text it did not write.
//
// The key is the anatomy tour's own, ANATOMY_XAI_KEY (api/_lib/xai-key-gate.js,
// owner decision 2026-12-20: any visitor may spend it on this tour), else the
// internal key where the gate opens it.
//
// Audio is Grok's own text to speech (api/_lib/xai-tts.js) in GUIDE_VOICE, the
// same voice as the live Grok Voice guide, when the anatomy key is set. Without
// it, or when xAI TTS fails, the platform voice lanes in
// api/_lib/voice-providers.js are tried in order (NARRATION_LANES); a fallback
// clip is answered but never cached under the Grok voice. Each narration (text
// and audio) is cached in object storage per design, step and content hash, so
// a step is written and synthesized once, then served from the CDN. Without
// object storage the clip rides back inline as base64. When no lane answers,
// the narration comes back as text only (audio and audioUrl null, audioError
// set) and the page reads it with the browser's own speech synthesis; that
// answer is not stored, so the clip is made once a lane recovers.
//
// Spend: Grok calls record usage with client_id 'xai-anatomy' through
// llmComplete's track, and in the xai_usage ledger through recordLlmSpend.

import { env } from '../env.js';
import { sha256 } from '../crypto.js';
import { llmComplete, providerChain } from '../llm.js';
import { GROK_BUDGET_MODEL } from '../chat-models.js';
import { synthesizeVoice } from '../voice-providers.js';
import { synthesizeXaiSpeech } from '../xai-tts.js';
import { anatomyXaiKey } from '../xai-key-gate.js';
import { GUIDE_VOICE } from '../../../src/anatomy/voice-guide-session.js';
import { headObject, getObjectBuffer, objectStorageConfigured, putObject, publicUrl } from '../r2.js';
import { AnatomyError } from './service.js';

export const NARRATION_CLIENT_ID = 'xai-anatomy';
export const NARRATION_VOICE = 'Charon';
// The voice name every platform lane's clip is recorded and cached under.
const PLATFORM_VOICE = `gemini:${NARRATION_VOICE}`;
/** The voice a clip is planned in: Grok's (xai:<id>) with the anatomy key, else Gemini's. */
export function narrationVoice(hasAnatomyKey = Boolean(anatomyXaiKey())) {
	return hasAnatomyKey ? `xai:${GUIDE_VOICE}` : PLATFORM_VOICE;
}

/** The key Grok writes narration with: the anatomy key, else the gated internal key. */
function narrationKey() {
	return anatomyXaiKey() || env.GROK_API_KEY;
}
// Bump when the prompt or guard changes so cached narrations are rewritten.
const PROMPT_VERSION = 'v1';
const MAX_WORDS = 110;
const GROK_TIMEOUT_MS = 25_000;
// Process-local cache in front of object storage: a popular tour step answers
// without even a HEAD request.
const memo = new Map();
const MEMO_MAX = 400;
// Platform voice lanes, best first. Grok's voice is not in this list: it runs
// before them, on the anatomy key only (synthesize). A lane that is not
// configured fails fast and the next runs.
export const NARRATION_LANES = ['gemini', 'nvidia', 'openai'];
// A text-only answer (every lane down) is remembered briefly so a Grok-worded
// step is not re-billed on every click, then retried for audio.
const TEXT_ONLY_TTL_MS = 10 * 60_000;

export const NARRATION_SYSTEM_PROMPT = [
	'You narrate one step of an interactive engineering cutaway for a curious listener who is not an engineer.',
	'You are given verified facts. Turn them into a spoken paragraph of two to four sentences, at most 90 words.',
	'Use only the facts given. Do not add any fact, number, unit, name, date, comparison, history or claim that is not in the facts.',
	'Do not speculate, do not praise, do not mention companies or products unless the facts name them.',
	'If the facts are thin, say less rather than more. Plain sentences only: no markdown, no lists, no headings, no quotation marks around the whole answer.',
	'Never use the em dash or en dash characters. Answer with the narration text and nothing else.',
].join(' ');

/** The facts one step carries: its title, its body, and the parts it points at. PURE. */
export function stepFacts(spec, index) {
	const step = spec?.steps?.[index];
	if (!step) return null;
	const byId = new Map((spec.parts || []).map((p) => [p.id, p]));
	const parts = (step.focus || [])
		.map((id) => byId.get(id))
		.filter(Boolean)
		.map((p) => ({ name: p.name, description: p.description || '' }));
	return { title: step.title, body: step.body, parts };
}

/** The user message sent to Grok. PURE. */
export function narrationUserMessage(facts, designTitle) {
	const lines = [`Design: ${designTitle}`, `Step: ${facts.title}`, '', 'Verified facts:', facts.body];
	for (const p of facts.parts) {
		if (p.description) lines.push(`${p.name}: ${p.description}`);
	}
	lines.push('', 'Write the narration for this step.');
	return lines.join('\n');
}

const numberTokens = (text) =>
	(String(text).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => n.replace(/,/g, '').replace(/\.0+$/, ''));

/**
 * The numeral guard: every number in the answer must appear in the input.
 * Returns the list of numbers the answer invented (empty when it passes). PURE.
 */
export function inventedNumbers(answer, facts) {
	const allowed = new Set(numberTokens([facts.title, facts.body, ...facts.parts.map((p) => `${p.name} ${p.description}`)].join(' ')));
	return [...new Set(numberTokens(answer))].filter((n) => !allowed.has(n));
}

/** Tidy a model answer into speakable text, or '' when it is unusable. PURE. */
export function cleanNarration(raw) {
	let text = String(raw || '')
		.replace(/^["'\s]+|["'\s]+$/g, '')
		.replace(/[*_#`>]/g, '')
		.replace(/\s*[\u2013\u2014]\s*/g, ', ')
		.replace(/\s+/g, ' ')
		.trim();
	if (!text) return '';
	const words = text.split(' ');
	if (words.length > MAX_WORDS) {
		const cut = words.slice(0, MAX_WORDS).join(' ');
		const end = cut.lastIndexOf('. ');
		text = end > 40 ? cut.slice(0, end + 1) : '';
	}
	return text;
}

/** The authored text, as it is read when Grok is not used. PURE. */
export function authoredNarration(facts) {
	return `${facts.title}. ${facts.body}`.replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/\s+/g, ' ').trim();
}

function grokChain() {
	const key = narrationKey();
	if (!key) return null;
	// No model named: the budget lane (GROK_BUDGET_MODEL, reasoning off). Rewording
	// verified facts needs no reasoning, and grok-4.7 with reasoning on did not
	// answer inside GROK_TIMEOUT_MS when run live on 2026-12-19.
	const grok = providerChain({ grokKey: key }).find((p) => p.name === 'grok');
	return grok ? [grok] : null;
}

/**
 * Ask Grok for the narration. Returns { text, model } or null when Grok is not
 * configured, failed, or broke the guard (the reason is logged).
 */
export async function grokNarration({ facts, designTitle, step, designId, complete = llmComplete, chain = grokChain() }) {
	if (!chain) return null;
	try {
		const out = await complete({
			system: NARRATION_SYSTEM_PROMPT,
			user: narrationUserMessage(facts, designTitle),
			maxTokens: 400,
			timeoutMs: GROK_TIMEOUT_MS,
			chain,
			track: { clientId: NARRATION_CLIENT_ID, tool: 'anatomy_narrate' },
		});
		const text = cleanNarration(out?.text);
		if (!text) {
			console.warn(`[anatomy/narrate] grok answer unusable for ${designId} step ${step}`);
			return null;
		}
		const invented = inventedNumbers(text, facts);
		if (invented.length) {
			console.warn(`[anatomy/narrate] guard rejected grok answer for ${designId} step ${step}: invented ${invented.join(', ')}`);
			return null;
		}
		return { text, model: out.model || GROK_BUDGET_MODEL };
	} catch (err) {
		console.warn(`[anatomy/narrate] grok failed for ${designId} step ${step}: ${err?.status || ''} ${err?.message}`);
		return null;
	}
}

function remember(key, value, ttlMs = 0) {
	if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value);
	memo.set(key, { value, expires: ttlMs ? Date.now() + ttlMs : 0 });
	return value;
}

function recall(key) {
	const entry = memo.get(key);
	if (!entry) return null;
	if (entry.expires && entry.expires < Date.now()) {
		memo.delete(key);
		return null;
	}
	return entry.value;
}

async function cacheKeys({ designId, step, facts, source, voice }) {
	// The platform voice keeps its old hash input, so clips already cached stay valid.
	const voicePart = voice === PLATFORM_VOICE ? NARRATION_VOICE : voice;
	const hash = (await sha256([PROMPT_VERSION, source, source === 'grok' ? GROK_BUDGET_MODEL : '', voicePart, JSON.stringify(facts)].join('\x00'))).slice(0, 24);
	const base = `anatomy/narration/${designId}/${step}-${source}-${hash}`;
	return { json: `${base}.json`, audio: `${base}.mp3` };
}

async function readCached(keys) {
	const memoed = recall(keys.json);
	if (memoed) return memoed;
	if (!objectStorageConfigured()) return null;
	const head = await headObject(keys.json).catch(() => null);
	if (!head) return null;
	try {
		const cached = JSON.parse((await getObjectBuffer(keys.json)).toString('utf8'));
		return remember(keys.json, { ...cached, audioUrl: publicUrl(keys.audio), audio: null });
	} catch {
		return null;
	}
}

/**
 * Speak the text in the planned voice: Grok's lane first when it is planned,
 * then the platform lanes in order. Returns the clip with the `voice` it was
 * made in, or null with the reasons logged when every lane failed (the caller
 * answers text only).
 */
export async function synthesize(text, voice = PLATFORM_VOICE, lanes = NARRATION_LANES) {
	const failures = [];
	if (voice.startsWith('xai:')) {
		try {
			const out = await synthesizeXaiSpeech({ text, voiceId: GUIDE_VOICE, withTimestamps: false, apiKey: anatomyXaiKey(), timeoutMs: 20_000 });
			if (out?.bytes?.length) return { audio: out.bytes, contentType: out.mime, voice };
			failures.push('xai: empty clip');
		} catch (err) {
			failures.push(`xai: ${err?.kind || ''} ${String(err?.message || '').slice(0, 160)}`.trim());
		}
		console.warn(`[anatomy/narrate] grok tts failed (${failures[0]}), reading with the platform voice lanes`);
	}
	for (const provider of lanes) {
		try {
			const clip = await synthesizeVoice({ provider, voiceId: NARRATION_VOICE, text, format: 'mp3' });
			if (clip?.audio?.length) return { ...clip, voice: PLATFORM_VOICE };
			failures.push(`${provider}: empty clip`);
		} catch (err) {
			failures.push(`${provider}: ${err?.code || ''} ${String(err?.message || '').slice(0, 160)}`.trim());
		}
	}
	console.warn(`[anatomy/narrate] no voice lane answered, sending text only: ${failures.join(' | ')}`);
	return null;
}

function textOnly(keys, record) {
	const out = { ...record, voice: null, audioUrl: null, audio: null, audioError: 'voice_unavailable' };
	remember(keys.json, out, TEXT_ONLY_TTL_MS);
	return out;
}

async function store(keys, record, clip, planned) {
	if (!clip) return textOnly(keys, record);
	// A fallback clip is not the voice this cache key promises: answer it inline.
	if (clip.voice !== planned || !objectStorageConfigured()) return { ...record, audioUrl: null, audio: { base64: clip.audio.toString('base64'), contentType: clip.contentType } };
	try {
		await putObject({ key: keys.audio, body: clip.audio, contentType: clip.contentType, metadata: { 'created-at': new Date().toISOString() } });
		await putObject({ key: keys.json, body: Buffer.from(JSON.stringify(record)), contentType: 'application/json' });
		return remember(keys.json, { ...record, audioUrl: publicUrl(keys.audio), audio: null });
	} catch (err) {
		console.warn('[anatomy/narrate] storage write failed, answering inline:', err?.message);
		return { ...record, audioUrl: null, audio: { base64: clip.audio.toString('base64'), contentType: clip.contentType } };
	}
}

/**
 * Narrate one step of a design. `verified` designs (the featured registry) go
 * through Grok when it is configured; everything else reads authored text.
 * `onMiss` runs before any upstream work (the caller rate limits there).
 */
export async function narrateStep({ design, step, verified, onMiss = async () => {} }) {
	const index = Number(step);
	const facts = Number.isInteger(index) ? stepFacts(design.spec, index) : null;
	if (!facts) throw new AnatomyError('invalid_step', 'That tour step does not exist.', 400);

	const wantGrok = verified && Boolean(narrationKey());
	const voice = narrationVoice();
	const recordVoice = (clip) => (clip ? clip.voice.slice(clip.voice.indexOf(':') + 1) : null);
	if (wantGrok) {
		const keys = await cacheKeys({ designId: design.id, step: index, facts, source: 'grok', voice });
		const hit = await readCached(keys);
		if (hit) return { ...hit, cached: true };
		await onMiss();
		const grok = await grokNarration({ facts, designTitle: design.title, step: index, designId: design.id });
		if (grok) {
			const clip = await synthesize(grok.text, voice);
			const record = { step: index, text: grok.text, source: 'grok', model: grok.model, voice: recordVoice(clip) };
			return { ...(await store(keys, record, clip, voice)), cached: false };
		}
	}

	const keys = await cacheKeys({ designId: design.id, step: index, facts, source: 'authored', voice });
	const hit = await readCached(keys);
	if (hit) return { ...hit, cached: true };
	if (!wantGrok) await onMiss();
	const text = authoredNarration(facts);
	const clip = await synthesize(text, voice);
	const record = { step: index, text, source: 'authored', model: null, voice: recordVoice(clip) };
	return { ...(await store(keys, record, clip, voice)), cached: false };
}
