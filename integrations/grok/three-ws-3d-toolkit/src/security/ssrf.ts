import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { LookupFunction } from 'node:net';
import { ToolError } from '../config.js';

/**
 * Address ranges a server-side fetch must never reach: loopback, private, link-local
 * (including cloud metadata at 169.254.169.254 and fd00:ec2::254), CGNAT (Alibaba
 * metadata at 100.100.100.200), multicast, reserved and documentation ranges.
 */
const blocked = new net.BlockList();
const V4: Array<[string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];
const V6: Array<[string, number]> = [
  ['::', 96], // unspecified, loopback and deprecated IPv4-compatible (::a.b.c.d)
  ['::ffff:0:0:0', 96], // SIIT (IPv4-translated)
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
];
for (const [a, p] of V4) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of V6) blocked.addSubnet(a, p, 'ipv6');

function embeddedV4(ip: string): string | null {
  // ::ffff:a.b.c.d, ::a.b.c.d, 64:ff9b::a.b.c.d (NAT64) and 2002:AABB:CCDD:: (6to4) carry an IPv4 address.
  const lower = ip.toLowerCase();
  const dotted = lower.match(/^(?:::ffff:|::|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) return dotted[1];
  const hexMapped = lower.match(/^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16);
    const lo = parseInt(hexMapped[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  const sixToFour = lower.match(/^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4}):/);
  if (sixToFour) {
    const hi = parseInt(sixToFour[1], 16);
    const lo = parseInt(sixToFour[2], 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  return null;
}

/** True when the address is public unicast and safe to fetch from a server. */
export function isPublicAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 0) return false;
  if (family === 4) return !blocked.check(ip, 'ipv4');
  const v4 = embeddedV4(ip);
  if (v4) return net.isIPv4(v4) && !blocked.check(v4, 'ipv4');
  if (ip.toLowerCase().startsWith('2002:')) return false;
  return !blocked.check(ip, 'ipv6');
}

/** True for hosts that are this machine: localhost, *.localhost, loopback literals. */
export function isLoopbackHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (net.isIPv4(h)) return h.startsWith('127.');
  if (net.isIPv6(h)) return h === '::1';
  return false;
}

export function hostMatches(host: string, patterns: string[]): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  return patterns.some((p) => {
    if (p.startsWith('*.')) return h.endsWith(p.slice(1)) && h.length > p.length - 1;
    return h === p;
  });
}

export type ResolveFn = (host: string) => Promise<Array<{ address: string; family: number }>>;

const systemResolve: ResolveFn = (host) =>
  new Promise((resolve, reject) => {
    dns.lookup(host, { all: true, verbatim: true }, (err, addrs) => (err ? reject(err) : resolve(addrs)));
  });

export interface GuardOptions {
  maxBytes: number;
  timeoutMs: number;
  maxRedirects: number;
  /** Allow plain http (only for explicitly allowlisted hosts). */
  allowHttp?: boolean;
  /** Hosts that may resolve to private addresses (operator allowlist, e.g. an intranet asset server). */
  trustedHosts?: string[];
  /** Test hook. */
  resolve?: ResolveFn;
  /** Test hook: extra CA / agent options. */
  agentOptions?: https.AgentOptions;
  headers?: Record<string, string>;
  /** Return non-2xx responses (with body) instead of throwing. Redirects are still followed. */
  passThroughStatus?: boolean;
  /** Return a 3xx as is (status + location header) instead of following it. */
  noFollow?: boolean;
  /** Stops the download (the socket is destroyed) when aborted. */
  signal?: AbortSignal;
}

export interface FetchResult {
  url: string;
  status: number;
  contentType: string;
  bytes: Uint8Array;
  headers: Record<string, string>;
}

/**
 * Validate a URL string for fetching: scheme, no credentials, a host. Does not resolve DNS.
 */
export function parseFetchUrl(input: string, allowHttp = false): URL {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    throw new ToolError(`Not a valid URL: ${input}`, 'bad_url');
  }
  if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) {
    throw new ToolError(`Only https URLs are allowed (got ${u.protocol}//).`, 'bad_url');
  }
  if (u.username || u.password) throw new ToolError('URLs with credentials are not allowed.', 'bad_url');
  if (!u.hostname) throw new ToolError('URL has no host.', 'bad_url');
  return u;
}

/**
 * Build a socket lookup that refuses non-public addresses. Because the socket connects to the
 * address this function returns, the check and the connection use the same answer: a DNS
 * rebinding attack cannot swap in a private address between check and connect.
 */
export function guardedLookup(resolve: ResolveFn, trusted: boolean): LookupFunction {
  return ((hostname: string, options: dns.LookupOptions, cb: (...args: unknown[]) => void) => {
    resolve(hostname)
      .then((addrs) => {
        if (!addrs.length) throw new ToolError(`DNS returned no address for ${hostname}`, 'dns');
        if (!trusted) {
          const bad = addrs.find((a) => !isPublicAddress(a.address));
          if (bad) {
            throw new ToolError(
              `Blocked: ${hostname} resolves to a non-public address (${bad.address}). Private, loopback, link-local and metadata addresses are not fetched.`,
              'ssrf_blocked',
            );
          }
        }
        const pick = addrs[0];
        if (options && (options as { all?: boolean }).all) cb(null, [{ address: pick.address, family: pick.family }]);
        else cb(null, pick.address, pick.family);
      })
      .catch((err) => cb(err));
  }) as LookupFunction;
}

