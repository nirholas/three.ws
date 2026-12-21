// Grok on /anatomy, on the visitor's own xAI key.
//
// Two things run here: Grok writes a whole machine (the same system prompt the
// server's writer sends, from api/_lib/anatomy/guide.js), and Grok answers
// questions about the machine on screen, naming the parts it talks about so
// the explorer can frame them.
//
// Bring your own key. Every call goes from the browser straight to api.x.ai
// (xAI answers cross-origin requests from any site), so the key never reaches
// a three.ws server and the platform's own xAI key is never used. The key is
// stored under the same name /video-to-motion uses, so a visitor pastes it once.

import { GROK_FAST_MODEL } from '../../api/_lib/chat-models.js';

export const XAI_BASE = 'https://api.x.ai/v1';

// Measured 2026-12-20 on "A V8 engine": grok-4.20 non-reasoning streamed its
// first token in 1.8 s and wrote a valid 40-part machine in 41 s for $0.03,
// so parts start landing on the stage almost at once.
export const WRITER_MODEL = GROK_FAST_MODEL;
export const ASK_MODEL = GROK_FAST_MODEL;

const KEY_NAME = 'twx_xai_byok';
const TICKS_PER_USD = 1e10;
const WRITER_MAX_TOKENS = 16_000;
const ASK_MAX_TOKENS = 900;
// No first token inside this window means xAI is stuck; the visitor can retry.
const FIRST_TOKEN_MS = 45_000;

// ---------------------------------------------------------------------------
// The visitor's key
// ---------------------------------------------------------------------------

/** A pasted key that looks like an xAI key, or '' when it does not. */
export function normalizeKey(raw) {
	const key = String(raw ?? '').trim();
	return /^xai-[A-Za-z0-9_-]{20,}$/.test(key) ? key : '';
}

/** The saved key: kept for this tab by default, on this device when remembered. */
export function loadKey(storage = globalThis) {
	try {
		const remembered = normalizeKey(storage.localStorage?.getItem(KEY_NAME));
		if (remembered) return { key: remembered, remembered: true };
		return { key: normalizeKey(storage.sessionStorage?.getItem(KEY_NAME)), remembered: false };
	} catch {
		return { key: '', remembered: false };
	}
}

export function saveKey(key, remember, storage = globalThis) {
	try {
		storage.sessionStorage?.removeItem(KEY_NAME);
		storage.localStorage?.removeItem(KEY_NAME);
		if (key) (remember ? storage.localStorage : storage.sessionStorage)?.setItem(KEY_NAME, key);
	} catch {
		// Private browsing can refuse storage; the key still works for this page view.
	}
}

export function forgetKey(storage = globalThis) {
	saveKey('', false, storage);
}

/** The charge xAI reported for a call, in USD, or null. */
export function costOf(usage) {
	const ticks = Number(usage?.cost_in_usd_ticks);
	return Number.isFinite(ticks) && ticks >= 0 ? ticks / TICKS_PER_USD : null;
}

