import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createFacilitator } from '../../src/facilitator.js';
import { clientAddress, fromCloudflareEdge, withForwardedProto } from '../../src/forwarded.js';
import { createLogger } from '../../src/logger.js';

// Anvil's published development key #2: a well-known test key that never holds real funds.
const DEV_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

describe('fromCloudflareEdge', () => {
  const edge = (headers: Record<string, string>) =>
    fromCloudflareEdge(new Request('https://facilitator.example.workers.dev/openapi.json', { headers }));

  it('replaces a client X-Forwarded-For with the address Cloudflare saw', () => {
    expect(edge({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.2.3.4' }).headers.get('x-forwarded-for')).toBe('203.0.113.7');
    expect(edge({ 'x-forwarded-for': '1.2.3.4' }).headers.get('x-forwarded-for')).toBeNull();
  });

  it('drops a client X-Forwarded-Host, so the Host Cloudflare routed on is the only origin', () => {
    const out = edge({ 'x-forwarded-host': 'attacker.example' });
    expect(out.headers.get('x-forwarded-host')).toBeNull();
  });

  it('sets X-Forwarded-Proto from the scheme the edge actually served', () => {
    expect(edge({ 'x-forwarded-proto': 'http' }).headers.get('x-forwarded-proto')).toBe('https');
    expect(edge({}).headers.get('x-forwarded-proto')).toBe('https');
  });

  it('keeps a spoofed host out of the publicly cached discovery document', async () => {
    // The deployed wrangler.jsonc sets no PUBLIC_URL, so /openapi.json builds its
    // servers URL from the request, and it is served with Cache-Control: public.
    const config = loadConfig({ FACILITATOR_PRIVATE_KEY: DEV_KEY, ARBITRUM_RPC_URL: 'http://127.0.0.1:9', DEMO_PAY_TO: '0x42FfaFb149655407AAFD63628275fce64232EE21' });
    const log = createLogger('error');
    const app = createApp(createFacilitator(config, log), config, log);
    const res = await app.fetch(
      fromCloudflareEdge(
        new Request('https://facilitator.example.workers.dev/openapi.json', {
          headers: { host: 'facilitator.example.workers.dev', 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'http' },
        }),
      ),
    );
    const doc = (await res.json()) as { servers: Array<{ url: string }> };
    expect(doc.servers).toEqual([{ url: 'https://facilitator.example.workers.dev' }]);
  });
});

describe('withForwardedProto', () => {
  it('rewrites the scheme when the proxy terminated TLS', () => {
    const req = new Request('http://x402.sperax.io/demo/usds-snapshot?a=1', { headers: { 'x-forwarded-proto': 'https' } });
    expect(withForwardedProto(req).url).toBe('https://x402.sperax.io/demo/usds-snapshot?a=1');
  });

  it('keeps POST bodies intact', async () => {
    const req = new Request('http://x402.sperax.io/verify', {
      method: 'POST',
      headers: { 'x-forwarded-proto': 'https', 'content-type': 'application/json' },
      body: JSON.stringify({ ok: true }),
    });
    const out = withForwardedProto(req);
    expect(out.url).toBe('https://x402.sperax.io/verify');
    expect(await out.json()).toEqual({ ok: true });
  });

  it('leaves direct and already-https requests alone', () => {
    const plain = new Request('http://127.0.0.1:3402/health');
    expect(withForwardedProto(plain)).toBe(plain);
    const tls = new Request('https://x402.sperax.io/health', { headers: { 'x-forwarded-proto': 'https' } });
    expect(withForwardedProto(tls)).toBe(tls);
  });
});

describe('clientAddress', () => {
  it('uses the entry the trusted proxy appended, not one the client wrote', () => {
    expect(clientAddress('203.0.113.7', 1)).toBe('203.0.113.7');
    expect(clientAddress('1.2.3.4, 203.0.113.7', 1)).toBe('203.0.113.7');
    expect(clientAddress('9.9.9.9, 1.2.3.4, 203.0.113.7', 1)).toBe('203.0.113.7');
  });

  it('skips the load balancer hop when two proxies are trusted', () => {
    expect(clientAddress('1.2.3.4, 203.0.113.7, 34.120.0.1', 2)).toBe('203.0.113.7');
  });

  it('trusts no forwarded address with zero hops or a short header', () => {
    expect(clientAddress('203.0.113.7', 0)).toBe('direct');
    expect(clientAddress('203.0.113.7', 2)).toBe('direct');
    expect(clientAddress(undefined, 1)).toBe('direct');
    expect(clientAddress(' , ', 1)).toBe('direct');
  });
});
