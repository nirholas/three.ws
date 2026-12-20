#!/usr/bin/env node
// Record the Grok takes for the multilingual lip sync film.
//
//   XAI_API_KEY=xai-... node scripts/demos/grok-lipsync-languages/fetch-takes.mjs [--only en,ja]
//
// For every line in data/demos/grok-lipsync-languages/lines.json, asks Grok
// text to speech for the audio and the time each character is spoken
// (with_timestamps), with the same request body the product sends
// (buildXaiTtsBody, api/_lib/xai-tts.js), and saves xAI's answer unchanged as
// takes/<id>.json. The key is yours and so is the bill: $15 per million
// characters, so the nine lines cost about half a cent.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildXaiTtsBody } from '../../../api/_lib/xai-tts.js';
import { XAI_TTS_URL } from '../../../api/_lib/chat-models.js';

const ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const DATA = join(ROOT, 'data/demos/grok-lipsync-languages');
const key = process.env.XAI_API_KEY;
if (!key) {
	console.error('Set XAI_API_KEY to your own xAI key (console.x.ai).');
	process.exit(1);
}
const onlyArg = process.argv.indexOf('--only');
const only = onlyArg >= 0 ? new Set(process.argv[onlyArg + 1].split(',')) : null;

const cfg = JSON.parse(readFileSync(join(DATA, 'lines.json'), 'utf8'));
mkdirSync(join(DATA, 'takes'), { recursive: true });
let chars = 0;
for (const line of cfg.lines) {
	if (only && !only.has(line.id)) continue;
	const body = buildXaiTtsBody({ text: line.text, voiceId: cfg.voice, language: line.language, withTimestamps: true });
	const started = Date.now();
	const res = await fetch(XAI_TTS_URL, {
		method: 'POST',
		headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		console.error(`${line.id}: xAI answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
		process.exit(1);
	}
	const take = await res.json();
	const n = take.audio_timestamps?.graph_chars?.length ?? 0;
	if (!n) {
		console.error(`${line.id}: the answer carried no character timestamps`);
		process.exit(1);
	}
	writeFileSync(join(DATA, 'takes', `${line.id}.json`), JSON.stringify(take));
	chars += line.text.length;
	console.log(`${line.id.padEnd(6)} ${line.language.padEnd(6)} ${Number(take.duration).toFixed(2)} s, ${n} timed characters, ${Date.now() - started} ms`);
}
console.log(`${chars} characters billed, about $${((chars * 15) / 1e6).toFixed(4)}`);
