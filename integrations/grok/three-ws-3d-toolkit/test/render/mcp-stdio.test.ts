import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { FIXTURES, REPO } from '../helpers.js';

const CLI = path.join(REPO, 'dist', 'cli.js');

describe('stdio transport (built CLI, official SDK client)', () => {
  let c: Client;
  beforeAll(async () => {
    if (!fs.existsSync(CLI)) execFileSync('npm', ['run', 'build'], { cwd: REPO, stdio: 'inherit' });
    c = new Client({ name: 'conformance-stdio', version: '1' });
    await c.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, '--root', FIXTURES], env: { ...process.env } as Record<string, string>, stderr: 'ignore' }));
  });
  afterAll(() => c?.close());

  it('lists the ten tools with schemas', async () => {
    const tools = (await c.listTools()).tools;
    expect(tools).toHaveLength(10);
    const render = tools.find((t) => t.name === 'render_model')!;
    expect(Object.keys(render.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(['model', 'views', 'size', 'mode', 'turntable', 'save_to']));
    expect(render.annotations?.readOnlyHint).toBe(false);
  });

  it('validate_model and check_budget return text', async () => {
    const v = (await c.callTool({ name: 'validate_model', arguments: { model: 'khronos/Fox.glb' } })) as { content: Array<{ text: string }> };
    expect(v.content[0].text).toMatch(/^VALID/);
    const b = (await c.callTool({ name: 'check_budget', arguments: { model: 'khronos/Fox.glb', budget: 'ar-scene-viewer' } })) as { content: Array<{ text: string }> };
    expect(b.content[0].text).toMatch(/PASS|OVER BUDGET/);
  });

  it('render_model returns a real MCP image content block', async () => {
    let progress = 0;
    const r = (await c.callTool({ name: 'render_model', arguments: { model: 'khronos/Box.glb', size: 128, views: ['front', 'three-quarter'] } }, undefined, { timeout: 30_000, resetTimeoutOnProgress: true, maxTotalTimeout: 280_000, onprogress: () => progress++ })) as { isError?: boolean; content: Array<{ type: string; mimeType?: string; data?: string; text?: string }> };
    expect(r.isError, r.content[0].text).toBeFalsy();
    const img = r.content.find((x) => x.type === 'image')!;
    expect(img.mimeType).toBe('image/png');
    expect(Buffer.from(img.data!, 'base64').subarray(1, 4).toString()).toBe('PNG');
  });

  it('bad arguments are reported as tool errors, not crashes', async () => {
    const r = (await c.callTool({ name: 'render_model', arguments: { model: 'nope.glb' } })) as { isError: boolean; content: Array<{ text: string }> };
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/not found/);
    await expect(c.callTool({ name: 'render_model', arguments: { size: 5 } })).resolves.toMatchObject({ isError: true });
  });
});

describe('CLI argument checks', () => {
  it('refuses a bad --concurrency and a non-loopback bind in local HTTP mode', async () => {
    const { spawnSync } = await import('node:child_process');
    const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', timeout: 30_000 });
    const c = run('--concurrency', 'abc');
    expect(c.status).toBe(2);
    expect(c.stderr).toMatch(/--concurrency must be a whole number/);
    const h = run('--http', '--host', '0.0.0.0', '--root', FIXTURES);
    expect(h.status).toBe(2);
    expect(h.stderr).toMatch(/only binds to a loopback address/);
  });
});

