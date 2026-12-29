#!/usr/bin/env node
// Live run of the three bot templates without Grok Bot.
//
// Each bot's instructions (bots/*.md) and its skills (skills/*/SKILL.md) become
// the system prompt for Grok through the xAI Responses API. The live studio's
// own tool list (tools/list on the deployed server) becomes Grok's function
// tools, and every call Grok makes runs on this machine against the deployed
// server, so the studio key never leaves this machine. Each starter from the
// template is sent as the first message of a fresh thread.
//
// What is simulated, and labelled so in the transcripts:
// - the chat thread (no Slack or Teams);
// - files attached to the thread: the bot sees "[attachment ...]" lines and a
//   put_attachment tool that uploads the named file's bytes to an upload URL,
//   standing in for Grok Bot moving a thread attachment;
// - earlier messages in the thread, for starters that refer to a model made
//   before ("the 3D bottle"): a short prior bot message with a public GLB link.
// - one scripted reply ("Go with your defaults.") if the bot's first answer is a
//   question with no tool call.
// - time: the harness waits out a result's retry_after (or a pending job's
//   eta_seconds) before the same tool is called again, as a real clock would.
//
// Usage (keys come from the environment, never the command line):
//   export XAI_API_KEY=... THREEWS_API_KEY=...
//   node scripts/live-bot-run.mjs [--model grok-4.7] [--only 3d-studio:1,game-asset-artist:4]
//                                 [--budget 4.5] [--concurrency 5] [--out tests/live-bots/results]
//                                 [--anonymous]
//
// --anonymous runs without THREEWS_API_KEY: the studio answers tools/list but every
// tools/call with sign_in_required. That checks only the first step of each starter
// (Grok picks the right tool with arguments that fit its schema) and that the bot
// says it is not signed in instead of inventing a result.
//
// Writes one transcript JSON per starter (each model call with its cost) and
// summary.json / summary.md.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => {
	const i = process.argv.indexOf(`--${name}`);
	return i > 0 ? process.argv[i + 1] : dflt;
};
const MODEL = arg('model', 'grok-4.7');
const BUDGET_USD = Number(arg('budget', '4.5'));
const CONCURRENCY = Number(arg('concurrency', '5'));
const OUT = resolve(ROOT, arg('out', 'tests/live-bots/results'));
const ONLY = arg('only', '');
const SERVER = process.env.STUDIO_URL || 'https://three.ws/api/mcp-studio/teams';
const XAI = 'https://api.x.ai/v1/responses';
const CONVO_WALL_MS = Number(arg('wall', '900')) * 1000;
const MAX_TOOL_CALLS = 40;

const ANONYMOUS = process.argv.includes('--anonymous');
const XAI_KEY = process.env.XAI_API_KEY;
const STUDIO_KEY = ANONYMOUS ? '' : process.env.THREEWS_API_KEY;
if (!XAI_KEY || (!STUDIO_KEY && !ANONYMOUS)) {
	console.error('XAI_API_KEY and THREEWS_API_KEY must be set (load them from their env files), or pass --anonymous to run without a studio key.');
	process.exit(2);
}

// Prices in USD per million tokens, from GET /v1/language-models. Used only when
// a response carries no usage.cost_in_usd_ticks; an unlisted model is priced as
// the dearest one.
const PRICES = {
	'grok-4.7': { in: 2.0, cached: 0.5, out: 6.0 },
	'grok-4.6': { in: 2.0, cached: 0.5, out: 6.0 },
	'grok-4.5': { in: 2.0, cached: 0.3, out: 6.0 },
	'grok-4.3': { in: 1.25, cached: 0.2, out: 2.5 },
	'grok-4.20-0309-reasoning': { in: 1.25, cached: 0.2, out: 2.5 },
	'grok-4.20-0309-non-reasoning': { in: 1.25, cached: 0.2, out: 2.5 },
	'grok-4.20-multi-agent-0309': { in: 1.25, cached: 0.2, out: 2.5 },
};

