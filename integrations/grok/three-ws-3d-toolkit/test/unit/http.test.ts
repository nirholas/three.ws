import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { makeConfig } from '../../src/config.js';
import { startHttp } from '../../src/http/server.js';
import { FIXTURES } from '../helpers.js';

type Started = Awaited<ReturnType<typeof startHttp>>;
const init = (version = '2025-06-18') => ({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: version, capabilities: {}, clientInfo: { name: 'raw', version: '1' } },
});
const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) });

describe('Streamable HTTP, local mode', () => {
  let h: Started;
  beforeAll(async () => {
    h = await startHttp(makeConfig({ root: FIXTURES }), { port: 0, host: '127.0.0.1' });
  });
  afterAll(() => h.close());

  it('official SDK client: initialize, list tools, call inspect_model', async () => {
    const c = new Client({ name: 'conformance', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(h.url)));
    const v = c.getServerVersion();
    expect(v?.name).toBe('three-ws-3d-toolkit');
    const tools = (await c.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(['audit_models', 'check_budget', 'compare_models', 'convert_model', 'generate_embed', 'inspect_model', 'optimize_model', 'render_model', 'screenshot_scene', 'validate_model']);
    for (const t of (await c.listTools()).tools) {
      expect(t.description!.length).toBeGreaterThan(80);
      expect(t.inputSchema.type).toBe('object');
      expect(t.annotations?.title).toBeTruthy();
    }
    const r = (await c.callTool({ name: 'inspect_model', arguments: { model: 'khronos/Box.glb' } })) as { content: Array<{ type: string; text: string }>; structuredContent?: { counts: { triangles: number } } };
    expect(r.content[0].text).toMatch(/12 triangles/);
    expect(r.structuredContent?.counts.triangles).toBe(12);
    const bad = (await c.callTool({ name: 'inspect_model', arguments: { model: '../../../../etc/passwd' } })) as { isError: boolean; content: Array<{ text: string }> };
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/outside the workspace/);
    await c.close();
  });

  it('negotiates protocol 2025-06-18 over raw HTTP', async () => {
    const res = await post(h.url, init('2025-06-18'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { protocolVersion: string; capabilities: { tools?: unknown } } };
    expect(body.result.protocolVersion).toBe('2025-06-18');
    expect(body.result.capabilities.tools).toBeTruthy();
  });

  it('health endpoint', async () => {
    const res = await fetch(h.url.replace('/mcp', '/health'));
    expect(((await res.json()) as { status: string }).status).toBe('ok');
  });

  it('rejects foreign Host headers (DNS rebinding) and browser origins', async () => {
    const port = new URL(h.url).port;
    const viaRaw = (headers: Record<string, string>) =>
      new Promise<number>((resolve, reject) => {
        import('node:http').then(({ request }) => {
          const req = request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers } }, (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          });
          req.on('error', reject);
          req.end(JSON.stringify(init()));
        });
      });
    expect(await viaRaw({ host: 'evil.example:' + port })).toBe(421);
    expect(await viaRaw({ host: `localhost:${port}`, origin: 'https://evil.example' })).toBe(403);
    expect(await viaRaw({ host: `localhost:${port}`, origin: `http://localhost:5173` })).toBe(200);
  });

  it('GET → 405, oversized body → 413, bad JSON → 400', async () => {
    expect((await fetch(h.url)).status).toBe(405);
    const big = await post(h.url, { jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(1_100_000) } });
    expect(big.status).toBe(413);
    const bad = await fetch(h.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
    expect(bad.status).toBe(400);
  });
});

describe('Streamable HTTP, remote mode', () => {
  let h: Started;
  beforeAll(async () => {
    h = await startHttp(makeConfig({ mode: 'remote' }), { port: 0, host: '127.0.0.1', rate: { perKeyPerMinute: 0.5, perIpPerMinute: 120, burst: 6 } });
  });
  afterAll(() => h.close());

  it('hides screenshot_scene without an allowlist and refuses file paths', async () => {
    const c = new Client({ name: 'remote', version: '1' });
    await c.connect(new StreamableHTTPClientTransport(new URL(h.url)));
    const names = (await c.listTools()).tools.map((t) => t.name);
    expect(names).not.toContain('screenshot_scene');
    expect(names).not.toContain('audit_models');
    const r = (await c.callTool({ name: 'inspect_model', arguments: { model: 'khronos/Box.glb' } })) as { isError: boolean; content: Array<{ text: string }> };
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toMatch(/remote mode: pass an https URL/);
    const ssrf = (await c.callTool({ name: 'inspect_model', arguments: { model: 'https://169.254.169.254/latest/meta-data/x.glb' } })) as { isError: boolean; content: Array<{ text: string }> };
    expect(ssrf.isError).toBe(true);
    expect(ssrf.content[0].text).toMatch(/non-public/);
    await c.close();
  });

  it('CORS for browser clients', async () => {
    const res = await fetch(h.url, { method: 'OPTIONS', headers: { origin: 'https://some.client', 'access-control-request-method': 'POST' } });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('rate limits per token, separately from other tokens on the same IP', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 9; i++) statuses.push((await post(h.url, init(), { authorization: 'Bearer agent-a' })).status);
    expect(statuses).toContain(429);
    // Another agent behind the same IP still gets through.
    expect((await post(h.url, init(), { authorization: 'Bearer agent-b' })).status).toBe(200);
    const limited = await post(h.url, init(), { authorization: 'Bearer agent-a' });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
