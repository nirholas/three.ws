// CAD Forge program writer: the model ladder that writes build123d.
//
// The platform chain (api/_lib/llm.js) caps every rung at ~12 s so chat fails
// over fast. A complete parametric program is 2-4K tokens of exact Python and
// the models that write it well take 20-120 s, so CAD gets its own ladder, in
// the same shape as api/_lib/x-content/llm.js: strongest first, each rung with
// a timeout sized for code, a 429 retried once after a pause, and the general
// chain as the last rung so a write is never refused while anything answers.
//
// Order was set by a bake-off on 2026-12-16 against the real kernel: one write
// per request, no repairs, six example parts and three objects (a chair, a
// hydrant and a watering can). First-try builds: Qwen4 35B 4 of 5 parts and 2 of
// 3 objects, in 4 to 48 s; MiniMax M3.1 Flash 4 of 5 and 2 of 3; Nemotron 3.5
// Super VL 5 of 6 and 2 of 3 and the fastest, but it misplaces pieces (its chair
// stood on its back). Qwen4's chair and can were the only ones right in shape.
// (Qwen4 and MiniMax each lost one part to a 429.) Not used: Nemotron 3.5
// Lightning (1 of 6), Kimi K3 (retired 2026-10-15, 410), and Kimi K3.1 Pro,
// Step 5 and GLM 5.3 Flash, which were overloaded, timed out or answered nothing.
// All NIM rungs are free on the platform NVIDIA key.

import { llmComplete } from '../llm.js';
import { recordEvent } from '../usage.js';

const NIM_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
// Kilo Code's gateway serves free Nemotron routes with no key (about 200 req/hr
// per IP). The general chain reaches it too, but capped at its 12 s
// per-provider wall, which no model meets for a full program; this rung gives
// the same route a code-sized timeout, so a deployment with no key still
// writes. Only ':free' ids, so it cannot bill. `reasoning.enabled: false`
// keeps the answer in `content`.
const KILO_URL = 'https://api.kilo.ai/api/gateway/chat/completions';
const KILO_WRITER_MODEL = 'nvidia/nemotron-3.5-super-vl:free';
const MAX_TOKENS = 4_000;
const RETRY_PAUSE_MS = 3_000;

export const CAD_WRITER_MODEL_DEFAULT = 'qwen/qwen4-35b-a3b';
const NIM_FALLBACKS = Object.freeze(['minimaxai/minimax-m3.1-flash', 'nvidia/nemotron-3.5-super-vl-120b-a12b']);

export function writerRungs(env = process.env) {
	const rungs = [];
	if (env.NVIDIA_API_KEY) {
		for (const model of new Set([env.CAD_WRITER_MODEL || CAD_WRITER_MODEL_DEFAULT, ...NIM_FALLBACKS])) {
			rungs.push({ name: 'nvidia', url: NIM_URL, key: env.NVIDIA_API_KEY, model, timeoutMs: 90_000 });
		}
	}
	if (env.GROQ_API_KEY) {
		rungs.push({ name: 'groq', url: GROQ_URL, key: env.GROQ_API_KEY, model: 'openai/gpt-oss-120b', timeoutMs: 45_000 });
	}
	rungs.push({ name: 'kilo', url: KILO_URL, key: null, model: KILO_WRITER_MODEL, timeoutMs: 90_000, extraBody: { reasoning: { enabled: false } } });
	return rungs;
}

function isRetryable(status, body) {
	if (status >= 500) return true;
	return status === 429 && !/billing|credit|quota exceeded for|insufficient|not active/i.test(String(body));
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function callRung(rung, { system, user, deadline, fetchImpl, maxTokens }) {
	for (let attempt = 1; attempt <= 2; attempt++) {
		const budget = Math.min(rung.timeoutMs, deadline - Date.now());
		if (budget < 5_000) return { error: 'budget exhausted' };
		const started = Date.now();
		let res;
		try {
			res = await fetchImpl(rung.url, {
				method: 'POST',
				headers: rung.key ? { authorization: `Bearer ${rung.key}`, 'content-type': 'application/json' } : { 'content-type': 'application/json' },
				body: JSON.stringify({
					model: rung.model,
					max_tokens: maxTokens,
					temperature: 0.2,
					messages: [
						{ role: 'system', content: system },
						{ role: 'user', content: user },
					],
					...(rung.name === 'nvidia' ? { chat_template_kwargs: { enable_thinking: false, thinking: false } } : {}),
					...(rung.extraBody || {}),
				}),
				signal: AbortSignal.timeout(Math.floor(budget)),
			});
		} catch (err) {
			return { error: `unreachable: ${err?.message}` };
		}
		if (!res.ok) {
			const body = await res.text().catch(() => '');
			if (attempt === 1 && isRetryable(res.status, body)) {
				await pause(RETRY_PAUSE_MS);
				continue;
			}
			return { error: `${res.status} ${body.slice(0, 160)}` };
		}
		const data = await res.json().catch(() => null);
		const text = data?.choices?.[0]?.message?.content;
		if (typeof text !== 'string' || !text.trim()) return { error: 'empty completion' };
		return {
			text,
			latencyMs: Date.now() - started,
			usage: { input: data?.usage?.prompt_tokens || 0, output: data?.usage?.completion_tokens || 0 },
		};
	}
	return { error: 'retries exhausted' };
}

/**
 * Write (or rewrite) a program. Returns { text, provider, model }. Throws the
 * general chain's error only when every rung, the general chain included, fails.
 * Scene Forge reuses this ladder for three-live scene scripts with its own
 * `tool` (spend-ledger attribution) and a larger `maxTokens`.
 */
export async function writeCad({ system, user, deadline = Date.now() + 180_000, track = {}, fetchImpl = fetch, env = process.env, tool = 'cad-forge', maxTokens = MAX_TOKENS }) {
	const failures = [];
	for (const rung of writerRungs(env)) {
		const out = await callRung(rung, { system, user, deadline, fetchImpl, maxTokens });
		if (out.text) {
			recordEvent({
				kind: 'llm',
				provider: rung.name,
				model: rung.model,
				inputTokens: out.usage.input,
				outputTokens: out.usage.output,
				costMicroUsd: 0,
				latencyMs: out.latencyMs,
				userId: track.userId ?? null,
				tool,
			});
			return { text: out.text, provider: rung.name, model: rung.model };
		}
		failures.push(`${rung.model}: ${out.error}`);
	}
	if (failures.length) console.warn(`[${tool}-writer] ladder exhausted, using the general chain:`, failures.join(' | '));
	const remaining = deadline - Date.now();
	const completion = await llmComplete({
		system,
		user,
		maxTokens,
		timeoutMs: Math.max(20_000, remaining),
		track: { tool, ...track },
	});
	return { text: completion?.text || '', provider: completion?.provider || null, model: completion?.model || null };
}