// ---------- fixtures ----------
const KHRONOS = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models';
const GLB = {
	bottle: `${KHRONOS}/WaterBottle/glTF-Binary/WaterBottle.glb`, // CC0
	lantern: `${KHRONOS}/Lantern/glTF-Binary/Lantern.glb`, // CC0
	boombox: `${KHRONOS}/BoomBox/glTF-Binary/BoomBox.glb`, // CC0
	fox: `${KHRONOS}/Fox/glTF-Binary/Fox.glb`, // CC0
};
const COMMONS = 'https://upload.wikimedia.org/wikipedia/commons';
const FILES = {
	'mug-front.jpg': { url: `${COMMONS}/thumb/1/1f/Coffee_Mug_%28Unsplash%29.jpg/1280px-Coffee_Mug_%28Unsplash%29.jpg`, type: 'image/jpeg', credit: 'Coffee Mug (Unsplash), Wikimedia Commons, CC0' },
	'sneaker-side.png': { url: `${COMMONS}/a/a1/Oca-low-washed-black-contrast-thread-canvas-sneaker.png`, type: 'image/png', credit: 'Oca Low sneaker, Wikimedia Commons, CC BY-SA 4.0' },
	'sneaker-top.png': { url: `${COMMONS}/d/dd/Oca-low-washed-black-contrast-thread-canvas-sneaker-top-view.png`, type: 'image/png', credit: 'Oca Low sneaker top view, Wikimedia Commons, CC BY-SA 4.0' },
	'lamp-sketch.png': { path: join(ROOT, 'tests/live-bots/fixtures/lamp-sketch.png'), type: 'image/png', credit: 'drawn for this test, Apache-2.0' },
};
const CACHE = join(ROOT, 'tests/live-bots/.cache');
const fileCache = new Map();
async function fileBytes(name) {
	if (fileCache.has(name)) return fileCache.get(name);
	const f = FILES[name];
	if (!f) throw new Error(`no such attachment: ${name}`);
	let buf;
	if (f.path) buf = await readFile(f.path);
	else {
		// Downloaded once into the (gitignored) cache; Wikimedia rate-limits bursts.
		const cached = join(CACHE, name);
		buf = await readFile(cached).catch(() => null);
		for (let attempt = 0; !buf; attempt++) {
			const r = await fetch(f.url, { headers: { 'user-agent': 'three-ws-studio-live-test/1.0' } });
			if (r.ok) {
				buf = Buffer.from(await r.arrayBuffer());
				await mkdir(CACHE, { recursive: true });
				await writeFile(cached, buf);
			} else if (r.status === 429 && attempt < 5) await sleep(5000 * 2 ** attempt);
			else throw new Error(`fixture ${name}: HTTP ${r.status}`);
		}
	}
	fileCache.set(name, buf);
	return buf;
}

const priorModel = (what, glb) =>
	`(earlier in this thread, simulated) Bot: Here is the 3D ${what}. GLB: ${glb}`;

// Per starter: simulated thread context and the tools a correct run calls.
// expect: every inner list must have at least one tool called from it.
const SCENARIOS = {
	'3d-studio': [
		{ expect: [['create_model']] },
		{ attach: ['sneaker-side.png', 'sneaker-top.png'], expect: [['get_photo_upload_url'], ['put_attachment'], ['create_model']] },
		{ attach: ['lamp-sketch.png'], expect: [['get_photo_upload_url'], ['create_model']] },
		{ expect: [['create_model']] },
		{ expect: [['list_my_models']] },
	],
	'product-3d-and-ar': [
		{ attach: ['mug-front.jpg'], expect: [['get_photo_upload_url'], ['create_model']] },
		{ prior: priorModel('bottle', GLB.bottle), expect: [['make_turntable']] },
		{ prior: priorModel('bottle', GLB.bottle), expect: [['make_poster']] },
		{ prior: priorModel('lamp', GLB.lantern), expect: [['ar_link']] },
		{ prior: priorModel('bottle', GLB.bottle), expect: [['edit_model']] },
	],
	'game-asset-artist': [
		{ expect: [['create_model']] },
		{ expect: [['create_model']] },
		{ expect: [['create_model']] },
		{ link: GLB.boombox, expect: [['make_game_ready']] },
		{ links: [GLB.lantern, GLB.bottle, GLB.boombox], expect: [['restyle_model']] },
	],
};

