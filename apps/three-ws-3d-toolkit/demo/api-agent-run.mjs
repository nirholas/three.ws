#!/usr/bin/env node
// The demo's three prompts (record-agent.mjs) driven through the xAI Responses API instead of Grok Build,
// for when the `grok` CLI is not installed. The toolkit's own MCP server runs on this machine (Streamable
// HTTP on 127.0.0.1, workspace = the demo project) and its tools/list becomes Grok's function tools, next to
// four small file tools confined to the project (list_dir, read_file, search_replace, write_file). Each
// call Grok makes runs here. Slash commands expand from commands/*.md the way Grok Build expands them, the
// skills (skills/*/SKILL.md) go in the system prompt, and tool images are sent back as a user message right
// after the tool results, as Grok Build does.
//
// Prerequisites: `npm run build`; Chromium (`npx playwright-core install chromium-headless-shell`); the demo
// project served by `node demo/agent-project.mjs --model <AntiqueCamera.glb> --dir <dir> --reset`.
//
// Usage (key from a file, never on the command line):
//   export XAI_API_KEY=...
//   node demo/api-agent-run.mjs --project <dir> --out <dir> [--model grok-4.20-0309-non-reasoning]
//                               [--budget 1] [--port 8788] [--max-steps 30]
// Writes <out>/transcript.json (every model call with its cost, every tool call with its time and result)
// and <out>/img-*.png, replacing those of an earlier run; other files in <out> are left alone. Spends xAI
// credit: $0.10 to $1 a run depending on the model.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { clearRun } from './clear-run.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const project = path.resolve(arg('--project', 'demo/agent-project'));
const out = path.resolve(arg('--out', 'demo/out/api'));
const MODEL = arg('--model', 'grok-4.20-0309-non-reasoning');
const BUDGET = Number(arg('--budget', '1'));
const PORT = Number(arg('--port', '8788'));
const MAX_STEPS = Number(arg('--max-steps', '30'));
const XAI_KEY = process.env.XAI_API_KEY;
if (!XAI_KEY) {
  console.error('XAI_API_KEY is not set (load it from its env file).');
  process.exit(2);
}

// The same prompts as record-agent.mjs.
const PROMPTS = [
  '/3d-why-blank http://localhost:5173/ (my product page shows the antique camera as a black silhouette). Find out why and fix index.html.',
  "/3d-optimize public/models/camera.glb (17 MB, too heavy for a product page). Optimize it for the web, check nothing visible changed, and point index.html at the optimized file.",
  '/3d-see public/models/camera.web.glb',
];

// USD per million tokens (input, cached input, output), as reported by GET /v1/language-models; used only
// when a response has no usage.cost_in_usd_ticks.
const PRICES = {
  'grok-4.7': [2, 0.5, 6],
  'grok-4.6': [2, 0.5, 6],
  'grok-4.5': [2, 0.3, 6],
  'grok-4.3': [1.25, 0.2, 2.5],
  'grok-4.20-0309-reasoning': [1.25, 0.2, 2.5],
  'grok-4.20-0309-non-reasoning': [1.25, 0.2, 2.5],
};

function expandCommand(prompt) {
  const m = /^\/([a-z0-9-]+)\s*([\s\S]*)$/.exec(prompt);
  if (!m) return prompt;
  const file = path.join(root, 'commands', `${m[1]}.md`);
  if (!fs.existsSync(file)) return prompt;
  const body = fs.readFileSync(file, 'utf8').replace(/^---[\s\S]*?---\n/, '');
  return body.replaceAll('$ARGUMENTS', m[2].trim());
}

function systemPrompt() {
  const skills = fs
    .readdirSync(path.join(root, 'skills'))
    .map((s) => fs.readFileSync(path.join(root, 'skills', s, 'SKILL.md'), 'utf8').trim());
  return [
    'You are a coding agent working in a web project. File paths are relative to the project root. The dev server (`npm run dev`) is already running at http://localhost:5173/.',
    'The three.ws 3D Toolkit MCP server is connected: its tools take model paths relative to the project root. You also have list_dir, read_file, search_replace and write_file for the project files.',
    'Work until the task is done, then reply with a short summary of what you found and changed.',
    '',
    '# Skills',
    ...skills,
  ].join('\n\n');
}

