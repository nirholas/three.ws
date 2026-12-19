#!/usr/bin/env node
// Review a GLB from six angles on this machine, or prove the Grok request
// shape against xAI without a key. Docs: docs/3d-critique.md.
//
//   node scripts/critique-model.mjs <glb_url> [--prompt "..."] [--critic auto|platform-vision|grok] [--frames <dir>]
//     Renders the six views with the platform renderer, asks the critic, and
//     prints the critique as JSON (frames are written to --frames when given).
//
//   node scripts/critique-model.mjs <glb_url> --grok-probe
//     Renders the six views, builds the exact Grok Responses API request the
//     critic sends, and posts it to xAI twice: with no credentials (xAI answers
//     401 unauthenticated:no-credentials) and with a dummy bearer (400
//     invalid-argument "Incorrect API key"). Both prove the endpoint, the auth
//     header and that the body is accepted for parsing, with no key and no spend.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { critiqueModel, buildGrokRequest, XAI_RESPONSES_URL, ALL_VIEWS } from '../api/_lib/model-critique.js';
import { renderTurntable } from '../api/_lib/3d-vision.js';
import { env } from '../api/_lib/env.js';

function arg(name, fallback = null) {
	const i = process.argv.indexOf(name);
	return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const glbUrl = process.argv[2];
if (!glbUrl || !/^https:\/\//.test(glbUrl)) {
	console.error('usage: node scripts/critique-model.mjs <https glb url> [--prompt "..."] [--critic auto|platform-vision|grok] [--frames <dir>] [--grok-probe]');
	process.exit(2);
}
const prompt = arg('--prompt', '');

if (process.argv.includes('--grok-probe')) {
	const { frames } = await renderTurntable({ glbUrl, views: ALL_VIEWS, size: 512 });
	const body = JSON.stringify(buildGrokRequest({ frames, prompt }));
	console.log(`request: POST ${XAI_RESPONSES_URL}, ${frames.length} input_image parts, ${(body.length / 1024).toFixed(0)} KB`);
	for (const [label, headers] of [
		['no credentials', {}],
		['dummy bearer', { authorization: 'Bearer xai-dummy-critique-probe' }],
	]) {
		const res = await fetch(XAI_RESPONSES_URL, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
		console.log(`${label}: HTTP ${res.status} ${await res.text()}`);
	}
	process.exit(0);
}

const started = Date.now();
// An operator run on this machine is internal use, so it may use the platform
// key when one is set (users never do; see api/_lib/critique-grok-key.js).
const out = await critiqueModel({ glbUrl, prompt, critic: arg('--critic', 'auto'), base: arg('--base', 'https://three.ws'), deps: { grokKey: env.GROK_API_KEY || null } });
const dir = arg('--frames');
if (dir) {
	mkdirSync(dir, { recursive: true });
	for (const f of out.frames) writeFileSync(join(dir, `${f.view}.png`), f.png);
}
const { frames, ...rest } = out;
console.log(JSON.stringify({ ...rest, frames: frames.map((f) => ({ view: f.view, bytes: f.png.length })), ms: Date.now() - started }, null, 2));
process.exit(0);