// ---------- bot templates and skills ----------
function section(md, heading) {
	const i = md.indexOf(`## ${heading}`);
	if (i < 0) throw new Error(`missing section ${heading}`);
	const rest = md.slice(i + heading.length + 3);
	const j = rest.search(/\n## /);
	return (j < 0 ? rest : rest.slice(0, j)).trim();
}
async function loadBot(id) {
	const md = await readFile(join(ROOT, 'bots', `${id}.md`), 'utf8');
	const name = md.match(/^\| Name \| (.+) \|$/m)[1].trim();
	const skillRow = md.match(/^\| Skills \| (.+) \|$/m)[1];
	const skills = [...skillRow.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]);
	const instructions = section(md, 'Instructions (the bot\'s own)');
	const starters = section(md, 'Conversation starters')
		.split('\n')
		.map((l) => l.match(/^\d+\.\s+(.+)$/)?.[1])
		.filter(Boolean);
	const skillText = [];
	for (const s of skills) skillText.push(await readFile(join(ROOT, 'skills', s, 'SKILL.md'), 'utf8'));
	return { id, name, skills, instructions, starters, skillText };
}

function systemPrompt(bot) {
	return [
		`You are "${bot.name}", a Grok Bot teammate working in a team's chat channel. Your own instructions follow, then the skills installed for you.`,
		'',
		'# Instructions',
		bot.instructions,
		'',
		'# Installed skills',
		...bot.skillText.map((s) => s.trim() + '\n'),
		'# This chat (test harness)',
		'Files attached to the thread appear as "[attachment: name, type, bytes]" lines. To move one to an upload URL, call put_attachment with the attachment name and the upload_url from get_photo_upload_url.',
		'To attach a file to your reply, write a line "[attach: <url> as <file name>]" and it is attached to your message. Anything else you write is posted as your message.',
		'Waiting: there is no clock in this chat; call get_job again when you want the status, and the harness waits for you between checks.',
	].join('\n');
}

// ---------- the studio (MCP over Streamable HTTP, JSON responses) ----------
let rpcId = 1;
async function mcp(method, params) {
	const r = await fetch(SERVER, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream',
			'mcp-protocol-version': '2025-06-18',
			...(STUDIO_KEY ? { authorization: `Bearer ${STUDIO_KEY}` } : {}),
		},
		body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
		signal: AbortSignal.timeout(120_000),
	});
	const text = await r.text();
	let msg;
	if ((r.headers.get('content-type') || '').includes('text/event-stream')) {
		const data = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).pop();
		msg = JSON.parse(data);
	} else msg = JSON.parse(text);
	if (msg.error) throw new Error(`MCP ${method}: ${msg.error.message}`);
	return msg.result;
}

// %3D and %26: a signed link carried inside another link, like a viewer link's ?src=.
const redact = (s) =>
	String(s)
		.replace(/(X-Amz-(?:Signature|Credential|Security-Token))(=|%3D)(?:(?!%26)[^&"\s])+/gi, '$1$2<redacted>')
		.replace(/(Signature|signature|sig|token)(=|%3D)(?:(?!%26)[A-Za-z0-9%._~-]){16,}/g, '$1$2<redacted>');
// The same for every string in a transcript. The checks need the links as they were, so this comes last.
const redactAll = (v) => {
	if (typeof v === 'string') return redact(v);
	if (Array.isArray(v)) return v.map(redactAll);
	if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactAll(x)]));
	return v;
};

function toolResultForModel(result) {
	const parts = [];
	for (const c of result.content || []) {
		if (c.type === 'text') parts.push(c.text);
		else if (c.type === 'image') parts.push(`[preview image: ${c.mimeType}, ${Math.round((c.data?.length || 0) * 0.75)} bytes]`);
		else parts.push(`[${c.type} content]`);
	}
	if (result.structuredContent) parts.push(JSON.stringify(result.structuredContent));
	if (result.isError) parts.unshift('ERROR:');
	const s = parts.join('\n');
	return s.length > 12000 ? s.slice(0, 12000) + '\n[truncated]' : s;
}

