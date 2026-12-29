#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { makeConfig } from './config.js';
import { createServer } from './server.js';
import { routeConsoleToStderr } from './stdio-guard.js';
import { VERSION } from './version.js';

const HELP = `three-ws-3d-toolkit ${VERSION}
MCP server that lets coding agents see and fix web 3D: render, inspect, validate,
optimize and embed glTF/GLB/OBJ/STL/PLY models, and debug blank three.js canvases.

Usage:
  three-ws-3d-toolkit [options]              stdio MCP server (default; for Cursor, Grok Build, Claude Code)
  three-ws-3d-toolkit --http [options]       Streamable HTTP MCP server at /mcp
  three-ws-3d-toolkit install-browser        download the headless Chromium used for rendering

Options:
  --root <dir>         workspace root; file paths are confined to it (default: current directory)
  --http               serve Streamable HTTP instead of stdio
  --port <n>           HTTP port (default 8787, or $PORT)
  --host <addr>        HTTP bind address (default 127.0.0.1; remote mode default 0.0.0.0)
  --remote             hosted mode: URLs only, no file access; screenshot_scene off unless --allow-host
  --allow-host <host>  let screenshot_scene open this host (repeatable; "*.example.com" allowed)
  --public-host <h>    HTTP Host header to accept (repeatable), e.g. 3d-toolkit.three.ws
  --trust-proxy        rate limit by the last X-Forwarded-For hop (behind a proxy you control);
                       --trust-proxy=cloudflare uses CF-Connecting-IP (reachable only through Cloudflare)
  --chromium <path>    Chrome/Chromium executable to use
  --concurrency <n>    pages rendering at once (default 1 local, 2 remote)
  -v, --version        print the version
  -h, --help           print this help

Environment: THREE_WS_3D_ROOT, THREE_WS_3D_MODE=remote, THREE_WS_3D_ALLOW_HOSTS (comma list),
THREE_WS_3D_PUBLIC_HOSTS, THREE_WS_3D_TRUST_PROXY=1 or cloudflare, THREE_WS_3D_CHROMIUM,
THREE_WS_3D_NO_SANDBOX=1 (run Chromium without its sandbox, for hosts that do not allow it), PORT.`;

const PKG = `@three-ws/3d-toolkit@${VERSION}`;
const TTY_HINT = `
This is an MCP server: it is now waiting for an AI coding tool to talk to it on stdin, so
nothing more will happen here. Press Ctrl+C to quit, then add it to your agent instead:

  Claude Code   claude mcp add threews -- npx -y ${PKG}
  Cursor        .cursor/mcp.json: {"mcpServers":{"threews":{"command":"npx","args":["-y","${PKG}"]}}}
  Grok Build    grok plugin marketplace add nirholas/three-ws-3d-toolkit
                then grok plugin install three-ws-3d-toolkit --trust

Run this once first to download the headless Chromium used for rendering:

  npx -y ${PKG} install-browser

More: https://github.com/nirholas/three-ws-3d-toolkit#readme
`;

function parse(argv: string[]) {
  const o: Record<string, string | boolean | string[]> = {};
  const multi = new Set(['allow-host', 'public-host']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('-')) {
      o._ = [...((o._ as string[] | undefined) ?? []), a];
      continue;
    }
    const [k, inline] = a.replace(/^-+/, '').split('=', 2);
    const takesValue = ['root', 'port', 'host', 'allow-host', 'public-host', 'chromium', 'concurrency'].includes(k);
    const v = takesValue ? (inline ?? argv[++i]) : k === 'trust-proxy' ? (inline ?? true) : true;
    if (takesValue && (v === undefined || v === true)) throw new Error(`--${k} needs a value`);
    if (multi.has(k)) o[k] = [...((o[k] as string[]) ?? []), ...String(v).split(',')];
    else o[k] = v;
  }
  return o;
}

function positiveInt(v: unknown, flag: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 64) {
    process.stderr.write(`${flag} must be a whole number from 1 to 64 (got ${String(v)}).\n`);
    process.exit(2);
  }
  return n;
}

/** What --trust-proxy or THREE_WS_3D_TRUST_PROXY asks for. A typo stops the start: read as "off", every client behind the proxy would share one rate limit. */
function trustProxy(v: unknown, name: string): boolean | 'cloudflare' {
  const s = String(v).trim().toLowerCase();
  if (s === 'cloudflare') return s;
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  process.stderr.write(`${name} must be true, false or cloudflare (got "${String(v)}").\n`);
  process.exit(2);
}

// A stray rejection must never take down a server other clients are using.
process.on('unhandledRejection', (e) => {
  process.stderr.write(`[3d-toolkit] unhandled rejection: ${(e as Error)?.stack ?? e}\n`);
});

