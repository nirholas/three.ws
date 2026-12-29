import crypto from 'node:crypto';
import http from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { ToolkitConfig } from '../config.js';
import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_ROOT, RenderEngine } from '../render/engine.js';
import { createServer, ICON_URL, SITE_URL } from '../server.js';
import { DownloadStore, downloadName } from './downloads.js';
import type { ResolveFn } from '../security/ssrf.js';
import { VERSION } from '../version.js';

export interface HttpOptions {
  port: number;
  host: string;
  /**
   * Take the client address from the proxy's headers (only behind a proxy you control). true: the last
   * X-Forwarded-For hop. 'cloudflare': CF-Connecting-IP, for a server reachable only through Cloudflare.
   */
  trustProxy?: boolean | 'cloudflare';
  /** Public host names this server answers to (Host header check). Empty = loopback names only, or any in remote mode. */
  publicHosts?: string[];
  rate?: Partial<RateConfig>;
  maxInFlight?: number;
  resolve?: ResolveFn;
  /** Path for the MCP endpoint. */
  path?: string;
}

export interface RateConfig {
  /** Tokens per minute for one client key (bearer token or session). */
  perKeyPerMinute: number;
  /** Ceiling per IP: shared agent platforms send many users from one IP, so keep this generous. */
  perIpPerMinute: number;
  burst: number;
}

const DEFAULT_RATE: RateConfig = { perKeyPerMinute: 120, perIpPerMinute: 1200, burst: 60 };
/** Tool calls that launch the renderer cost more than metadata calls. */
const HEAVY = new Set(['render_model', 'compare_models', 'optimize_model', 'screenshot_scene']);
const MAX_BODY = 1024 * 1024;

class Buckets {
  private m = new Map<string, { tokens: number; at: number }>();
  constructor(
    private perMinute: number,
    private burst: number,
  ) {}
  take(key: string, cost: number): { ok: boolean; retryAfter: number } {
    const now = Date.now();
    const rate = this.perMinute / 60_000;
    const b = this.m.get(key) ?? { tokens: this.burst, at: now };
    b.tokens = Math.min(this.burst, b.tokens + (now - b.at) * rate);
    b.at = now;
    if (b.tokens >= cost) {
      b.tokens -= cost;
      this.m.set(key, b);
      return { ok: true, retryAfter: 0 };
    }
    this.m.set(key, b);
    return { ok: false, retryAfter: Math.ceil((cost - b.tokens) / rate / 1000) };
  }
  sweep(): void {
    const cutoff = Date.now() - 10 * 60_000;
    for (const [k, v] of this.m) if (v.at < cutoff) this.m.delete(k);
  }
}

function clientIp(req: http.IncomingMessage, trustProxy: HttpOptions['trustProxy']): string {
  if (trustProxy) {
    // Cloudflare overwrites CF-Connecting-IP at its edge; other proxies pass on whatever the client
    // sent. For those, trust only the last X-Forwarded-For hop: the one our proxy appended.
    // Earlier entries are the client's too.
    const cf = req.headers['cf-connecting-ip'];
    if (trustProxy === 'cloudflare' && typeof cf === 'string' && cf) return cf.trim();
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string' && xff) return xff.split(',').at(-1)!.trim();
  }
  return req.socket.remoteAddress ?? 'unknown';
}

const LOOPBACK_NAMES = ['localhost', '127.0.0.1', '[::1]'];

function hostAllowed(req: http.IncomingMessage, config: ToolkitConfig, opts: HttpOptions, port: number): boolean {
  const host = String(req.headers.host ?? '').toLowerCase();
  const name = host.replace(/:\d+$/, '');
  if (opts.publicHosts?.length) return opts.publicHosts.includes(name) || LOOPBACK_NAMES.includes(name);
  if (config.mode === 'remote') return true;
  return LOOPBACK_NAMES.some((h) => host === `${h}:${port}` || host === h);
}

function originAllowed(req: http.IncomingMessage, config: ToolkitConfig): boolean {
  const origin = req.headers.origin;
  if (!origin || config.mode === 'remote') return true;
  // Local mode: a web page the user visits must not be able to drive the local server.
  try {
    const u = new URL(origin);
    return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  } catch {
    return false;
  }
}

/** The origin clients reach this server at, for download links (the Host header was checked by hostAllowed). */
function publicBase(req: http.IncomingMessage, config: ToolkitConfig, opts: HttpOptions): string {
  const host = String(req.headers.host ?? 'localhost').toLowerCase();
  const name = host.replace(/:\d+$/, '');
  const fwd = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  let proto = 'http';
  if (opts.trustProxy && (fwd === 'https' || fwd === 'http')) proto = fwd;
  else if (opts.publicHosts?.includes(name) && !LOOPBACK_NAMES.includes(name)) proto = 'https';
  return `${proto}://${host}`;
}

function send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) return;
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

/**
 * Read a JSON body with a 1 MB cap. Past the cap the rest is discarded (up to 8 MB) so the client
 * gets a clean 413 instead of a reset; beyond 8 MB the connection is dropped.
 */
