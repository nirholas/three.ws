import { request } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { makeConfig } from '../../src/config.js';
import { DownloadStore } from '../../src/http/downloads.js';
import { startHttp } from '../../src/http/server.js';
import { DROPS_TEXT_WITH_STRUCTURED, toResult } from '../../src/server.js';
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

  it('answers requests it cannot make sense of, and keeps serving', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      // fetch() tidies the path up first, so these go through node:http.
      const status = (path: string) =>
        new Promise<number>((resolve, reject) => {
          const req = request({ host: '127.0.0.1', port: new URL(h.url).port, path, timeout: 5_000 }, (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          });
          req.on('timeout', () => req.destroy(new Error(`no answer for ${path}`)));
          req.on('error', reject);
          req.end();
        });
      expect(await status('//')).toBe(400);
      expect(await status('//:x/mcp')).toBe(400);
      expect(await status('/health')).toBe(200);
      // A tool name that is an object which cannot be turned into a string.
      const odd = await post(h.url, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: { toString: 1, valueOf: 1 } } }, {});
      expect(odd.status).toBeLessThan(600);
      expect((await fetch(h.url.replace('/mcp', '/health'))).status).toBe(200);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  }, 15_000);
});

describe('client address behind a proxy', () => {
  // Statuses of 9 requests from one client that sends a new CF-Connecting-IP and a new first
  // X-Forwarded-For hop each time; the proxy appends the address it saw.
  const statuses = async (trustProxy: boolean | 'cloudflare', headers: (i: number) => Record<string, string>) => {
    const h = await startHttp(makeConfig({ mode: 'remote' }), { port: 0, host: '127.0.0.1', trustProxy, rate: { perKeyPerMinute: 0.5, perIpPerMinute: 0.5, burst: 6 } });
    try {
      const out: number[] = [];
      for (let i = 0; i < 9; i++) out.push((await post(h.url, init(), headers(i))).status);
      return out;
    } finally {
      await h.close();
    }
  };
  const rotating = (i: number) => ({ 'cf-connecting-ip': `203.0.113.${i}`, 'x-forwarded-for': `198.51.100.${i}, 192.0.2.7` });

  it('goes by the hop the proxy added, not by headers the client can set', async () => {
    expect(await statuses(true, rotating)).toContain(429);
    expect(await statuses(true, (i) => ({ 'cf-connecting-ip': `203.0.113.${i}` }))).toContain(429);
  });

  it('tells clients of one proxy apart', async () => {
    expect(await statuses(true, (i) => ({ 'x-forwarded-for': `192.0.2.${i}` }))).not.toContain(429);
  });

  it('goes by CF-Connecting-IP when the proxy is Cloudflare', async () => {
    expect(await statuses('cloudflare', rotating)).not.toContain(429);
    expect(await statuses('cloudflare', (i) => ({ 'cf-connecting-ip': '203.0.113.9', 'x-forwarded-for': `192.0.2.${i}` }))).toContain(429);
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

  it('serves a produced file at a short-lived download URL', async () => {
    const glb = Buffer.from('glTF fake body for the download test');
    const put = h.downloads!.put('Fox.web.glb', 'model/gltf-binary', glb)!;
    const base = h.url.replace(/\/mcp$/, '');
    const ok = await fetch(`${base}/dl/${put.token}/Fox.web.glb`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-disposition')).toBe('attachment; filename="Fox.web.glb"');
    expect(ok.headers.get('cache-control')).toMatch(/no-store/);
    expect(Buffer.from(await ok.arrayBuffer()).equals(glb)).toBe(true);
    expect((await fetch(`${base}/dl/${put.token}/other.glb`)).status).toBe(404);
    expect((await fetch(`${base}/dl/${'A'.repeat(22)}/Fox.web.glb`)).status).toBe(404);
  });
});

describe('hosted results as download links', () => {
  it('toResult swaps the embedded file for a link when the server can publish it', () => {
    const out = { text: 'Optimized.', blobs: [{ uri: 'file:///Fox.web.glb', mimeType: 'model/gltf-binary', data: Buffer.alloc(2048) }], data: { preset: 'web' } };
    const linked = toResult(out, (b) => ({ url: `https://h.example/dl/tok/${b.uri.split('/').pop()}`, name: 'Fox.web.glb', expiresAt: Date.now() + 15 * 60_000 }));
    expect(linked.content.some((c) => c.type === 'resource')).toBe(false);
    const text = linked.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
    expect(text).toMatch(/Download Fox\.web\.glb \(2\.0 KB \(2,048 bytes\)\): https:\/\/h\.example\/dl\/tok\/Fox\.web\.glb/);
    expect(text).toMatch(/works for 15 minutes/);
    expect(linked.structuredContent).toMatchObject({ preset: 'web', downloads: [{ name: 'Fox.web.glb', bytes: 2048 }] });
    // The text is repeated in structuredContent only for clients that drop it (Claude Code).
    expect(linked.structuredContent).not.toHaveProperty('summary');
    expect(toResult(out, undefined, true).structuredContent).toMatchObject({ summary: 'Optimized.', preset: 'web' });
    expect(DROPS_TEXT_WITH_STRUCTURED.test('claude-code 2.1.353')).toBe(true);
    expect(DROPS_TEXT_WITH_STRUCTURED.test('grok-build 1.0.116')).toBe(false);
    const embedded = toResult(out);
    expect(embedded.content.some((c) => c.type === 'resource')).toBe(true);
  });

  it('the store expires files and evicts the oldest when full', async () => {
    const store = new DownloadStore(50, 10, 2);
    const a = store.put('a.glb', 'x', Buffer.alloc(4))!;
    const b = store.put('b.glb', 'x', Buffer.alloc(4))!;
    store.put('c.glb', 'x', Buffer.alloc(4));
    expect(store.get(a.token)).toBeNull();
    expect(store.get(b.token)).not.toBeNull();
    expect(store.put('huge.glb', 'x', Buffer.alloc(11))).toBeNull();
    await new Promise((r) => setTimeout(r, 80));
    expect(store.get(b.token)).toBeNull();
    store.close();
  });
});
