import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { THREE_ROOT, mimeFor } from '../src/render/engine.js';
import { REPO } from './helpers.js';

/**
 * A tiny dev server for the broken test pages. Like Vite, unknown paths under /app/ fall back
 * to index.html with 200 OK (the "SPA fallback" that serves HTML for a missing .glb).
 * /slow/<ms>/<path> answers <path> after a delay.
 */
export async function startStatic(extraRoots: Array<[string, string]> = []): Promise<{ url: string; close: () => Promise<void> }> {
  const roots: Array<[string, string]> = [
    ...extraRoots,
    ['/three/', THREE_ROOT],
    ['/fixtures/', path.join(REPO, 'test', 'fixtures')],
    ['/', path.join(REPO, 'test', 'pages')],
  ];
  const hanging = new Set<http.ServerResponse>();
  const server = http.createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    // /slow/<ms>/<path>: the same file, answered after <ms> (a big asset on a slow connection).
    const slow = /^\/slow\/(\d{1,5})(\/.*)$/.exec(p);
    // /hang/...: a request that never gets an answer (a long-poll); closed when the server stops.
    if (p.startsWith('/hang/')) {
      hanging.add(res);
      res.on('close', () => hanging.delete(res));
      return;
    }
    if (slow) {
      await new Promise((r) => setTimeout(r, Number(slow[1])));
      p = slow[2];
    }
    if (p.startsWith('/app/')) {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><html><head><title>App</title></head><body><div id="root"></div></body></html>');
    }
    for (const [prefix, dir] of roots) {
      if (!p.startsWith(prefix)) continue;
      const file = path.join(dir, p.slice(prefix.length));
      if (!file.startsWith(dir)) break;
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'content-type': mimeFor(file) });
        return res.end(fs.readFileSync(file));
      }
      break;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => {
      for (const res of hanging) res.destroy();
      return new Promise((r) => server.close(() => r()));
    },
  };
}