/**
 * Fetch a URL with SSRF protection: https only (unless allowed), every hop's DNS answer
 * checked and pinned, literal IPs checked, redirects capped and re-checked, a byte cap
 * enforced while streaming, a total deadline, and no automatic decompression.
 */
export async function guardedFetch(input: string, opts: GuardOptions): Promise<FetchResult> {
  const resolve = opts.resolve ?? systemResolve;
  const deadline = Date.now() + opts.timeoutMs;
  let current = input;
  for (let hop = 0; hop <= opts.maxRedirects; hop++) {
    const u = parseFetchUrl(current, opts.allowHttp);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    const trusted = hostMatches(host, opts.trustedHosts ?? []);
    if (net.isIP(host) && !trusted && !isPublicAddress(host)) {
      throw new ToolError(`Blocked: ${host} is a non-public address.`, 'ssrf_blocked');
    }
    const res = await requestOnce(u, resolve, trusted, opts, deadline);
    if (res.status >= 300 && res.status < 400 && res.location && opts.noFollow) {
      return { url: u.toString(), status: res.status, contentType: res.contentType, bytes: new Uint8Array(0), headers: res.headers };
    }
    if (res.status >= 300 && res.status < 400 && res.location) {
      current = new URL(res.location, u).toString();
      continue;
    }
    if ((res.status < 200 || res.status >= 300) && !opts.passThroughStatus) {
      throw new ToolError(`HTTP ${res.status} fetching ${u.toString()}`, 'http_error');
    }
    return { url: u.toString(), status: res.status, contentType: res.contentType, bytes: res.bytes ?? new Uint8Array(0), headers: res.headers };
  }
  throw new ToolError(`Too many redirects (more than ${opts.maxRedirects}) fetching ${input}`, 'too_many_redirects');
}

interface RawResponse {
  status: number;
  location?: string;
  contentType: string;
  bytes?: Uint8Array;
  headers: Record<string, string>;
}

function requestOnce(
  u: URL,
  resolve: ResolveFn,
  trusted: boolean,
  opts: GuardOptions,
  deadline: number,
): Promise<RawResponse> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(new ToolError(`Timed out fetching ${u.toString()}`, 'timeout'));
  if (opts.signal?.aborted) return Promise.reject(new ToolError(`Cancelled fetching ${u.toString()}`, 'cancelled'));
  const mod = u.protocol === 'http:' ? http : https;
  return new Promise<RawResponse>((resolveP, rejectP) => {
    let settled = false;
    const done = (err: Error | null, val?: RawResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (err) rejectP(err);
      else resolveP(val!);
    };
    const req = mod.request(
      u,
      {
        method: 'GET',
        lookup: guardedLookup(resolve, trusted),
        headers: {
          'user-agent': 'three-ws-3d-toolkit (+https://github.com/nirholas/three-ws-3d-toolkit)',
          accept: '*/*',
          'accept-encoding': 'identity',
          ...(opts.headers ?? {}),
        },
        ...(opts.agentOptions ?? {}),
        agent: false,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        const contentType = String(res.headers['content-type'] ?? '');
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
        if (status >= 300 && status < 400) {
          res.resume();
          done(null, { status, contentType, location: res.headers.location, headers });
          return;
        }
        if ((status < 200 || status >= 300) && !opts.passThroughStatus) {
          res.resume();
          done(null, { status, contentType, headers });
          return;
        }
        const enc = String(res.headers['content-encoding'] ?? 'identity').toLowerCase();
        if (enc !== 'identity' && enc !== '') {
          res.destroy();
          done(new ToolError(`Server sent a ${enc}-encoded body; only identity encoding is accepted.`, 'bad_encoding'));
          return;
        }
        const declared = Number(res.headers['content-length'] ?? NaN);
        if (Number.isFinite(declared) && declared > opts.maxBytes) {
          res.destroy();
          done(new ToolError(`Response is ${declared} bytes, over the ${opts.maxBytes}-byte limit: ${u}`, 'too_large'));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (c: Buffer) => {
          total += c.length;
          if (total > opts.maxBytes) {
            res.destroy();
            done(new ToolError(`Response exceeded the ${opts.maxBytes}-byte limit: ${u}`, 'too_large'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          done(null, { status, contentType, headers, bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.length) });
        });
        res.on('error', (e) => done(e));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      done(new ToolError(`Timed out fetching ${u.toString()}`, 'timeout'));
    }, remaining);
    const onAbort = () => {
      req.destroy();
      done(new ToolError(`Cancelled fetching ${u.toString()}`, 'cancelled'));
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    req.on('error', (e) => done(e instanceof ToolError ? e : new ToolError(`Fetch failed for ${u}: ${e.message}`, 'fetch_failed')));
    req.end();
  });
}
