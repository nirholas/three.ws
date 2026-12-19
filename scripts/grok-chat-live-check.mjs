#!/usr/bin/env node
// Internal live check of the Grok chat surface on a real xAI key: every model
// in GROK_MODELS answers on the API it is catalogued for, streaming carries a
// usage chunk, tool calls come back well formed, llmComplete's Grok rung
// answers, and our price table (xai-pricing.js) matches the cost xAI reports
// in cost_in_usd_ticks for each call.
//
// Internal only. Run it on a devbox with the key in the environment
// (GROK_API_KEY or XAI_API_KEY); never on staging or production. The key is
// only sent to api.x.ai and never printed. A full run costs about $0.05.
//
// Usage:
//   node scripts/grok-chat-live-check.mjs              # table, exit 1 on any failure
//   node scripts/grok-chat-live-check.mjs --json       # machine-readable rows
//   node scripts/grok-chat-live-check.mjs --cap=0.25   # stop past this many USD (default 0.5)
//   XAI_SPEND_LOG=~/.config/xai/spend-log.tsv node ...  # append each call's cost
//
// Prompts are ordinary questions with checkable answers, not "reply with
// exactly X": grok-4.6 refuses exact-phrase prompts (measured 2026-12-19).

import { appendFileSync } from 'node:fs';
import { GROK_MODELS, XAI_API_BASE, XAI_CHAT_COMPLETIONS_URL } from '../api/_lib/chat-models.js';
import { priceTableCostMicro } from '../api/_lib/xai-pricing.js';
import { llmComplete, providerChain } from '../api/_lib/llm.js';

const argv = process.argv.slice(2);
const AS_JSON = argv.includes('--json');
const CAP_USD = Number((argv.find((a) => a.startsWith('--cap=')) || '--cap=0.5').split('=')[1]);
const KEY = process.env.GROK_API_KEY || process.env.XAI_API_KEY || '';
const SPEND_LOG = process.env.XAI_SPEND_LOG || '';
const TIMEOUT_MS = 180_000;

if (!KEY) {
	console.error('No GROK_API_KEY or XAI_API_KEY in the environment. Internal devbox runs only.');
	process.exit(2);
}

const QUESTION = { q: 'What is the capital of Portugal? Answer with one word.', ok: /lisbon/i };
let spentMicro = 0;
const rows = [];

function book(micro, note) {
	spentMicro += micro || 0;
	if (SPEND_LOG) appendFileSync(SPEND_LOG, `${new Date().toISOString()}\tgrok-chat-live-check\t${((micro || 0) / 1e6).toFixed(6)}\t${note}\n`);
	if (spentMicro / 1e6 > CAP_USD) throw new Error(`spend cap $${CAP_USD} reached`);
}

/** xAI chat usage → the shape priceTableCostMicro takes. */
function chatUsage(u = {}) {
	return {
		inputTokens: u.prompt_tokens ?? 0,
		cachedTokens: u.prompt_tokens_details?.cached_tokens ?? 0,
		outputTokens: u.completion_tokens ?? 0,
		reasoningTokens: u.completion_tokens_details?.reasoning_tokens ?? 0,
	};
}
/** xAI Responses usage → the same shape. */
function responsesUsage(u = {}) {
	return {
		inputTokens: u.input_tokens ?? 0,
		cachedTokens: u.input_tokens_details?.cached_tokens ?? 0,
		outputTokens: (u.output_tokens ?? 0) - (u.output_tokens_details?.reasoning_tokens ?? 0),
		reasoningTokens: u.output_tokens_details?.reasoning_tokens ?? 0,
	};
}
function cost(model, usage, ticks) {
	const reported = ticks != null ? Math.round(ticks / 10_000) : null;
	const ours = priceTableCostMicro(model, usage);
	return { reported, ours, delta: reported != null && ours != null ? ours - reported : null };
}
async function post(url, body) {
	const t0 = Date.now();
	const res = await fetch(url, {
		method: 'POST',
		headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
		body: JSON.stringify(body),
		signal: AbortSignal.timeout(TIMEOUT_MS),
	});
	return { res, ms: Date.now() - t0 };
}

async function answer(m) {
	if (m.chatCompletions) {
		const { res, ms } = await post(XAI_CHAT_COMPLETIONS_URL, { model: m.id, max_tokens: 1500, messages: [{ role: 'user', content: QUESTION.q }] });
		const j = await res.json().catch(() => ({}));
		const text = j.choices?.[0]?.message?.content ?? '';
		const c = cost(m.id, chatUsage(j.usage), j.usage?.cost_in_usd_ticks);
		book(c.reported ?? c.ours, `answer ${m.id}`);
		return { test: 'answer', api: 'chat', model: m.id, http: res.status, ms, ok: res.ok && QUESTION.ok.test(text), text, ...c, error: res.ok ? null : JSON.stringify(j).slice(0, 200) };
	}
	const { res, ms } = await post(`${XAI_API_BASE}/responses`, { model: m.id, input: QUESTION.q, max_output_tokens: 3000 });
	const j = await res.json().catch(() => ({}));
	const text = (j.output || []).flatMap((o) => o.content || []).map((c) => c.text).filter(Boolean).join(' ');
	const c = cost(m.id, responsesUsage(j.usage), j.usage?.cost_in_usd_ticks);
	book(c.reported ?? c.ours, `answer ${m.id} (responses)`);
	return { test: 'answer', api: 'responses', model: m.id, http: res.status, ms, ok: res.ok && QUESTION.ok.test(text), text, ...c, error: res.ok ? null : JSON.stringify(j).slice(0, 200) };
}

