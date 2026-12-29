#!/usr/bin/env node
// Records a real Grok Build session for the demo video: the plugin installed in Grok Build, the
// agent driven headless (`grok -p ... --output-format stream-json`), one prompt per turn in the
// same session. Nothing is scripted: the agent picks the tools, reads the results and edits the
// project itself. The transcript is built from Grok's own session files (chat_history.jsonl holds
// the exact messages the model saw, including the tool images; events.jsonl holds the timings).
//
// Prerequisites: the plugin installed and enabled in Grok Build; an xAI key in XAI_API_KEY (or
// `grok login`); the demo project served by `node demo/agent-project.mjs --reset`.
//
// Usage: node demo/record-agent.mjs --project <dir> --out <dir> [--grok grok] [--max-turns 30]
// Writes <out>/transcript.json, <out>/img-*.png, <out>/turn-*.jsonl, replacing those of an earlier run.
// Other files in <out> are left alone.
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearRun } from './clear-run.mjs';

const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const project = path.resolve(arg('--project', 'demo/agent-project'));
const out = path.resolve(arg('--out', 'demo/out'));
const grok = arg('--grok', 'grok');
const maxTurns = arg('--max-turns', '30');
const grokHome = process.env.GROK_HOME || path.join(os.homedir(), '.grok');

const PROMPTS = [
  '/3d-why-blank http://localhost:5173/ (my product page shows the antique camera as a black silhouette). Find out why and fix index.html.',
  "/3d-optimize public/models/camera.glb (17 MB, too heavy for a product page). Optimize it for the web, check nothing visible changed, and point index.html at the optimized file.",
  '/3d-see public/models/camera.web.glb',
];

const sid = crypto.randomUUID();
const head0 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: project, encoding: 'utf8' }).trim();
const version = execFileSync(grok, ['--version'], { encoding: 'utf8' }).trim();
clearRun(out);
const turns = [];
for (const [i, prompt] of PROMPTS.entries()) {
  const t = Date.now();
  process.stderr.write(`turn ${i + 1}: ${prompt}\n`);
  const r = spawnSync(
    grok,
    ['-p', prompt, ...(i === 0 ? ['--session-id', sid] : ['--resume', sid]), '--output-format', 'stream-json', '--always-approve', '--max-turns', maxTurns, '--disable-web-search', '--no-memory'],
    { cwd: project, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 1_800_000 },
  );
  fs.writeFileSync(path.join(out, `turn-${i + 1}.jsonl`), r.stdout);
  const result = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === 'result');
  turns.push({ prompt, exit: r.status, ms: Date.now() - t, result: result?.subtype ?? 'none', usage: result?.usage ?? null });
  process.stderr.write(`  exit ${r.status} (${result?.subtype}) in ${((Date.now() - t) / 1000).toFixed(0)} s\n`);
  if (r.status !== 0) process.stderr.write(r.stderr.slice(-2000));
}

// Grok's session files for this run.
const sdir = path.join(grokHome, 'sessions', encodeURIComponent(project), sid);
const history = fs.readFileSync(path.join(sdir, 'chat_history.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const events = fs.readFileSync(path.join(sdir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const usage = JSON.parse(execFileSync(grok, ['usage', sid], { cwd: project, encoding: 'utf8' }));
const durations = new Map(events.filter((e) => e.type === 'tool_completed' && e.tool_call_id).map((e) => [e.tool_call_id, e.duration_ms]));
const decodeErrors = events.filter((e) => e.type === 'mcp_transport_decode_error');
const turnStarts = events.filter((e) => e.type === 'turn_started').map((e) => Date.parse(e.ts));
const at = (ts) => (ts ? Date.parse(ts) - turnStarts[0] : null);

// The model's view of the session, step by step.
const steps = [];
const calls = new Map();
let imgN = 0;
let turn = 0;
for (const m of history) {
  if (m.type === 'user') {
    const text = (m.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const q = /<user_query>\n?([\s\S]*?)\n?<\/user_query>/.exec(text);
    if (q) steps.push({ kind: 'user', turn: ++turn, text: q[1].trim() });
    for (const c of m.content ?? []) {
      if (c.type !== 'image') continue;
      const mm = /^data:(image\/\w+);base64,(.*)$/.exec(c.url ?? '');
      if (!mm) continue;
      const file = `img-${++imgN}.${mm[1].split('/')[1]}`;
      fs.writeFileSync(path.join(out, file), Buffer.from(mm[2], 'base64'));
      // Grok sends tool images as a user message right after the tool result.
      const last = [...steps].reverse().find((s) => s.kind === 'call');
      if (last) last.images.push(file);
    }
  } else if (m.type === 'assistant') {
    if (m.content && m.content.trim()) steps.push({ kind: 'assistant', turn, text: m.content.trim() });
    for (const tc of m.tool_calls ?? []) {
      let a;
      try {
        a = JSON.parse(tc.arguments);
      } catch {
        a = { raw: tc.arguments };
      }
      const mcp = tc.name === 'use_tool' && typeof a.tool_name === 'string' && a.tool_name.startsWith('threews__');
      const step = { kind: 'call', turn, id: tc.id, tool: mcp ? a.tool_name.slice('threews__'.length) : tc.name, mcp, args: mcp ? a.tool_input : a, ms: durations.get(tc.id) ?? null, result: '', images: [] };
      calls.set(tc.id, step);
      steps.push(step);
    }
  } else if (m.type === 'tool_result') {
    const s = calls.get(m.tool_call_id);
    if (s) s.result = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
  }
}
// The agent's own edits, as diffs against the commit it started from.
const diff = execFileSync('git', ['diff', head0, '--', 'index.html'], { cwd: project, encoding: 'utf8' });
const files = execFileSync('git', ['status', '--short'], { cwd: project, encoding: 'utf8' });

const transcript = {
  recordedAt: new Date().toISOString(),
  agent: { cli: version, model: usage.session?.primaryModelId ?? null, mode: 'headless (grok -p, stream-json, --always-approve)', plugin: 'three-ws-3d-toolkit, installed from GitHub with grok plugin marketplace add' },
  turns,
  usage: { costUsd: (usage.session?.costUsdTicks ?? 0) / 1e10, modelCalls: usage.session?.modelCalls ?? null, inputTokens: usage.session?.inputTokens ?? null, cachedReadTokens: usage.session?.cachedReadTokens ?? null, outputTokens: usage.session?.outputTokens ?? null },
  mcpDecodeErrors: decodeErrors.length,
  firstEventAt: at(events[0]?.ts),
  steps,
  diff,
  files,
};
// Local paths stay out of the published transcript.
const scrub = (s) => s.split(project).join('<project>').split(os.homedir()).join('~');
fs.writeFileSync(path.join(out, 'transcript.json'), scrub(JSON.stringify(transcript, null, 2)));
process.stderr.write(
  `wrote ${path.join(out, 'transcript.json')}: ${steps.length} steps, ${imgN} images, ${steps.filter((s) => s.kind === 'call' && s.mcp).length} toolkit calls, $${transcript.usage.costUsd.toFixed(4)}, ${decodeErrors.length} MCP decode errors\n`,
);