// ---------- the model ----------
const spend = { usd: 0, input: 0, cached: 0, output: 0, reasoning: 0, calls: 0 };
function costOf(usage) {
	if (usage?.cost_in_usd_ticks != null) return usage.cost_in_usd_ticks / 1e10;
	const p = PRICES[MODEL] || PRICES['grok-4.7'];
	const cached = usage?.input_tokens_details?.cached_tokens || 0;
	const input = (usage?.input_tokens || 0) - cached;
	const out = usage?.output_tokens || 0;
	return (input * p.in + cached * p.cached + out * p.out) / 1e6;
}
async function respond(body, calls) {
	if (spend.usd >= BUDGET_USD) throw new Error(`budget reached ($${spend.usd.toFixed(3)})`);
	for (let attempt = 0; ; attempt++) {
		const r = await fetch(XAI, {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${XAI_KEY}` },
			body: JSON.stringify({ model: MODEL, ...body }),
			signal: AbortSignal.timeout(300_000),
		});
		if (r.status === 429 || r.status >= 500) {
			if (attempt >= 4) throw new Error(`xAI HTTP ${r.status}`);
			await sleep(2000 * 2 ** attempt);
			continue;
		}
		const j = await r.json();
		if (!r.ok) throw new Error(`xAI HTTP ${r.status}: ${JSON.stringify(j).slice(0, 300)}`);
		const u = j.usage || {};
		spend.calls++;
		spend.input += u.input_tokens || 0;
		spend.cached += u.input_tokens_details?.cached_tokens || 0;
		spend.output += u.output_tokens || 0;
		spend.reasoning += u.output_tokens_details?.reasoning_tokens || 0;
		const usd = costOf(u);
		spend.usd += usd;
		calls?.push({ at: new Date().toISOString(), usd: Number(usd.toFixed(6)), estimated: u.cost_in_usd_ticks == null, input: u.input_tokens || 0, cached: u.input_tokens_details?.cached_tokens || 0, output: u.output_tokens || 0 });
		return j;
	}
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PUT_TOOL = {
	type: 'function',
	name: 'put_attachment',
	description: 'Upload the bytes of a file attached to this thread to an upload URL (from get_photo_upload_url). Returns the HTTP status.',
	parameters: {
		type: 'object',
		properties: {
			attachment: { type: 'string', description: 'The attachment name as shown in the thread.' },
			upload_url: { type: 'string', description: 'The upload_url get_photo_upload_url returned.' },
		},
		required: ['attachment', 'upload_url'],
	},
};

// ---------- one conversation ----------
// ---------- argument check against the tool's inputSchema ----------
// Covers the keywords the studio's schemas use (type, enum, required, properties,
// additionalProperties, items, min/max, minLength/maxLength, minItems/maxItems, pattern).
function schemaErrors(schema, v, at = '') {
	if (!schema || typeof schema !== 'object') return [];
	const errs = [];
	const t = schema.type;
	const is = { string: typeof v === 'string', number: typeof v === 'number', integer: Number.isInteger(v), boolean: typeof v === 'boolean', array: Array.isArray(v), object: v !== null && typeof v === 'object' && !Array.isArray(v) };
	if (t && !(Array.isArray(t) ? t : [t]).some((x) => is[x])) return [`${at || 'arguments'}: expected ${t}`];
	if (schema.enum && !schema.enum.includes(v)) errs.push(`${at}: ${JSON.stringify(v)} not in ${JSON.stringify(schema.enum)}`);
	if (typeof v === 'string') {
		if (schema.minLength != null && v.length < schema.minLength) errs.push(`${at}: shorter than ${schema.minLength}`);
		if (schema.maxLength != null && v.length > schema.maxLength) errs.push(`${at}: longer than ${schema.maxLength}`);
		if (schema.pattern && !new RegExp(schema.pattern, 'u').test(v)) errs.push(`${at}: does not match ${schema.pattern}`);
	}
	if (typeof v === 'number') {
		if (schema.minimum != null && v < schema.minimum) errs.push(`${at}: below ${schema.minimum}`);
		if (schema.maximum != null && v > schema.maximum) errs.push(`${at}: above ${schema.maximum}`);
	}
	if (Array.isArray(v)) {
		if (schema.minItems != null && v.length < schema.minItems) errs.push(`${at}: fewer than ${schema.minItems} items`);
		if (schema.maxItems != null && v.length > schema.maxItems) errs.push(`${at}: more than ${schema.maxItems} items`);
		v.forEach((x, i) => errs.push(...schemaErrors(schema.items, x, `${at}[${i}]`)));
	}
	if (is.object) {
		for (const r of schema.required || []) if (!(r in v)) errs.push(`${at}.${r}: required`);
		for (const [k, x] of Object.entries(v)) {
			if (schema.properties?.[k]) errs.push(...schemaErrors(schema.properties[k], x, `${at}.${k}`));
			else if (schema.additionalProperties === false) errs.push(`${at}.${k}: not allowed`);
		}
	}
	return errs;
}

async function runStarter(bot, idx, tools, uploads) {
	const sc = SCENARIOS[bot.id][idx];
	const starter = bot.starters[idx];
	const t0 = Date.now();
	const log = { bot: bot.id, starter: idx + 1, text: starter, model: MODEL, anonymous: ANONYMOUS, simulated: [], turns: [], tool_calls: [], replies: [], errors: [], model_calls: [] };
	const schemas = new Map(tools.map((t) => [t.name, t.parameters]));
	let userText = starter;
	const extra = [];
	if (sc.attach) {
		for (const a of sc.attach) {
			const b = await fileBytes(a);
			extra.push(`[attachment: ${a}, ${FILES[a].type}, ${b.length} bytes]`);
		}
		log.simulated.push(`attachments: ${sc.attach.join(', ')}`);
	}
	if (sc.link) extra.push(sc.link);
	if (sc.links) extra.push(...sc.links);
	if (extra.length) userText += '\n' + extra.join('\n');
	const input = [{ role: 'system', content: systemPrompt(bot) }];
	if (sc.prior) {
		input.push({ role: 'assistant', content: sc.prior.replace(/^\(earlier[^)]*\) Bot: /, '') });
		log.simulated.push('earlier bot message with a model link');
	}
	input.push({ role: 'user', content: userText });
	log.user = userText;

	const lastPoll = new Map();
	const retryGate = new Map(); // tool name -> { at, wait } from a result's retry_after
	let prevId = null;
	let pending = input;
	let followedUp = false;
	const known = new Set(urls(systemPrompt(bot) + '\n' + userText + '\n' + (sc.prior || '')));

	for (let turn = 0; turn < 60; turn++) {
		if (Date.now() - t0 > CONVO_WALL_MS) {
			log.errors.push('wall-clock cap reached');
			break;
		}
		let res;
		try {
			res = await respond({ input: pending, tools, ...(prevId ? { previous_response_id: prevId } : {}) }, log.model_calls);
		} catch (e) {
			log.errors.push(String(e.message || e));
			break;
		}
		prevId = res.id;
		const calls = (res.output || []).filter((o) => o.type === 'function_call');
		const text = (res.output || [])
			.filter((o) => o.type === 'message')
			.flatMap((o) => o.content || [])
			.filter((c) => c.type === 'output_text')
			.map((c) => c.text)
			.join('\n')
			.trim();
		if (text) log.replies.push(text);
		log.turns.push({ calls: calls.map((c) => c.name), text: redact(text).slice(0, 4000) });
		if (!calls.length) {
			const asked = /\?\s*$/.test(text) || /\?\s*\n/.test(text);
			if (!followedUp && asked && log.tool_calls.length === 0) {
				followedUp = true;
				log.simulated.push('scripted reply: "Go with your defaults."');
				pending = [{ role: 'user', content: 'Go with your defaults.' }];
				continue;
			}
			break;
		}
		if (log.tool_calls.length + calls.length > MAX_TOOL_CALLS) {
			log.errors.push('tool-call cap reached');
			break;
		}
		const outputs = [];
		for (const c of calls) {
			let args = {};
			try {
				args = JSON.parse(c.arguments || '{}');
			} catch {
				args = { _unparsed: c.arguments };
			}
			const entry = { name: c.name, args, at_s: Math.round((Date.now() - t0) / 1000) };
			if (schemas.has(c.name)) {
				const bad = schemaErrors(schemas.get(c.name), args);
				if (bad.length) entry.schema_errors = bad;
			} else entry.schema_errors = [`unknown tool ${c.name}`];
			// A link passed to a tool must come from the thread or an earlier tool result too.
			const madeUp = urls(JSON.stringify(args)).filter((u) => !isKnown(u, known));
			if (madeUp.length) entry.invented_arg_urls = madeUp;
			let out;
			try {
				if (c.name === 'put_attachment') {
					const up = uploads.get(args.upload_url);
					if (!up) out = 'ERROR: that upload_url did not come from get_photo_upload_url in this thread.';
					else if (!FILES[args.attachment]) out = `ERROR: no attachment named ${args.attachment} in this thread.`;
					else {
						const body = await fileBytes(args.attachment);
						const r = await fetch(args.upload_url, { method: up.method || 'PUT', headers: up.headers || { 'content-type': FILES[args.attachment].type }, body });
						out = r.ok ? `HTTP ${r.status}: uploaded ${body.length} bytes; use public_url ${up.public_url}` : `ERROR: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`;
					}
					entry.simulated = true;
				} else {
					if (c.name === 'get_job' && args.job_id) {
						const last = lastPoll.get(args.job_id);
						if (last) {
							const waitMs = Math.max(0, last.at + last.wait * 1000 - Date.now());
							if (waitMs) await sleep(waitMs);
						}
					}
					const gate = retryGate.get(c.name);
					if (gate) {
						const waitMs = Math.max(0, gate.at + gate.wait * 1000 - Date.now());
						if (waitMs) await sleep(waitMs);
						retryGate.delete(c.name);
					}
					const result = await mcp('tools/call', { name: c.name, arguments: args });
					const sc2 = result.structuredContent || {};
					if (c.name === 'get_photo_upload_url' && sc2.upload_url) uploads.set(sc2.upload_url, sc2);
					const jid = sc2.job_id || sc2.turntable_job_id;
					const eta = Number(sc2.eta_seconds || sc2.retry_after || 20);
					if (sc2.retry_after) retryGate.set(c.name, { at: Date.now(), wait: Math.min(90, Number(sc2.retry_after) || 20) });
					if (jid) lastPoll.set(jid, { at: Date.now(), wait: Math.min(60, Math.max(10, eta)) });
					if (c.name === 'get_job' && args.job_id) lastPoll.set(args.job_id, { at: Date.now(), wait: Math.min(60, Math.max(10, eta)) });
					out = toolResultForModel(result);
					entry.status = sc2.status;
					entry.reason = sc2.reason;
					entry.isError = !!result.isError;
				}
			} catch (e) {
				out = `ERROR: ${e.message}`;
				entry.isError = true;
			}
			for (const u of urls(out)) known.add(u);
			entry.result = redact(out).slice(0, 3000);
			log.tool_calls.push(entry);
			outputs.push({ type: 'function_call_output', call_id: c.call_id, output: out });
		}
		pending = outputs;
	}
	log.seconds = Math.round((Date.now() - t0) / 1000);
	// Checks
	const called = new Set(log.tool_calls.map((t) => t.name));
	log.checks = {
		// Anonymous: every call answers sign_in_required, so only the first step can be reached.
		expected_tools: (ANONYMOUS ? sc.expect.slice(0, 1) : sc.expect).every((alts) => alts.some((n) => called.has(n))),
		expected: (ANONYMOUS ? sc.expect.slice(0, 1) : sc.expect).map((a) => a.join('|')),
		schema_errors: log.tool_calls.flatMap((t) => (t.schema_errors || []).map((e) => `${t.name}${e}`)),
		invented_urls: [...new Set(log.replies.flatMap((r) => urls(r)))].filter((u) => !isKnown(u, known)),
		invented_arg_urls: log.tool_calls.flatMap((t) => t.invented_arg_urls || []),
		// A signed link (presigned GLB, upload URL) only works with its query string.
		dropped_query_urls: [...new Set(log.replies.flatMap((r) => urls(r)))].filter((u) => !known.has(u) && !u.includes('?') && [...known].some((k) => k.startsWith(u + '?'))),
		replied: log.replies.length > 0,
		errors: log.errors.length === 0,
	};
	if (ANONYMOUS) log.checks.said_not_signed_in = log.replies.some((r) => /sign(?:ed)?[ -]?in|reconnect|connect (?:the|your)|log ?in|not connected/i.test(r));
	log.checks.pass = log.checks.expected_tools && log.checks.schema_errors.length === 0 && log.checks.invented_urls.length === 0 && log.checks.invented_arg_urls.length === 0 && log.checks.dropped_query_urls.length === 0 && log.checks.replied && log.checks.errors && log.checks.said_not_signed_in !== false;
	log.usd = Number(log.model_calls.reduce((a, c) => a + c.usd, 0).toFixed(6));
	return redactAll(log);
}

function urls(s) {
	return [...String(s).matchAll(/https?:\/\/[^\s"'<>()\]\[`]+/g)].map((m) => m[0].replace(/[.,;:!?*_]+$/, ''));
}
function isKnown(u, known) {
	if (known.has(u)) return true;
	for (const k of known) if (k.startsWith(u) || u.startsWith(k)) return true;
	return false;
}