async function main() {
  let o: ReturnType<typeof parse>;
  try {
    o = parse(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n\n${HELP}\n`);
    process.exit(2);
  }
  if (o.h || o.help) {
    process.stdout.write(HELP + '\n');
    return;
  }
  if (o.v || o.version) {
    process.stdout.write(VERSION + '\n');
    return;
  }
  const cmd = (o._ as string[] | undefined)?.[0];
  if (cmd === 'install-browser') {
    const require = createRequire(import.meta.url);
    const cli = path.join(path.dirname(require.resolve('playwright-core/package.json')), 'cli.js');
    // Playwright prints a box telling npx users to "npm install @playwright/test" whenever its
    // script path contains "_npx", which is always true under `npx @three-ws/3d-toolkit`. That
    // advice is for Playwright test projects, not for us, so run its CLI under a neutral name.
    process.stderr.write(`Installing the headless Chromium that 3d-toolkit renders with (once per machine, about 290 MB on disk; nothing is downloaded if it is already there)...\n`);
    const r = spawnSync(process.execPath, ['-e', 'process.argv.splice(1, 0, "three-ws-3d-toolkit"); require(process.env.TK_PLAYWRIGHT_CLI)', 'install', 'chromium-headless-shell'], {
      stdio: 'inherit',
      env: { ...process.env, TK_PLAYWRIGHT_CLI: cli },
    });
    if (r.status === 0) {
      process.stderr.write(
        `\nDone: headless Chromium is installed, so render_model, compare_models, optimize_model and screenshot_scene can render.\n` +
          `Next, add the server to your agent, e.g. Claude Code:\n  claude mcp add threews -- npx -y @three-ws/3d-toolkit@${VERSION}\n`,
      );
    } else {
      process.stderr.write(`\nThe Chromium download failed (exit ${r.status ?? r.signal}). Check your network or proxy and run this again, or set THREE_WS_3D_CHROMIUM to an installed Chrome/Chromium.\n`);
    }
    process.exit(r.status ?? 1);
  }
  if (cmd) {
    process.stderr.write(`Unknown command "${cmd}".\n\n${HELP}\n`);
    process.exit(2);
  }

  const env = process.env;
  const remote = o.remote === true || env.THREE_WS_3D_MODE === 'remote';
  const list = (v: unknown, e?: string) => [...((v as string[]) ?? []), ...(e ? e.split(',') : [])].map((s) => s.trim()).filter(Boolean);
  const config = makeConfig({
    mode: remote ? 'remote' : 'local',
    // Only an explicit choice counts as explicit; otherwise the cwd is used and checked (see rootProblem).
    root: remote ? undefined : ((o.root as string | undefined) ?? env.THREE_WS_3D_ROOT ?? undefined),
    allowHosts: list(o['allow-host'], env.THREE_WS_3D_ALLOW_HOSTS),
    chromiumPath: (o.chromium as string) ?? env.THREE_WS_3D_CHROMIUM,
    renderConcurrency: o.concurrency !== undefined ? positiveInt(o.concurrency, '--concurrency') : undefined,
  });

  if (o.http || remote) {
    const proxy = o['trust-proxy'] !== undefined ? trustProxy(o['trust-proxy'], '--trust-proxy') : trustProxy(env.THREE_WS_3D_TRUST_PROXY || false, 'THREE_WS_3D_TRUST_PROXY');
    const port = Number(o.port ?? env.PORT ?? 8787);
    const host = (o.host as string) ?? (remote ? '0.0.0.0' : '127.0.0.1');
    // Local mode reads and writes the workspace and opens localhost pages, with no authentication:
    // it must not be reachable from other machines.
    if (!remote && !['127.0.0.1', '::1', 'localhost'].includes(host)) {
      process.stderr.write(`Local HTTP mode only binds to a loopback address (got --host ${host}): it gives workspace file access without authentication. Use --remote for a network-facing server.\n`);
      process.exit(2);
    }
    const { startHttp } = await import('./http/server.js');
    const h = await startHttp(config, {
      port,
      host,
      trustProxy: proxy,
      publicHosts: list(o['public-host'], env.THREE_WS_3D_PUBLIC_HOSTS).map((s) => s.toLowerCase()),
    });
    process.stderr.write(`[3d-toolkit] ${VERSION} ${config.mode} mode, Streamable HTTP on ${h.url}${config.root ? `, workspace ${config.root}` : ''}\n`);
    const stop = async () => {
      await h.close();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return;
  }

  routeConsoleToStderr();
  const { server, close } = createServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`[3d-toolkit] ${VERSION} stdio, workspace ${config.root}\n`);
  // Someone ran it by hand: it is waiting for an MCP client on stdin, which looks like a hang.
  // Explain on stderr only, so stdout stays pure JSON-RPC.
  if (process.stdin.isTTY) process.stderr.write(TTY_HINT);
  let stopping: Promise<void> | null = null;
  const stop = () =>
    (stopping ??= (async () => {
      // Never hang on the way out: if closing the browser stalls, exit anyway (Playwright kills
      // the Chromium it launched when this process exits).
      setTimeout(() => process.exit(0), 5_000).unref();
      await close().catch(() => {});
      process.exit(0);
    })());
  transport.onclose = () => void stop();
  // The SDK's StdioServerTransport does not watch for stdin ending, so a client that exits never
  // triggers onclose. Once a render has started Chromium, its handles keep Node alive, and the
  // server and browser would outlive the agent session. End of input means the client is gone.
  process.stdin.once('end', () => void stop());
  process.stdin.once('close', () => void stop());
  process.stdin.once('error', () => void stop());
  // A client that went away also breaks stdout: writing a late result must not crash or hang us.
  process.stdout.on('error', () => void stop());
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void stop());
}

main().catch((e) => {
  process.stderr.write(`[3d-toolkit] fatal: ${(e as Error).stack ?? e}\n`);
  process.exit(1);
});