function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    let over = false;
    req.on('data', (c: Buffer) => {
      n += c.length;
      if (n > MAX_BODY) {
        over = true;
        chunks.length = 0;
        if (n > 8 * MAX_BODY) {
          req.destroy();
          reject(Object.assign(new Error('body too large'), { status: 413 }));
        }
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (over) return reject(Object.assign(new Error('Request body is larger than 1 MB.'), { status: 413 }));
      try {
        resolve(n ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined);
      } catch {
        reject(Object.assign(new Error('invalid JSON'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function costOf(body: unknown): number {
  const msgs = Array.isArray(body) ? body : [body];
  let c = 0;
  for (const m of msgs) {
    const msg = m as { method?: string; params?: { name?: string } } | null;
    if (msg?.method === 'tools/call') c += HEAVY.has(msg.params?.name as string) ? 10 : 2;
    else c += 1;
  }
  return Math.max(1, c);
}

/**
 * Streamable HTTP (MCP 2025-06-18 and later) in stateless mode: every POST gets a fresh
 * server + transport; nothing about a client survives the request. One browser engine
 * is shared across requests.
 */
export async function startHttp(
  config: ToolkitConfig,
  opts: HttpOptions,
): Promise<{ server: http.Server; engine: RenderEngine; downloads: DownloadStore | null; url: string; close: () => Promise<void> }> {
  const engine = new RenderEngine(config);
  // Hosted mode has no workspace to write results into: optimize_model and convert_model results
  // are served from memory for a few minutes instead. Local HTTP mode writes into the workspace.
  const downloads = config.mode === 'remote' ? new DownloadStore() : null;
  const mcpPath = opts.path ?? '/mcp';
  const rate = { ...DEFAULT_RATE, ...(opts.rate ?? {}) };
  const keyBuckets = new Buckets(rate.perKeyPerMinute, rate.burst);
  const ipBuckets = new Buckets(rate.perIpPerMinute, Math.max(rate.burst, rate.perIpPerMinute / 4));
  const maxInFlight = opts.maxInFlight ?? 16;
  let inFlight = 0;
  // Tool work still running, including work whose client hung up (it is cancelled, but a decoder
  // or validator may take a moment to stop). Counted against the same ceiling.
  let workInFlight = 0;
  const trackWork = (w: Promise<unknown>) => {
    workInFlight++;
    void w.finally(() => workInFlight--);
  };
  let boundPort = opts.port;
  const sweeper = setInterval(() => {
    keyBuckets.sweep();
    ipBuckets.sweep();
  }, 60_000);
  sweeper.unref();

  const cors: Record<string, string> =
    config.mode === 'remote'
      ? {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
          'access-control-allow-headers': 'content-type, authorization, mcp-protocol-version, mcp-session-id, last-event-id',
          'access-control-expose-headers': 'mcp-session-id, mcp-protocol-version',
          'access-control-max-age': '86400',
        }
      : {};

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://local');
    } catch {
      return send(res, 400, { error: 'bad request path' });
    }
    for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
    res.setHeader('x-content-type-options', 'nosniff');
    if (!hostAllowed(req, config, opts, boundPort)) return send(res, 421, { error: 'host not allowed' });
    if (!originAllowed(req, config)) return send(res, 403, { error: 'origin not allowed' });
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    if (url.pathname === '/health' || url.pathname === '/healthz') {
      return send(res, 200, { status: 'ok', name: 'three-ws-3d-toolkit', version: VERSION, mode: config.mode, inFlight, workInFlight });
    }
    if ((url.pathname === '/apple-touch-icon.png' || url.pathname === '/icon.png') && req.method === 'GET') {
      const file = path.join(PACKAGE_ROOT, 'assets', url.pathname === '/icon.png' ? 'logo.png' : 'apple-touch-icon.png');
      if (!fs.existsSync(file)) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' });
      return res.end(fs.readFileSync(file));
    }
    if (url.pathname === '/' && req.method === 'GET' && /text\/html/.test(String(req.headers.accept ?? ''))) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(landingHtml(mcpPath));
    }
    if (url.pathname === '/' && req.method === 'GET') {
      return send(res, 200, {
        name: 'three-ws-3d-toolkit',
        version: VERSION,
        description: 'MCP server: render, inspect, validate and optimize glTF models; debug blank three.js canvases.',
        mcp: mcpPath,
        transport: 'streamable-http',
        source: 'https://github.com/nirholas/three-ws-3d-toolkit',
      });
    }
    const dl = /^\/dl\/([\w-]{22})\/([\w.-]{1,100})$/.exec(url.pathname);
    if (dl && downloads && (req.method === 'GET' || req.method === 'HEAD')) {
      const ip = clientIp(req, opts.trustProxy);
      const check = ipBuckets.take(`ip:${ip}`, 1);
      if (!check.ok) return send(res, 429, { error: `Rate limited. Retry in ${check.retryAfter} s.` }, { 'retry-after': String(check.retryAfter) });
      const d = downloads.get(dl[1]);
      if (!d || d.name !== dl[2]) return send(res, 404, { error: 'This download link has expired or never existed. Run the tool again for a new one.' });
      res.writeHead(200, {
        'content-type': d.mimeType,
        'content-length': String(d.data.length),
        'content-disposition': `attachment; filename="${d.name}"`,
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex',
      });
      return res.end(req.method === 'HEAD' ? undefined : d.data);
    }
    if (url.pathname !== mcpPath) return send(res, 404, { error: 'not found' });
    if (req.method !== 'POST') {
      // Stateless server: no server-initiated SSE stream and no sessions to delete.
      return send(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed. POST JSON-RPC to this endpoint.' }, id: null }, { allow: 'POST, OPTIONS' });
    }

    let body: unknown;
    try {
      body = await readBody(req);
    } catch (e) {
      const status = (e as { status?: number }).status ?? 400;
      return send(res, status, { jsonrpc: '2.0', error: { code: -32700, message: (e as Error).message }, id: null });
    }

    const ip = clientIp(req, opts.trustProxy);
    const auth = req.headers.authorization;
    const session = req.headers['mcp-session-id'];
    const key = auth ? `t:${crypto.createHash('sha256').update(auth).digest('hex').slice(0, 32)}` : typeof session === 'string' && session ? `s:${session.slice(0, 128)}` : `ip:${ip}`;
    const cost = costOf(body);
    const ipCheck = ipBuckets.take(`ip:${ip}`, cost);
    const keyCheck = key.startsWith('ip:') ? ipCheck : keyBuckets.take(key, cost);
    if (!ipCheck.ok || !keyCheck.ok) {
      const retry = Math.max(ipCheck.retryAfter, keyCheck.retryAfter, 1);
      return send(res, 429, { jsonrpc: '2.0', error: { code: -32000, message: `Rate limited. Retry in ${retry} s.` }, id: null }, { 'retry-after': String(retry) });
    }
    if (inFlight >= maxInFlight || workInFlight >= maxInFlight) {
      return send(res, 503, { jsonrpc: '2.0', error: { code: -32000, message: 'Server busy. Retry shortly.' }, id: null }, { 'retry-after': '5' });
    }

    inFlight++;
    // The request's lifetime bounds the work: a client that hangs up stops its render too.
    const lifetime = new AbortController();
    const base = publicBase(req, config, opts);
    const publishBlob = downloads
      ? (b: { uri: string; mimeType: string; data: Buffer }) => {
          const name = downloadName(b.uri);
          const r = downloads.put(name, b.mimeType, b.data);
          return r ? { url: `${base}/dl/${r.token}/${name}`, name, expiresAt: r.expiresAt } : null;
        }
      : undefined;
    const { server: mcp } = createServer(config, { engine, resolve: opts.resolve, signal: lifetime.signal, trackWork, clientRoots: false, publishBlob, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200) });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      inFlight--;
      lifetime.abort();
      void transport.close().catch(() => {});
      void mcp.close().catch(() => {});
    };
    res.on('close', cleanup);
    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      process.stderr.write(`[3d-toolkit] http error: ${(e as Error).stack ?? e}\n`);
      send(res, 500, { jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
      cleanup();
    }
  };
  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      process.stderr.write(`[3d-toolkit] http error: ${(e as Error).stack ?? e}\n`);
      send(res, 500, { error: 'internal error' });
    });
  });
  server.requestTimeout = config.limits.requestTimeoutMs + 30_000;
  server.headersTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => resolve());
  });
  const addr = server.address();
  boundPort = typeof addr === 'object' && addr ? addr.port : opts.port;
  const shownHost = opts.host === '0.0.0.0' || opts.host === '::' ? 'localhost' : opts.host.includes(':') ? `[${opts.host}]` : opts.host;
  return {
    server,
    engine,
    downloads,
    url: `http://${shownHost}:${boundPort}${mcpPath}`,
    close: async () => {
      clearInterval(sweeper);
      await new Promise<void>((r) => server.close(() => r()));
      server.closeAllConnections?.();
      downloads?.close();
      await engine.close();
    },
  };
}

function landingHtml(mcpPath: string): string {
  const desc = 'Give coding agents eyes for web 3D: render, inspect, validate and optimize glTF models, and find out why a three.js canvas is blank. Remote MCP server.';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>three.ws 3D Toolkit: MCP server</title>
<meta name="description" content="${desc}">
<meta property="og:site_name" content="three.ws 3D Toolkit">
<meta property="og:title" content="three.ws 3D Toolkit">
<meta property="og:description" content="${desc}">
<meta property="og:image" content="${ICON_URL}">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="icon" href="/icon.png">
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem;color:#111}code{background:#f2f2f2;padding:.1em .3em;border-radius:4px}</style>
</head>
<body>
<h1>three.ws 3D Toolkit</h1>
<p>${desc}</p>
<p>MCP endpoint (Streamable HTTP): <code>${mcpPath}</code></p>
<p>Source, docs and the local plugin for Cursor, Grok Build and Claude Code: <a href="${SITE_URL}">${SITE_URL}</a></p>
</body>
</html>
`;
}
