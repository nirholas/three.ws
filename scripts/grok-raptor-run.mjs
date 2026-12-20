#!/usr/bin/env node
// Grok builds a Raptor engine in three.js and checks its own work with the
// three.ws 3D Toolkit. Recorded for the X demo in marketing/grok-raptor/.
//
// Nothing is scripted. Grok (xAI Responses API) gets one plain prompt, a file
// tool confined to the stage folder, and the 3D Toolkit's MCP tools (its own
// server, run here on 127.0.0.1). It writes marketing/grok-raptor/stage/scene.js,
// looks at the page through screenshot_scene, decides what is wrong, and fixes
// it, round after round. Every screenshot Grok takes is saved with the exact
// scene.js it was looking at, so the video can show round 1 against the last.
//
// Usage (key loaded from its file, never on the command line; localhost only):
//   set -a; . ~/.config/xai/env; set +a
//   TOOLKIT_CLI=<path to @three-ws/3d-toolkit dist/cli.js> \
//   node scripts/grok-raptor-run.mjs [--model grok-4.7] [--effort medium] [--budget 6] [--max-steps 90] [--rounds 6]
//   node scripts/grok-raptor-run.mjs --dry     # stage + toolkit check, one screenshot, no xAI calls
//
// Writes marketing/grok-raptor/run/transcript.json and run/rounds/NN.png + NN-scene.js.
// Spends xAI credit (logged per call in the transcript).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Agent, fetch as undiciFetch } from 'undici';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const MODEL = arg('--model', 'grok-4.7');
const BUDGET = Number(arg('--budget', '6'));
const MAX_STEPS = Number(arg('--max-steps', '90'));
const ROUNDS = Number(arg('--rounds', '6'));
// --dry: start the stage and the toolkit, take one screenshot, spend nothing.
const DRY = process.argv.includes('--dry');
// Reasoning effort for grok-4.x (low | medium | high); unset leaves the model default.
const EFFORT = arg('--effort', '');
const STAGE_PORT = Number(arg('--stage-port', '5199'));
const MCP_PORT = Number(arg('--mcp-port', '8799'));
const stage = path.join(repo, 'marketing/grok-raptor/stage');
const out = path.join(repo, 'marketing/grok-raptor/run');
const XAI_KEY = process.env.XAI_API_KEY || process.env.XAI_INTERNAL_KEY;
const TOOLKIT_CLI = process.env.TOOLKIT_CLI;
if (!XAI_KEY && !DRY) {
	console.error('XAI_API_KEY is not set (load it from its env file).');
	process.exit(2);
}
if (!TOOLKIT_CLI || !fs.existsSync(TOOLKIT_CLI)) {
	console.error('TOOLKIT_CLI must point at the 3D Toolkit dist/cli.js (npm i @three-ws/3d-toolkit, or a local build).');
	process.exit(2);
}
const toolkitRoot = path.resolve(path.dirname(TOOLKIT_CLI), '..');

// three.js for the stage page: this checkout's, else the main checkout's.
const threeDir = [path.join(repo, 'node_modules/three'), path.join(repo, '../three.ws/node_modules/three')].find((d) => fs.existsSync(path.join(d, 'build/three.module.js')));
if (!threeDir) {
	console.error('three.js not found in node_modules.');
	process.exit(2);
}

const PRICES = { 'grok-4.7': [2, 0.5, 6], 'grok-4.6': [2, 0.5, 6], 'grok-4.5': [2, 0.3, 6], 'grok-4.3': [1.25, 0.2, 2.5] };

const STAGE_URL = `http://127.0.0.1:${STAGE_PORT}/`;