export function formatUsd(usd) {
	if (!Number.isFinite(usd)) return '';
	if (usd < 0.01) return 'under 1 cent';
	return `$${usd.toFixed(2)}`;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class GrokError extends Error {
	/** @param {'key'|'credits'|'rate_limited'|'refused'|'unreachable'|'failed'|'timeout'} code */
	constructor(code, message, extra = {}) {
		super(message);
		this.name = 'GrokError';
		this.code = code;
		Object.assign(this, extra);
	}
}

export async function errorOf(res) {
	let message = '';
	try {
		const body = await res.json();
		message = String(body?.error?.message ?? body?.error ?? body?.message ?? body?.code ?? '');
	} catch {
		message = '';
	}
	const detail = message.slice(0, 240);
	if (res.status === 402 || /credit|balance|billing|spending limit|quota/i.test(message)) {
		return new GrokError('credits', 'Your xAI account is out of credits or over its spending limit. Add credits at console.x.ai, then try again.', { status: res.status, detail });
	}
	if (res.status === 401 || res.status === 403 || (res.status === 400 && /api key|incorrect key|authoriz/i.test(message))) {
		return new GrokError('key', 'xAI did not accept that API key. Check it at console.x.ai and paste it again.', { status: res.status, detail });
	}
	if (res.status === 429) return new GrokError('rate_limited', 'xAI is limiting requests on your key right now. Wait a minute and try again.', { status: res.status, detail });
	if ((res.status === 400 || res.status === 422) && /moderat|policy|safety|not allowed|prohibited|refus/i.test(message)) {
		return new GrokError('refused', 'Grok would not answer that. Try asking differently.', { status: res.status, detail });
	}
	return new GrokError('failed', `xAI could not answer right now (${res.status}).${detail ? ` It said: ${detail}` : ''}`, { status: res.status, detail });
}

// ---------------------------------------------------------------------------
// Streaming chat completions
// ---------------------------------------------------------------------------

/**
 * Stream one chat completion from xAI.
 * onText(full) gets the whole answer so far after every delta.
 * Resolves { text, usage, finish, model }.
 */
export async function streamChat({ key, model, messages, maxTokens, temperature = 0.4, onText = () => {}, signal, fetchImpl = globalThis.fetch }) {
	const ctrl = new AbortController();
	const relay = () => ctrl.abort();
	signal?.addEventListener('abort', relay, { once: true });
	let timedOut = false;
	let firstTimer = setTimeout(() => {
		timedOut = true;
		ctrl.abort();
	}, FIRST_TOKEN_MS);
	try {
		let res;
		try {
			res = await fetchImpl(`${XAI_BASE}/chat/completions`, {
				method: 'POST',
				headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
				body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature, stream: true, stream_options: { include_usage: true } }),
				signal: ctrl.signal,
			});
		} catch (err) {
			if (timedOut) throw new GrokError('timeout', 'Grok did not start answering. Try again.');
			if (err?.name === 'AbortError') throw err;
			throw new GrokError('unreachable', 'Could not reach xAI from this browser. Check your connection, or turn off an extension that blocks api.x.ai, and try again.');
		}
		if (!res.ok) throw await errorOf(res);

		const reader = res.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		let text = '';
		let usage = null;
		let finish = null;
		let answeredModel = model;
		for (;;) {
			let chunk;
			try {
				chunk = await reader.read();
			} catch (err) {
				if (timedOut) throw new GrokError('timeout', 'Grok did not start answering. Try again.');
				if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
				throw new GrokError('unreachable', 'The connection to xAI dropped. Try again.');
			}
			if (chunk.done) break;
			buffer += decoder.decode(chunk.value, { stream: true });
			let idx;
			while ((idx = buffer.indexOf('\n')) !== -1) {
				const line = buffer.slice(0, idx).trim();
				buffer = buffer.slice(idx + 1);
				if (!line.startsWith('data:')) continue;
				const data = line.slice(5).trim();
				if (!data || data === '[DONE]') continue;
				let payload;
				try {
					payload = JSON.parse(data);
				} catch {
					continue;
				}
				if (payload.usage) usage = payload.usage;
				if (payload.model) answeredModel = payload.model;
				const choice = payload.choices?.[0];
				const delta = choice?.delta?.content;
				if (delta) {
					if (firstTimer) {
						clearTimeout(firstTimer);
						firstTimer = 0;
					}
					text += delta;
					onText(text);
				}
				if (choice?.finish_reason) finish = choice.finish_reason;
			}
		}
		return { text, usage, finish, model: answeredModel };
	} finally {
		clearTimeout(firstTimer);
		signal?.removeEventListener('abort', relay);
	}
}

// ---------------------------------------------------------------------------
// Grok writes the machine
// ---------------------------------------------------------------------------

/**
 * Grok writes a whole machine spec, streaming. The guide is loaded on demand
 * so the page does not ship it to visitors who never pick Grok.
 * Resolves { text, usage, finish, model }.
 */
export async function writeMachine({ key, prompt, model = WRITER_MODEL, onText, signal, fetchImpl, repair = null }) {
	const { systemPrompt, machineRequest, OUTPUT_RULES } = await import('../../api/_lib/anatomy/guide.js');
	const messages = [
		{ role: 'system', content: systemPrompt() },
		{ role: 'user', content: machineRequest(prompt) },
	];
	if (repair) {
		messages.push({ role: 'assistant', content: repair.text.slice(0, 60_000) || '{}' });
		messages.push({ role: 'user', content: `${repair.instruction}\n\n${OUTPUT_RULES}` });
	}
	return streamChat({ key, model, messages, maxTokens: WRITER_MAX_TOKENS, onText, signal, fetchImpl });
}

// ---------------------------------------------------------------------------
// Ask Grok about the machine on screen
// ---------------------------------------------------------------------------