async function stream(model) {
	const { res, ms } = await post(XAI_CHAT_COMPLETIONS_URL, { model, stream: true, stream_options: { include_usage: true }, max_tokens: 1500, messages: [{ role: 'user', content: 'Count from 1 to 5, comma separated.' }] });
	let text = '', chunks = 0, usage = null, buf = '';
	const dec = new TextDecoder();
	for await (const part of res.body) {
		buf += dec.decode(part, { stream: true });
		let i;
		while ((i = buf.indexOf('\n')) >= 0) {
			const line = buf.slice(0, i).trim();
			buf = buf.slice(i + 1);
			if (!line.startsWith('data:')) continue;
			const d = line.slice(5).trim();
			if (d === '[DONE]') continue;
			const j = JSON.parse(d);
			chunks++;
			text += j.choices?.[0]?.delta?.content ?? '';
			if (j.usage) usage = j.usage;
		}
	}
	const c = cost(model, chatUsage(usage ?? {}), usage?.cost_in_usd_ticks);
	book(c.reported ?? c.ours, `stream ${model}`);
	return { test: 'stream', api: 'chat', model, http: res.status, ms, ok: res.ok && chunks > 1 && /1\D+2\D+3\D+4\D+5/.test(text) && !!usage, text: `${chunks} chunks: ${text}`, ...c };
}

async function toolCall(model) {
	const tools = [{ type: 'function', function: { name: 'get_weather', description: 'Weather for a city', parameters: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } } }];
	const { res, ms } = await post(XAI_CHAT_COMPLETIONS_URL, { model, max_tokens: 1500, tools, tool_choice: 'auto', messages: [{ role: 'user', content: 'What is the weather in Lisbon? Use the tool.' }] });
	const j = await res.json().catch(() => ({}));
	const call = j.choices?.[0]?.message?.tool_calls?.[0];
	let args = null;
	try { args = JSON.parse(call?.function?.arguments ?? 'null'); } catch { /* malformed arguments fail the row */ }
	const c = cost(model, chatUsage(j.usage), j.usage?.cost_in_usd_ticks);
	book(c.reported ?? c.ours, `tools ${model}`);
	return { test: 'tool', api: 'chat', model, http: res.status, ms, ok: call?.function?.name === 'get_weather' && /lisbon/i.test(args?.city ?? ''), text: JSON.stringify(args), ...c };
}

async function platformRung(model) {
	const chain = providerChain({ grokKey: KEY, grokModel: model }).filter((p) => p.name === 'grok');
	const t0 = Date.now();
	let r = null, error = null;
	try {
		r = await llmComplete({ system: 'Be terse.', user: QUESTION.q, maxTokens: 1500, grokKey: KEY, grokModel: model, chain, timeoutMs: 60_000 });
	} catch (e) { error = String(e?.message || e).slice(0, 200); }
	// llmComplete does not hand back xAI's cost; book the table price of a short
	// reasoning answer as an upper bound.
	book(20_000, `llmComplete ${model} (estimate)`);
	return { test: 'llmComplete', api: 'chat', model, ms: Date.now() - t0, ok: chain.length === 1 && QUESTION.ok.test(r?.text ?? ''), text: r?.text ?? '', reported: null, ours: null, delta: null, error };
}

try {
	for (const m of GROK_MODELS) rows.push(await answer(m));
	rows.push(await stream(GROK_MODELS[0].id));
	for (const model of [...new Set([GROK_MODELS[0].id, 'grok-4.3'])]) rows.push(await toolCall(model));
	rows.push(await platformRung(GROK_MODELS[0].id));
} catch (e) {
	rows.push({ test: 'run', ok: false, error: String(e?.message || e) });
}

const failed = rows.filter((r) => !r.ok);
const priceDrift = rows.filter((r) => r.delta != null && r.delta !== 0);
if (AS_JSON) {
	process.stdout.write(JSON.stringify({ rows, spentUsd: spentMicro / 1e6, failed: failed.length, priceDrift: priceDrift.length }, null, 2) + '\n');
} else {
	for (const r of rows) {
		const price = r.reported != null ? `xai $${(r.reported / 1e6).toFixed(5)} ours $${(r.ours / 1e6).toFixed(5)}` : '';
		console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.test.padEnd(11)} ${(r.model ?? '').padEnd(28)} ${String(r.ms ?? '').padStart(6)}ms  ${price}  ${String(r.text ?? r.error ?? '').replace(/\s+/g, ' ').slice(0, 50)}`);
	}
	console.log(`\n${rows.length - failed.length}/${rows.length} passed, ${priceDrift.length} price mismatches, spent about $${(spentMicro / 1e6).toFixed(4)}`);
}
process.exit(failed.length || priceDrift.length ? 1 : 0);
