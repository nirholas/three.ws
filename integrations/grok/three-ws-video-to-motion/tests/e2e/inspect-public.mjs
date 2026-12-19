// Run grok-bot.directory's own MCP check (inspectMcpServer) against a server.
//
//   node tests/e2e/inspect-public.mjs https://motion.three.ws/mcp          # unmodified, as the directory runs it
//   node tests/e2e/inspect-public.mjs http://127.0.0.1:8080/mcp --local   # same code, localhost/http allowed
//
// Downloads packages/plugins/src/mcp-inspect.ts from cursor/community-plugins at a pinned commit (the code
// that grok-bot.directory runs on submission) and executes it with Node's built-in TypeScript support.
// With --local, three lines are patched so http:// and loopback addresses are accepted; nothing else changes.
// Exit code 0 only when the result is ok and lists our tools.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const COMMIT = '3fc94aabe4ff641fa1a76768f7f283cc65455bdb';
const SRC = `https://raw.githubusercontent.com/cursor/community-plugins/${COMMIT}/packages/plugins/src/mcp-inspect.ts`;
const url = process.argv[2];
const local = process.argv.includes('--local');
if (!url) {
  console.error('usage: node inspect-public.mjs <mcp-url> [--local]');
  process.exit(2);
}
let src = await (await fetch(SRC)).text();
if (local) {
  const a = 'export function publicHttpsUrl(raw: string): URL | null {\n  let url: URL;';
  const b = 'async function assertPublicHost(url: URL): Promise<void> {\n';
  if (!src.includes(a) || !src.includes(b)) throw new Error('upstream changed; re-check patch points');
  src = src
    .replace(a, a + '\n  { try { const u = new URL(String(raw ?? "").trim()); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; } }')
    .replace(b, b + '  return;\n');
}
const dir = mkdtempSync(join(tmpdir(), 'inspect-'));
const file = join(dir, 'mcp-inspect.ts');
writeFileSync(file, src);
const mod = await import(file);
const r = await mod.inspectMcpServer(url);
console.log(JSON.stringify(r, null, 2));
const tools = (r.tools || []).map((t) => t.name);
const want = ['create_motion_from_video', 'get_motion_job', 'retarget_motion', 'make_loop', 'list_rigs', 'list_sample_motions'];
const missing = want.filter((t) => !tools.includes(t));
if (!r.ok || missing.length || r.auth !== 'none') {
  console.error('FAIL', { ok: r.ok, auth: r.auth, missing });
  process.exit(1);
}
console.log(`PASS: ok, auth none, ${tools.length} tools${local ? ' (local mode)' : ''}`);