const clip = (s, n) => {
	const t = String(s ?? '').replace(/\s+/g, ' ').trim();
	return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** The machine as Grok reads it: every part, effect, flow and tour step with its id. */
export function machineContext(spec) {
	const lines = [`Machine: ${spec.title}${spec.subtitle ? `. ${spec.subtitle}` : ''}`];
	if (spec.summary) lines.push(`Summary: ${clip(spec.summary, 600)}`);
	lines.push('', 'Parts (id | name | group | parent | what it is):');
	for (const p of spec.parts || []) {
		const moving = p.motion?.length ? ` [moves: ${p.motion.map((m) => m.type).join(', ')}]` : '';
		lines.push(`- ${p.id} | ${p.name || p.id} | ${p.group || ''} | ${p.parent || ''} | ${clip(p.description, 220)}${moving}`);
	}
	if (spec.effects?.length) {
		lines.push('', 'Effects (id | type | name):');
		for (const e of spec.effects) lines.push(`- ${e.id} | ${e.type} | ${e.name || ''}`);
	}
	if (spec.flows?.length) {
		lines.push('', 'Flows (id | name):');
		for (const f of spec.flows) lines.push(`- ${f.id} | ${f.name || ''}`);
	}
	if (spec.steps?.length) {
		lines.push('', 'Tour steps:');
		spec.steps.forEach((s, i) => lines.push(`${i + 1}. ${s.title}: ${clip(s.body, 200)}`));
	}
	return lines.join('\n');
}

export function askSystemPrompt(spec) {
	return [
		'You are Grok, explaining a machine to someone looking at an interactive 3D cutaway of it on three.ws. They can rotate it, explode it and click parts. When you answer, the viewer frames and highlights the parts you name and fades the rest, so your answer and the picture work together.',
		'Answer in plain words for a curious, smart reader who is not an engineer. Be concrete, use real numbers when you know them, and keep it to 2 to 5 short sentences unless they ask for more. Refer to parts by their names as listed. Never use the em dash or en dash characters. No markdown headings or bullet lists.',
		'After your answer, on its own final line, write SHOW: followed by the ids (from the lists below, exactly as written, comma separated, at most 8) of the parts, effects or flows that the answer is about, in the order to look at them. Write SHOW: all when the whole machine is the answer. Always end with the SHOW line.',
		'If the question is about something the model does not include, say so briefly, explain it anyway, and SHOW the nearest related parts.',
		'',
		machineContext(spec),
	].join('\n');
}

const SHOW_RE = /\n?\s*SHOW:\s*([^\n]*)\s*$/i;

/**
 * Split a (possibly partial) answer into what the visitor reads and the ids to
 * show. While the SHOW line is still arriving, the prose stops before it.
 */
export function parseAnswer(text, spec) {
	const raw = String(text ?? '');
	const cut = raw.search(/\n?\s*SHOW:/i);
	const prose = (cut >= 0 ? raw.slice(0, cut) : raw.replace(/\n?\s*S(H(O(W)?)?)?$/i, '')).trim();
	const m = raw.match(SHOW_RE);
	if (!m) return { prose, ids: null };
	if (/^\s*all\b/i.test(m[1])) return { prose, ids: [] };
	const known = new Set([...(spec?.parts || []), ...(spec?.effects || []), ...(spec?.flows || [])].map((x) => x.id));
	const ids = [...new Set(m[1].split(/[,\s]+/).map((s) => s.trim().replace(/^[`'"]+|[`'".]+$/g, '')).filter((id) => known.has(id)))].slice(0, 8);
	return { prose, ids };
}

/**
 * Ask Grok about the machine. history is [{ role, content }] of earlier turns.
 * onText(prose) streams the readable answer. Resolves { prose, ids, usage, model }.
 */
export async function askAboutMachine({ key, spec, question, history = [], model = ASK_MODEL, onText = () => {}, signal, fetchImpl }) {
	const messages = [{ role: 'system', content: askSystemPrompt(spec) }, ...history.slice(-8), { role: 'user', content: String(question).slice(0, 600) }];
	const result = await streamChat({
		key,
		model,
		messages,
		maxTokens: ASK_MAX_TOKENS,
		temperature: 0.5,
		onText: (text) => onText(parseAnswer(text, spec).prose),
		signal,
		fetchImpl,
	});
	const { prose, ids } = parseAnswer(result.text, spec);
	return { prose, ids, text: result.text, usage: result.usage, model: result.model };
}