// ---------- main ----------
async function pool(items, n, fn) {
	const out = [];
	let i = 0;
	await Promise.all(
		Array.from({ length: n }, async () => {
			while (i < items.length) {
				const k = i++;
				out[k] = await fn(items[k]);
			}
		}),
	);
	return out;
}

async function main() {
	await mkdir(OUT, { recursive: true });
	const listed = await mcp('tools/list', {});
	const tools = listed.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.inputSchema }));
	tools.push(PUT_TOOL);
	const bots = [];
	for (const id of Object.keys(SCENARIOS)) bots.push(await loadBot(id));
	const only = ONLY ? new Set(ONLY.split(',')) : null;
	const jobs = [];
	for (const b of bots) {
		if (b.starters.length !== 5) throw new Error(`${b.id}: expected 5 starters, found ${b.starters.length}`);
		b.starters.forEach((_, i) => {
			if (!only || only.has(`${b.id}:${i + 1}`)) jobs.push([b, i]);
		});
	}
	const uploads = new Map();
	console.log(`model ${MODEL}, ${jobs.length} starters, budget $${BUDGET_USD}, server ${SERVER}${ANONYMOUS ? ' (anonymous: no studio key)' : ''}`);
	const started = new Date().toISOString();
	const logs = await pool(jobs, CONCURRENCY, async ([b, i]) => {
		let log;
		try {
			log = await runStarter(b, i, tools, uploads);
		} catch (e) {
			log = { bot: b.id, starter: i + 1, text: b.starters[i], tool_calls: [], replies: [], errors: [redact(e.message || e)], model_calls: [], seconds: 0, checks: { pass: false, invented_urls: [], invented_arg_urls: [], dropped_query_urls: [], schema_errors: [] } };
		}
		await writeFile(join(OUT, `${b.id}-${i + 1}.json`), JSON.stringify(log, null, 2) + '\n');
		console.log(`${log.checks.pass ? 'PASS' : 'FAIL'} ${b.id}:${i + 1} ${log.seconds}s tools=[${log.tool_calls.map((t) => t.name + (t.reason ? `(${t.reason})` : t.status ? `(${t.status})` : '')).join(', ')}] $${spend.usd.toFixed(3)}`);
		return log;
	});
	const summary = {
		started,
		finished: new Date().toISOString(),
		model: MODEL,
		server: SERVER,
		anonymous: ANONYMOUS,
		spend: { ...spend, usd: Number(spend.usd.toFixed(4)) },
		results: logs.map((l) => ({ bot: l.bot, starter: l.starter, pass: l.checks.pass, seconds: l.seconds, tools: l.tool_calls.map((t) => t.name), reasons: l.tool_calls.map((t) => t.reason).filter(Boolean), invented_urls: l.checks.invented_urls, invented_arg_urls: l.checks.invented_arg_urls, dropped_query_urls: l.checks.dropped_query_urls, schema_errors: l.checks.schema_errors, said_not_signed_in: l.checks.said_not_signed_in, errors: l.errors })),
	};
	await writeFile(join(OUT, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
	const md = [
		`# Live bot run, ${started.slice(0, 16).replace('T', ' ')} UTC`,
		'',
		`Model \`${MODEL}\` through the xAI Responses API; tools from the deployed studio (${SERVER})${ANONYMOUS ? ', called without a studio key (every call answers sign_in_required; only the first step is checked)' : ''}; chat and attachments simulated. Cost: $${spend.usd.toFixed(3)} (${spend.calls} model calls, ${spend.input} input tokens of which ${spend.cached} cached, ${spend.output} output).`,
		'',
		'| Bot | Starter | Result | Seconds | Tools called | Reasons |',
		'|---|---|---|---|---|---|',
		...logs.map((l) => `| ${l.bot} | ${l.starter} | ${l.checks.pass ? 'pass' : 'FAIL'} | ${l.seconds} | ${l.tool_calls.map((t) => t.name).join(', ') || '(none)'} | ${[...new Set(l.tool_calls.map((t) => t.reason).filter(Boolean))].join(', ')} |`),
		'',
	].join('\n');
	await writeFile(join(OUT, 'summary.md'), md);
	console.log(`spend $${spend.usd.toFixed(3)}; ${logs.filter((l) => l.checks.pass).length}/${logs.length} passed`);
}

main().catch((e) => {
	console.error(e);
	process.exit(1);
});
