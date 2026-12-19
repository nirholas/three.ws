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
