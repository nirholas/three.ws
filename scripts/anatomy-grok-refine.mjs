#!/usr/bin/env node
// Internal: Grok revises its own Anatomy spec after seeing screenshots of it.
//   node scripts/anatomy-grok-refine.mjs --model grok-4.7 --effort low --request req.txt --draft draft.json \
//     --notes notes.txt --shots a.png,b.png --out dir --tag name
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { systemPrompt, parseSpecText } from '../api/_lib/anatomy/service.js';
import { specStats } from '../src/anatomy/spec.js';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const model = arg('model', 'grok-4.7');
const effort = arg('effort', '');
const out = arg('out', '.');
const tag = arg('tag', 'refined');
const key = process.env.XAI_API_KEY;
if (!key) throw new Error('XAI_API_KEY missing');

const request = readFileSync(arg('request'), 'utf8');
const draft = readFileSync(arg('draft'), 'utf8');
const notes = readFileSync(arg('notes'), 'utf8');
const shots = (arg('shots', '') || '').split(',').filter(Boolean);

const images = shots.map((p) => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${readFileSync(p).toString('base64')}`, detail: 'high' } }));
const body = {
	model, stream: true, max_tokens: 60000, temperature: 0.4,
	stream_options: { include_usage: true },
	messages: [
		{ role: 'system', content: systemPrompt() },
		{ role: 'user', content: `Build this machine: ${request}` },
		{ role: 'assistant', content: draft },
		{ role: 'user', content: [
			{ type: 'text', text: `Here is how your spec renders on three.ws (screenshots: ${shots.map((p) => p.split('/').pop()).join(', ')}). Review it as an art director and an engineer, then return the complete revised spec. Keep everything that is accurate and good, fix every issue below, and return only the JSON object.\n\n${notes}` },
			...images,
		] },
	],
};
if (effort) body.reasoning_effort = effort;
const t0 = Date.now();
const res = await fetch('https://api.x.ai/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
if (!res.ok) { console.error(res.status, await res.text()); process.exit(1); }
let text = '', usage = null, buf = '', finish = null;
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
		if (c?.delta?.content) text += c.delta.content;
		if (c?.finish_reason) finish = c.finish_reason;
	}
}
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/${tag}.txt`, text);
let result;
try {
	const p = parseSpecText(text);
	writeFileSync(`${out}/${tag}.json`, JSON.stringify(p.spec));
	result = { ok: true, stats: specStats(p.spec), warnings: p.warnings.length, firstWarnings: p.warnings.slice(0, 4) };
} catch (e) { result = { ok: false, error: e.message }; }
const usd = usage?.cost_in_usd_ticks ? usage.cost_in_usd_ticks / 1e10 : null;
console.log(JSON.stringify({ model, effort, tag, totalMs: Date.now() - t0, finish, usd, usage: { in: usage?.prompt_tokens, out: usage?.completion_tokens, reasoning: usage?.completion_tokens_details?.reasoning_tokens }, ...result }));
