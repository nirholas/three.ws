#!/usr/bin/env node
// Internal: compare Grok models as the Anatomy spec writer. Reads XAI_API_KEY
// from the environment (internal key only, localhost), never stores it.
//   node scripts/anatomy-grok-bakeoff.mjs --model grok-4.7 --effort low --prompt "..." --out dir [--max 60000] [--tag name]
import { writeFileSync, mkdirSync } from 'node:fs';
import { systemPrompt, parseSpecText } from '../api/_lib/anatomy/service.js';
import { specStats } from '../src/anatomy/spec.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const model = arg('model', 'grok-4.7');
const effort = arg('effort', '');
const prompt = arg('prompt', 'A V8 engine: pistons, crankshaft, cams and valves in time');
const out = arg('out', '.');
const key = process.env.XAI_API_KEY;
if (!key) throw new Error('XAI_API_KEY missing');

const body = {
	model, stream: true, max_tokens: Number(arg("max", 16000)), temperature: 0.4,
	stream_options: { include_usage: true },
	messages: [
		{ role: 'system', content: systemPrompt() },
		{ role: 'user', content: `Build this machine: ${prompt}\n\nIf the request names a specific real machine, model it on that machine. If it is vague, choose the most iconic real example and say which in the subtitle.` },
	],
};
if (effort) body.reasoning_effort = effort;
const t0 = Date.now();
const res = await fetch('https://api.x.ai/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
if (!res.ok) { console.error(res.status, await res.text()); process.exit(1); }
let text = '', usage = null, first = 0, buf = '', finish = null;
const dec = new TextDecoder();
for await (const chunk of res.body) {
	buf += dec.decode(chunk, { stream: true });
	let i;
	while ((i = buf.indexOf('\n')) >= 0) {
		const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
		if (!line.startsWith('data:')) continue;
		const d = line.slice(5).trim(); if (d === '[DONE]') continue;
		const j = JSON.parse(d);
		if (j.usage) usage = j.usage;
		const c = j.choices?.[0];
		if (c?.delta?.content) { if (!first) first = Date.now() - t0; text += c.delta.content; }
		if (c?.finish_reason) finish = c.finish_reason;
	}
}
const total = Date.now() - t0;
mkdirSync(out, { recursive: true });
const tag = arg('tag','') || `${model}${effort ? '-' + effort : ''}-${prompt.slice(0, 20).replace(/\W+/g, '_')}`;
writeFileSync(`${out}/${tag}.txt`, text);
let result;
try {
	const p = parseSpecText(text);
	writeFileSync(`${out}/${tag}.json`, JSON.stringify(p.spec));
	result = { ok: true, salvaged: p.salvaged, stats: specStats(p.spec), warnings: p.warnings.length, firstWarnings: p.warnings.slice(0, 4) };
} catch (e) { result = { ok: false, error: e.message }; }
const usd = usage?.cost_in_usd_ticks ? usage.cost_in_usd_ticks / 1e10 : null;
console.log(JSON.stringify({ model, effort, prompt, firstTokenMs: first, totalMs: total, finish, chars: text.length, usage: { in: usage?.prompt_tokens, out: usage?.completion_tokens, reasoning: usage?.completion_tokens_details?.reasoning_tokens }, usd, ...result }));