// ---------- project file tools (confined to the project) ----------
function inProject(p) {
  const abs = path.resolve(project, p || '.');
  const real = fs.existsSync(abs) ? fs.realpathSync(abs) : abs;
  if (real !== fs.realpathSync(project) && !real.startsWith(fs.realpathSync(project) + path.sep)) throw new Error('path outside the project');
  return abs;
}
const FILE_TOOLS = [
  { type: 'function', name: 'list_dir', description: 'List a directory in the project (node_modules hidden).', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { type: 'function', name: 'read_file', description: 'Read a text file in the project.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  { type: 'function', name: 'search_replace', description: 'Replace one exact, unique occurrence of old_string with new_string in a project file.', parameters: { type: 'object', properties: { path: { type: 'string' }, old_string: { type: 'string' }, new_string: { type: 'string' } }, required: ['path', 'old_string', 'new_string'] } },
  { type: 'function', name: 'write_file', description: 'Write a whole text file in the project.', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] } },
];
function fileTool(name, a) {
  const p = inProject(a.path);
  if (name === 'list_dir') return fs.readdirSync(p, { withFileTypes: true }).filter((d) => d.name !== 'node_modules' && d.name !== '.git').map((d) => (d.isDirectory() ? d.name + '/' : `${d.name} (${fs.statSync(path.join(p, d.name)).size} bytes)`)).join('\n');
  if (name === 'read_file') {
    const s = fs.readFileSync(p, 'utf8');
    return s.length > 40000 ? s.slice(0, 40000) + '\n[truncated]' : s;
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

// ---------- xAI ----------
const spend = { usd: 0, calls: [] };
async function respond(body) {
  if (spend.usd >= BUDGET) throw new Error(`budget reached ($${spend.usd.toFixed(3)})`);
  for (let attempt = 0; ; attempt++) {
    const r = await fetch('https://api.x.ai/v1/responses', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${XAI_KEY}` },
      body: JSON.stringify({ model: MODEL, ...body }),
    });
    if ((r.status === 429 || r.status >= 500) && attempt < 4) {
      await sleep(2000 * 2 ** attempt);
      continue;
    }
    const j = await r.json();
    if (!r.ok) throw new Error(`xAI HTTP ${r.status}: ${JSON.stringify(j).slice(0, 400)}`);
    const u = j.usage ?? {};
    const p = PRICES[MODEL] ?? PRICES['grok-4.7'];
    const cached = u.input_tokens_details?.cached_tokens ?? 0;
    const usd = u.cost_in_usd_ticks != null ? u.cost_in_usd_ticks / 1e10 : ((u.input_tokens - cached) * p[0] + cached * p[1] + (u.output_tokens ?? 0) * p[2]) / 1e6;
    spend.usd += usd;
    spend.calls.push({ at: new Date().toISOString(), usd: Number(usd.toFixed(6)), estimated: u.cost_in_usd_ticks == null, input: u.input_tokens, cached, output: u.output_tokens });
    return j;
  }
}

// ---------- main ----------
async function waitForServer(url, ms) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const ok = await fetch(url.replace(/\/mcp$/, '/')).then((r) => r.status < 500, () => false);
    if (ok) return;
    await sleep(300);
  }
  throw new Error(`toolkit did not start at ${url}`);
}

const head0 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: project, encoding: 'utf8' }).trim();
clearRun(out);
const url = `http://127.0.0.1:${PORT}/mcp`;
const server = spawn(process.execPath, [path.join(root, 'dist', 'cli.js'), '--http', '--host', '127.0.0.1', '--port', String(PORT), '--root', project], { stdio: ['ignore', 'ignore', 'pipe'] });
let serverLog = '';
server.stderr.on('data', (d) => (serverLog += d));
const steps = [];
let imgN = 0;
let fatal = null;
try {
  await waitForServer(url, 30_000);
  const client = new Client({ name: 'api-agent-run', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  const { tools: mcpTools } = await client.listTools();
  const mcpNames = new Set(mcpTools.map((t) => t.name));
  const tools = [...mcpTools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.inputSchema })), ...FILE_TOOLS];
  let prev = null;
  for (const [turn, prompt] of PROMPTS.entries()) {
    steps.push({ kind: 'user', turn: turn + 1, text: prompt });
    let pending = [...(prev ? [] : [{ role: 'system', content: systemPrompt() }]), { role: 'user', content: expandCommand(prompt) }];
    for (let step = 0; step < MAX_STEPS; step++) {
      const res = await respond({ input: pending, tools, ...(prev ? { previous_response_id: prev } : {}) });
      prev = res.id;
      const calls = (res.output ?? []).filter((o) => o.type === 'function_call');
      const text = (res.output ?? []).filter((o) => o.type === 'message').flatMap((o) => o.content ?? []).filter((c) => c.type === 'output_text').map((c) => c.text).join('\n').trim();
      if (text) steps.push({ kind: 'assistant', turn: turn + 1, text });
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
        const s = { kind: 'call', turn: turn + 1, tool: c.name, mcp: mcpNames.has(c.name), args: a, ms: 0, isError: false, result: '', images: [] };
        const t = Date.now();
        let output;
        try {
          if (s.mcp) {
            const r = await client.callTool({ name: c.name, arguments: a }, undefined, { timeout: 600_000 });
            s.isError = !!r.isError;
            const parts = [];
            for (const p of r.content ?? []) {
              if (p.type === 'text') parts.push(p.text);
              else if (p.type === 'image' && images.length < 5) {
                const file = `img-${++imgN}.${p.mimeType.split('/')[1]}`;
                fs.writeFileSync(path.join(out, file), Buffer.from(p.data, 'base64'));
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
        process.stderr.write(`  turn ${turn + 1} ${c.name}${s.isError ? ' ERROR' : ''} ${s.ms} ms  $${spend.usd.toFixed(4)}\n`);
        outputs.push({ type: 'function_call_output', call_id: c.call_id, output: output.length > 20000 ? output.slice(0, 20000) + '\n[truncated]' : output });
      }
      pending = images.length ? [...outputs, { role: 'user', content: [{ type: 'input_text', text: 'Images from the tool results above:' }, ...images] }] : outputs;
    }
  }
  await client.close();
} catch (e) {
  fatal = String(e.message || e);
  process.stderr.write(`stopped: ${fatal}\n`);
} finally {
  server.kill();
}

const diff = execFileSync('git', ['diff', head0, '--', 'index.html'], { cwd: project, encoding: 'utf8' });
const files = execFileSync('git', ['status', '--short'], { cwd: project, encoding: 'utf8' });
const mcpCalls = steps.filter((s) => s.kind === 'call' && s.mcp);
const transcript = {
  recordedAt: new Date().toISOString(),
  agent: { harness: 'demo/api-agent-run.mjs (xAI Responses API, no Grok Build)', model: MODEL, toolkit: url },
  usage: { costUsd: Number(spend.usd.toFixed(6)), modelCalls: spend.calls.length },
  model_calls: spend.calls,
  fatal,
  checks: {
    toolkitCalls: mcpCalls.length,
    toolkitErrors: mcpCalls.filter((s) => s.isError).map((s) => s.tool),
    toolsUsed: [...new Set(mcpCalls.map((s) => s.tool))],
    optimizedFile: fs.existsSync(path.join(project, 'public/models/camera.web.glb')),
    indexChanged: diff.length > 0,
  },
  steps,
  diff,
  files,
  serverLog: serverLog.slice(-4000),
};
const scrub = (s) => s.split(project).join('<project>').split(root).join('<repo>');
fs.writeFileSync(path.join(out, 'transcript.json'), scrub(JSON.stringify(transcript, null, 2)));
process.stderr.write(`wrote ${path.join(out, 'transcript.json')}: ${mcpCalls.length} toolkit calls (${transcript.checks.toolkitErrors.length} errors), ${imgN} images, $${spend.usd.toFixed(4)}\n`);
process.exit(fatal ? 1 : 0);
