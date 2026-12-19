import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { guardedFetch, hostMatches, isLoopbackHost, isPublicAddress, parseFetchUrl, type ResolveFn } from '../../src/security/ssrf.js';

const opts = { maxBytes: 1024, timeoutMs: 3000, maxRedirects: 2 };

describe('isPublicAddress', () => {
  it.each([
    ['8.8.8.8', true],
    ['1.1.1.1', true],
    ['2606:4700:4700::1111', true],
    ['127.0.0.1', false],
    ['10.1.2.3', false],
    ['172.16.0.1', false],
    ['172.31.255.255', false],
    ['172.32.0.1', true],
    ['192.168.1.1', false],
    ['169.254.169.254', false],
    ['100.100.100.200', false],
    ['0.0.0.0', false],
    ['224.0.0.1', false],
    ['255.255.255.255', false],
    ['::1', false],
    ['::', false],
    ['fe80::1', false],
    ['fd00:ec2::254', false],
    ['::ffff:127.0.0.1', false],
    ['::ffff:7f00:1', false],
    ['::ffff:8.8.8.8', true],
    ['64:ff9b::a9fe:a9fe', false],
    ['2002:7f00:0001::1', false],
    ['2001:db8::1', false],
    ['not-an-ip', false],
  ])('%s -> %s', (ip, expected) => {
    expect(isPublicAddress(ip)).toBe(expected);
  });
});

describe('url helpers', () => {
  it('parseFetchUrl allows https only by default and rejects credentials', () => {
    expect(parseFetchUrl('https://a.example/x.glb').hostname).toBe('a.example');
    expect(() => parseFetchUrl('http://a.example/x.glb')).toThrow(/https/);
    expect(() => parseFetchUrl('file:///etc/passwd')).toThrow(/https/);
    expect(() => parseFetchUrl('ftp://a.example/x')).toThrow(/https/);
    expect(() => parseFetchUrl('https://user:pw@a.example/x')).toThrow(/credentials/);
    expect(() => parseFetchUrl('not a url')).toThrow(/valid URL/);
  });
  it('loopback and host patterns', () => {
    expect(isLoopbackHost('localhost')).toBe(true);
    expect(isLoopbackHost('app.localhost')).toBe(true);
    expect(isLoopbackHost('127.0.0.5')).toBe(true);
    expect(isLoopbackHost('[::1]')).toBe(true);
    expect(isLoopbackHost('example.com')).toBe(false);
    expect(hostMatches('cdn.example.com', ['*.example.com'])).toBe(true);
    expect(hostMatches('example.com', ['*.example.com'])).toBe(false);
    expect(hostMatches('evil-example.com', ['*.example.com'])).toBe(false);
    expect(hostMatches('example.com', ['example.com'])).toBe(true);
  });
});

describe('guardedFetch', () => {
  let server: http.Server;
  let port = 0;
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/ok') return res.end('hello');
      if (req.url === '/big') return res.end(Buffer.alloc(5000));
      if (req.url === '/big-chunked') {
        res.write(Buffer.alloc(600));
        res.write(Buffer.alloc(600));
        return res.end();
      }
      if (req.url === '/redirect-loop') {
        res.writeHead(302, { location: '/redirect-loop' });
        return res.end();
      }
      if (req.url === '/redirect-metadata') {
        res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' });
        return res.end();
      }
      if (req.url === '/gzip') {
        res.writeHead(200, { 'content-encoding': 'gzip' });
        return res.end('xx');
      }
      if (req.url === '/slow') return setTimeout(() => res.end('late'), 5000);
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => server.close());

  const toLoopback: ResolveFn = async () => [{ address: '127.0.0.1', family: 4 }];
  const trusted = { ...opts, allowHttp: true, trustedHosts: ['assets.test'], resolve: toLoopback };

  it('blocks hosts that resolve to loopback (no trust)', async () => {
    await expect(guardedFetch(`http://assets.test:${port}/ok`, { ...opts, allowHttp: true, resolve: toLoopback })).rejects.toThrow(/non-public/);
  });
  it('blocks DNS rebinding: any private answer in the set blocks the fetch', async () => {
    const mixed: ResolveFn = async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ];
    await expect(guardedFetch('https://rebind.test/x', { ...opts, resolve: mixed })).rejects.toThrow(/non-public/);
  });
  it('blocks literal private IPs without DNS', async () => {
    await expect(guardedFetch('https://169.254.169.254/latest', opts)).rejects.toThrow(/non-public/);
    await expect(guardedFetch('https://[::1]/x', opts)).rejects.toThrow(/non-public/);
    await expect(guardedFetch('https://127.0.0.1/x', opts)).rejects.toThrow(/non-public/);
  });
  it('fetches from a trusted host', async () => {
    const r = await guardedFetch(`http://assets.test:${port}/ok`, trusted);
    expect(Buffer.from(r.bytes).toString()).toBe('hello');
  });
  it('enforces the byte cap from content-length and while streaming', async () => {
    await expect(guardedFetch(`http://assets.test:${port}/big`, trusted)).rejects.toThrow(/limit/);
    await expect(guardedFetch(`http://assets.test:${port}/big-chunked`, trusted)).rejects.toThrow(/limit/);
  });
  it('caps redirects', async () => {
    await expect(guardedFetch(`http://assets.test:${port}/redirect-loop`, trusted)).rejects.toThrow(/redirects/);
  });
  it('re-checks redirect targets', async () => {
    await expect(guardedFetch(`http://assets.test:${port}/redirect-metadata`, trusted)).rejects.toThrow(/non-public/);
  });
  it('refuses compressed bodies (no decompression bombs)', async () => {
    await expect(guardedFetch(`http://assets.test:${port}/gzip`, trusted)).rejects.toThrow(/encoded/);
  });
  it('times out', async () => {
    await expect(guardedFetch(`http://assets.test:${port}/slow`, { ...trusted, timeoutMs: 300 })).rejects.toThrow(/Timed out/);
  });
  it('stops a download when the signal aborts', async () => {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 200);
    const t0 = Date.now();
    await expect(guardedFetch(`http://assets.test:${port}/slow`, { ...trusted, signal: ac.signal })).rejects.toThrow(/Cancelled/);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
  it('noFollow returns the redirect instead of following it', async () => {
    const r = await guardedFetch(`http://assets.test:${port}/redirect-metadata`, { ...trusted, noFollow: true });
    expect(r.status).toBe(302);
    expect(r.headers.location).toMatch(/169\.254/);
  });
  it('reports HTTP errors', async () => {
    await expect(guardedFetch(`http://assets.test:${port}/missing`, trusted)).rejects.toThrow(/HTTP 404/);
  });
});