const PROMPT = `Build a SpaceX Raptor 3 rocket engine in three.js, in scene.js. Make it the best three.js Raptor anyone has seen: someone who knows the engine should recognize it at a glance.

The stage page (index.html, already written, do not edit it) owns the renderer, camera and controls and calls scene.js's default export. Read scene.js first: it documents the contract.

What to build:
- A Raptor 3 at real scale in metres, standing upright with the nozzle exit pointing down (-Y) and the gimbal mount on top. Raptor 3 is the clean one: most plumbing, wiring and sensors are integrated into the structure, so it looks sculpted rather than covered in pipes. Use what you know about its layout: the large bell nozzle (regeneratively cooled upper section, radiatively cooled lower section), the combustion chamber and throat, the powerhead with its two turbopumps and preburners, the main valves and manifolds, the thrust structure and gimbal block on top.
- Everything procedural: LatheGeometry with a real bell contour, TubeGeometry for the few visible lines, and so on. No external files, no network, no textures you cannot generate in code.
- Physically based materials (MeshPhysicalMaterial or MeshStandardMaterial) lit by an environment map (PMREMGenerator with RoomEnvironment from 'three/addons/environments/RoomEnvironment.js') plus a key light with soft shadows. Make the metals read as metals: heat-tinted Inconel on the nozzle, machined finishes on the powerhead.
- update(t, dt): a slow gimbal sweep of a few degrees, and a methalox exhaust plume below the nozzle (blue-violet core, Mach diamonds, additive blending) that never hides the nozzle itself.
- setExplode(k): an exploded view. At k=1 the major subassemblies (gimbal block, powerhead, turbopumps, combustion chamber, nozzle) separate cleanly along sensible axes; k=0 is assembled.

How to work, in rounds:
1. Write or edit scene.js.
2. Look at it with screenshot_scene: ${STAGE_URL}?view=hero&t=2 and ${STAGE_URL}?view=side&explode=1&t=2 (viewport 1280x800). Fix any console or page error first.
3. Name the three biggest ways it differs from a real Raptor 3 or from a professional product render, then fix them in the next round.
Do at least ${ROUNDS} rounds. Every round must change scene.js and take a fresh screenshot. When the hero view would hold up next to a real photo, stop and reply with one line per round saying what you changed.`;

function systemPrompt() {
	const skillsDir = path.join(toolkitRoot, 'skills');
	const skills = fs.existsSync(skillsDir)
		? fs.readdirSync(skillsDir).map((s) => fs.readFileSync(path.join(skillsDir, s, 'SKILL.md'), 'utf8').trim())
		: [];
	return [
		'You are a senior three.js engineer and 3D artist working in a small web project. File paths are relative to the project root.',
		`The page is served at ${STAGE_URL}. The three.ws 3D Toolkit MCP server is connected (screenshot_scene shows you the live page with console errors and render stats). You also have list_dir, read_file, search_replace and write_file for the project files.`,
		'Work until the task is done.',
		'',
		'# Skills',
		...skills,
	].join('\n\n');
}