describe('stdout carries only JSON-RPC (raw stdio, no SDK client)', () => {
  // Found by the live Grok Build run: glTF-Transform logged "prune: Removed types..." and
  // "instance: No meshes..." with console.info, i.e. onto the MCP channel. The SDK client skips
  // lines that are not JSON, so the conformance tests above could not see it.
  it('optimize_model writes nothing but JSON-RPC messages to stdout', async () => {
    const { spawn } = await import('node:child_process');
    const os = await import('node:os');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tk-stdout-'));
    fs.copyFileSync(path.join(FIXTURES, 'khronos', 'Fox.glb'), path.join(root, 'fox.glb'));
    const child = spawn(process.execPath, [CLI, '--root', root], { stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.setEncoding('utf8');
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no optimize_model result; stdout so far:\n${out.slice(-2000)}`)), 280_000);
      child.stdout.on('data', (d: string) => {
        out += d;
        if (out.split('\n').some((l) => l.includes('"id":2') && l.includes('"result"'))) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + '\n');
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'optimize_model', arguments: { model: 'fox.glb', preset: 'web', size: 128 } } });
    try {
      await done;
    } finally {
      child.kill();
      fs.rmSync(root, { recursive: true, force: true });
    }
    const lines = out.split('\n').filter((l) => l.trim());
    const notJson = lines.filter((l) => {
      try {
        return (JSON.parse(l) as { jsonrpc?: string }).jsonrpc !== '2.0';
      } catch {
        return true;
      }
    });
    expect(notJson).toEqual([]);
    const result = JSON.parse(lines.find((l) => l.includes('"id":2'))!) as { result: { isError?: boolean; content: Array<{ text?: string }> } };
    expect(result.result.isError, result.result.content[0]?.text).toBeFalsy();
  }, 300_000);
});

describe('the server exits when its client goes away', () => {
  // Found by running Claude Code sessions against the npm package: the SDK's StdioServerTransport
  // never reports stdin closing, so after a render the open browser kept Node alive and every
  // finished agent session left a server and a headless Chromium behind (parent PID 1).
  it('stdin closing after a render ends the process and its Chromium', async () => {
    const { spawn, execFileSync: run } = await import('node:child_process');
    const child = spawn(process.execPath, [CLI, '--root', FIXTURES], { stdio: ['pipe', 'pipe', 'ignore'] });
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    let out = '';
    child.stdout.setEncoding('utf8');
    const rendered = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no render_model result; stdout so far:\n${out.slice(-2000)}`)), 280_000);
      child.stdout.on('data', (d: string) => {
        out += d;
        if (out.split('\n').some((l) => l.includes('"id":2') && l.includes('"result"'))) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + '\n');
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'render_model', arguments: { model: 'khronos/Box.glb', size: 128, views: ['front'] } } });
    const descendants = (root: number): number[] => {
      const rows = run('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
      const found: number[] = [];
      for (let frontier = [root]; frontier.length; ) {
        const next = rows.filter(([, ppid]) => frontier.includes(ppid)).map(([pid]) => pid);
        found.push(...next);
        frontier = next;
      }
      return found;
    };
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    try {
      await rendered;
      const browser = descendants(child.pid!);
      expect(browser.length, 'the render should have started a browser').toBeGreaterThan(0);
      child.stdin.end();
      const code = await Promise.race([exited, new Promise<'running'>((r) => setTimeout(() => r('running'), 15_000))]);
      expect(code, 'the server must exit within 15 s of stdin closing').toBe(0);
      const deadline = Date.now() + 10_000;
      while (browser.some(alive) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
      expect(browser.filter(alive), 'browser processes left running').toEqual([]);
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }, 300_000);
  it('a tool that does not render starts no browser, and SIGHUP ends the server', async () => {
    // A refused or read-only call used to warm up Chromium in the background anyway.
    const { spawn, execFileSync: run } = await import('node:child_process');
    const child = spawn(process.execPath, [CLI, '--root', FIXTURES], { stdio: ['pipe', 'pipe', 'ignore'] });
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    let out = '';
    child.stdout.setEncoding('utf8');
    const answered = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no inspect_model result; stdout so far:\n${out.slice(-2000)}`)), 60_000);
      child.stdout.on('data', (d: string) => {
        out += d;
        if (out.split('\n').some((l) => l.includes('"id":2') && l.includes('"result"'))) {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const send = (m: unknown) => child.stdin.write(JSON.stringify(m) + '\n');
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'inspect_model', arguments: { model: 'khronos/Box.glb' } } });
    try {
      await answered;
      await new Promise((r) => setTimeout(r, 1_500));
      const kids = run('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' })
        .trim()
        .split('\n')
        .map((l) => l.trim().split(/\s+/).map(Number))
        .filter(([, ppid]) => ppid === child.pid);
      expect(kids, 'inspect_model must not start Chromium').toEqual([]);
      child.kill('SIGHUP');
      const code = await Promise.race([exited, new Promise<'running'>((r) => setTimeout(() => r('running'), 10_000))]);
      expect(code, 'the server must exit on SIGHUP').toBe(0);
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
    }
  }, 120_000);
});