// ---------- project file tools (confined to the stage, index.html read-only) ----------
function inStage(p) {
	const abs = path.resolve(stage, p || '.');
	if (abs !== stage && !abs.startsWith(stage + path.sep)) throw new Error(`"${p}" is outside the project; the project root is "." (index.html, scene.js)`);
	return abs;
}
const FILE_TOOLS = [
	{ type: 'function', name: 'list_dir', description: 'List a directory in the project.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
	{ type: 'function', name: 'read_file', description: 'Read a text file in the project.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
	{ type: 'function', name: 'search_replace', description: 'Replace one exact, unique occurrence of old_string with new_string in a project file.', parameters: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' } }, required: ['path', 'old_string', 'new_string'] } },
	{ type: 'function', name: 'write_file', description: 'Write a whole text file in the project.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
];
function fileTool(name, a) {
	const p = inStage(a.path);
	if ((name === 'write_file' || name === 'search_replace') && path.basename(p) === 'index.html') throw new Error('index.html is the stage; edit scene.js');
	if (name === 'list_dir') return fs.readdirSync(p, { withFileTypes: true }).map((d) => (d.isDirectory() ? d.name + '/' : `${d.name} (${fs.statSync(path.join(p, d.name)).size} bytes)`)).join('\n');
	if (name === 'read_file') {
		const s = fs.readFileSync(p, 'utf8');
		return s.length > 60000 ? s.slice(0, 60000) + '\n[truncated]' : s;
	}
	if (name === 'search_replace') {
		const s = fs.readFileSync(p, 'utf8');
		const n = s.split(a.old_string).length - 1;
		if (n !== 1) throw new Error(`old_string found ${n} times; it must be found exactly once`);
		fs.writeFileSync(p, s.replace(a.old_string, () => a.new_string));
		return 'replaced';
	}
	if (name === 'write_file') {
		fs.writeFileSync(p, a.content);
		return `wrote ${Buffer.byteLength(a.content)} bytes`;
	}
	throw new Error(`no tool ${name}`);
}

// ---------- stage server (stage folder + /three/) ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm' };
function serveStage() {
	const server = http.createServer((req, res) => {
		const u = new URL(req.url, STAGE_URL);
		let file;
		if (u.pathname.startsWith('/three/')) file = path.join(threeDir, u.pathname.slice('/three/'.length));
		else file = path.join(stage, u.pathname === '/' ? 'index.html' : u.pathname.slice(1));
		const base = u.pathname.startsWith('/three/') ? threeDir : stage;
		if (!path.resolve(file).startsWith(base) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
			res.writeHead(404).end('not found');
			return;
		}
		res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise((resolve) => server.listen(STAGE_PORT, '127.0.0.1', () => resolve(server)));
}

// ---------- xAI ----------
const spend = { usd: 0, calls: [] };
// A whole engine file is one long generation: Node's default 5 minute header
// timeout would drop the connection while Grok is still writing it.
const xaiDispatcher = new Agent({ headersTimeout: 20 * 60_000, bodyTimeout: 20 * 60_000 });
// Streamed, so a long generation (a whole engine file, or long reasoning) can
// never hit a response timeout, and the log shows it is still moving.
async function respond(body) {
	if (spend.usd >= BUDGET) throw new Error(`budget reached ($${spend.usd.toFixed(3)})`);
	for (let attempt = 0; ; attempt++) {
		const r = await undiciFetch('https://api.x.ai/v1/responses', {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${XAI_KEY}` },
			body: JSON.stringify({ model: MODEL, stream: true, ...(EFFORT ? { reasoning: { effort: EFFORT } } : {}), ...body }),
			dispatcher: xaiDispatcher,
		});
		if ((r.status === 429 || r.status >= 500) && attempt < 4) {
			await sleep(2000 * 2 ** attempt);
			continue;
		}
		if (!r.ok) throw new Error(`xAI HTTP ${r.status}: ${(await r.text()).slice(0, 400)}`);
		let j = null;
		let buf = '';
		let chars = 0;
		let nextMark = 4000;
		const decoder = new TextDecoder();
		for await (const chunk of r.body) {
			buf += decoder.decode(chunk, { stream: true });
			let i;
			while ((i = buf.indexOf('\n\n')) >= 0) {
				const block = buf.slice(0, i);
				buf = buf.slice(i + 2);
				const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
				if (!data || data === '[DONE]') continue;
				let ev;
				try {
					ev = JSON.parse(data);
				} catch {
					continue;
				}
				if (typeof ev.delta === 'string') {
					chars += ev.delta.length;
					if (chars >= nextMark) {
						process.stderr.write(`    ... ${chars} chars streamed\n`);
						nextMark += 4000;
					}
				}
				if (ev.type === 'response.completed' || ev.type === 'response.incomplete') j = ev.response;
				if (ev.type === 'response.failed' || ev.type === 'error') throw new Error(`xAI stream error: ${JSON.stringify(ev).slice(0, 400)}`);
			}
		}
		if (!j) throw new Error('xAI stream ended without a completed response');
		const u = j.usage ?? {};
		const p = PRICES[MODEL] ?? PRICES['grok-4.7'];
		const cached = u.input_tokens_details?.cached_tokens ?? 0;
		const usd = u.cost_in_usd_ticks != null ? u.cost_in_usd_ticks / 1e10 : ((u.input_tokens - cached) * p[0] + cached * p[1] + (u.output_tokens ?? 0) * p[2]) / 1e6;
		spend.usd += usd;
		spend.calls.push({ at: new Date().toISOString(), usd: Number(usd.toFixed(6)), estimated: u.cost_in_usd_ticks == null, input: u.input_tokens, cached, output: u.output_tokens, reasoning: u.output_tokens_details?.reasoning_tokens });
		return j;
	}
}

async function waitFor(url, ms) {
	const t = Date.now();
	while (Date.now() - t < ms) {
		if (await fetch(url).then((r) => r.status < 500, () => false)) return;
		await sleep(300);
	}
	throw new Error(`not up: ${url}`);
}

// ---------- main ----------
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'rounds'), { recursive: true });
const startScene = fs.readFileSync(path.join(stage, 'scene.js'), 'utf8');
const stageServer = await serveStage();
const mcpUrl = `http://127.0.0.1:${MCP_PORT}/mcp`;
const toolkit = spawn(process.execPath, [TOOLKIT_CLI, '--http', '--host', '127.0.0.1', '--port', String(MCP_PORT), '--root', stage], { stdio: ['ignore', 'ignore', 'pipe'] });
let toolkitLog = '';
toolkit.stderr.on('data', (d) => (toolkitLog += d));

const steps = [];
let shot = 0;
let fatal = null;
try {
	await waitFor(`http://127.0.0.1:${MCP_PORT}/`, 30_000);
	const client = new Client({ name: 'grok-raptor-run', version: '1.0.0' });
	await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl)));
	const { tools: mcpTools } = await client.listTools();
	const mcpNames = new Set(mcpTools.map((t) => t.name));
	if (DRY) {
		const r = await client.callTool({ name: 'screenshot_scene', arguments: { url: `${STAGE_URL}?view=hero&t=2` } }, undefined, { timeout: 120_000 });
		for (const p of r.content ?? []) {
			if (p.type === 'text') process.stderr.write(p.text.slice(0, 1500) + '\n');
			else if (p.type === 'image') fs.writeFileSync(path.join(out, `dry.${p.mimeType.split('/')[1]}`), Buffer.from(p.data, 'base64'));
		}
		process.stderr.write(`dry run: isError=${!!r.isError}\n`);
		throw new Error('dry run done');
	}
	const tools = [...mcpTools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.inputSchema })), ...FILE_TOOLS];
	steps.push({ kind: 'user', text: PROMPT });
	let prev = null;
	let pending = [{ role: 'system', content: systemPrompt() }, { role: 'user', content: PROMPT }];
	for (let step = 0; step < MAX_STEPS; step++) {
		const res = await respond({ input: pending, tools, ...(prev ? { previous_response_id: prev } : {}) });
		prev = res.id;
		const calls = (res.output ?? []).filter((o) => o.type === 'function_call');
		const text = (res.output ?? []).filter((o) => o.type === 'message').flatMap((o) => o.content ?? []).filter((c) => c.type === 'output_text').map((c) => c.text).join('\n').trim();
		if (text) {
			steps.push({ kind: 'assistant', text });
			process.stderr.write(`grok: ${text.slice(0, 300).replace(/\n/g, ' ')}\n`);
		}
		if (!calls.length) break;
		const outputs = [];
		const images = [];
		for (const c of calls) {
			let a = {};
			try {
				a = JSON.parse(c.arguments || '{}');
			} catch {
				a = { _unparsed: c.arguments };
			}
			const s = { kind: 'call', tool: c.name, mcp: mcpNames.has(c.name), args: c.name === 'write_file' ? { path: a.path, bytes: Buffer.byteLength(a.content || '') } : a, ms: 0, isError: false, result: '', images: [] };
			const t = Date.now();
			let output;
			try {
				if (s.mcp) {
					const r = await client.callTool({ name: c.name, arguments: a }, undefined, { timeout: 600_000 });
					s.isError = !!r.isError;
					const parts = [];
					for (const p of r.content ?? []) {
						if (p.type === 'text') parts.push(p.text);
						else if (p.type === 'image' && images.length < 4) {
							const n = String(++shot).padStart(2, '0');
							const file = `rounds/${n}.${p.mimeType.split('/')[1]}`;
							fs.writeFileSync(path.join(out, file), Buffer.from(p.data, 'base64'));
							// The exact scene.js this screenshot shows.
							fs.copyFileSync(path.join(stage, 'scene.js'), path.join(out, `rounds/${n}-scene.js`));
							s.images.push(file);
							images.push({ type: 'input_image', image_url: `data:${p.mimeType};base64,${p.data}` });
							parts.push(`[image ${file} attached below]`);
						}
					}
					output = (s.isError ? 'ERROR: ' : '') + parts.join('\n');
				} else output = fileTool(c.name, a);
			} catch (e) {
				s.isError = true;
				output = `ERROR: ${e.message}`;
			}
			s.ms = Date.now() - t;
			s.result = output.slice(0, 2000);
			steps.push(s);
			process.stderr.write(`  ${c.name}${s.mcp && a.url ? ' ' + a.url : ''}${s.isError ? ' ERROR' : ''} ${s.ms} ms  $${spend.usd.toFixed(3)}\n`);
			outputs.push({ type: 'function_call_output', call_id: c.call_id, output: output.length > 20000 ? output.slice(0, 20000) + '\n[truncated]' : output });
		}
		pending = images.length ? [...outputs, { role: 'user', content: [{ type: 'input_text', text: 'Images from the tool results above:' }, ...images] }] : outputs;
	}
	await client.close();
} catch (e) {
	fatal = String(e.message || e);
	process.stderr.write(`stopped: ${fatal}\n`);
} finally {
	toolkit.kill();
	stageServer.close();
}

const transcript = {
	recordedAt: new Date().toISOString(),
	agent: { harness: 'scripts/grok-raptor-run.mjs (xAI Responses API)', model: MODEL, toolkit: 'three.ws 3D Toolkit MCP (local, 127.0.0.1)' },
	usage: { costUsd: Number(spend.usd.toFixed(6)), modelCalls: spend.calls.length },
	model_calls: spend.calls,
	fatal,
	screenshots: shot,
	startedFrom: startScene,
	steps,
	toolkitLog: toolkitLog.slice(-4000),
};
fs.writeFileSync(path.join(out, 'transcript.json'), JSON.stringify(transcript, null, 2).split(repo).join('<repo>'));
process.stderr.write(`wrote run/transcript.json: ${shot} screenshots, ${spend.calls.length} model calls, $${spend.usd.toFixed(4)}\n`);
process.exit(fatal ? 1 : 0);
