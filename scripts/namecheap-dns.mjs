#!/usr/bin/env node
// Namecheap DNS management with merge-then-set semantics.
//
// The Namecheap API's setHosts call REPLACES every host record on a domain,
// and its mail mode, so a naive update wipes MX/DKIM/verification records.
// This tool always fetches current records, applies a delta, backs up the
// previous state, writes, then reads the zone back to confirm what landed.
// The merge rules live in scripts/lib/namecheap-hosts.mjs (tested in
// tests/namecheap-hosts.test.js).
//
// Credentials: NAMECHEAP_API_USER + NAMECHEAP_API_KEY in the environment or
// .env (repo root). The API is IP-whitelisted (Namecheap dashboard, Tools,
// API Access); calls from a non-whitelisted egress IP fail with an auth error.
//
// Usage:
//   node scripts/namecheap-dns.mjs list
//   node scripts/namecheap-dns.mjs get <domain>
//   node scripts/namecheap-dns.mjs apply <plan.json> [--dry-run]
//
// plan.json is an array of per-domain deltas:
//   [{ "domain": "example.com",
//      "remove": [{ "name": "@", "type": "A" }],
//      "add":    [{ "name": "@", "type": "A", "address": "1.2.3.4", "ttl": "1800" }],
//      "append": [{ "name": "@", "type": "TXT", "address": "v=spf1 ... ~all" }] }]
// "remove" drops every current record matching name+type (address optional to
// narrow). "add" REPLACES every record with the same name+type. "append" adds a
// record beside existing ones of the same name+type and skips it when an
// identical record is already there, so re-running a plan is a no-op. Use
// append for TXT and CAA at a shared name. Everything else on the domain,
// including its EmailType (mail mode), is preserved verbatim.
// "emailType" (optional) changes the mail mode, e.g. "MX" to leave Private
// Email mode ("OX") for custom MX. Leaving OX, or adding MX records while in
// it, is refused unless the plan carries every MX and DKIM record public DNS
// serves for Private Email today (emailModeSwitchProblems).

import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { emailModeSwitchProblems, parseHosts, planHosts, setHostsParams } from './lib/namecheap-hosts.mjs';
import { livePrivateEmail } from './lib/dns-posture.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, '.env');
const env = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
const envVar = (k) => (env.match(new RegExp(`^${k}=(.+)$`, 'm')) || [])[1]?.trim().replace(/^(['"])(.*)\1$/, '$2');
const API_USER = process.env.NAMECHEAP_API_USER || envVar('NAMECHEAP_API_USER');
const API_KEY = process.env.NAMECHEAP_API_KEY || envVar('NAMECHEAP_API_KEY');
if (!API_USER || !API_KEY) {
  console.error('NAMECHEAP_API_USER / NAMECHEAP_API_KEY missing from the environment and .env');
  process.exit(2);
}

const PACE_MS = 3300; // stay under the ~20 requests/minute API limit
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ip;
async function clientIp() {
  if (!ip) {
    const res = await fetch('https://api.ipify.org', { signal: AbortSignal.timeout(10000) });
    ip = (await res.text()).trim();
  }
  return ip;
}

// Every command goes as a POST form body: the API key never sits in a URL
// (proxy and access logs keep URLs), and setHosts carries the whole zone,
// which can exceed what a query string reliably holds.
async function api(command, params = {}) {
  const body = new URLSearchParams({
    ApiUser: API_USER,
    ApiKey: API_KEY,
    UserName: API_USER,
    Command: command,
    ClientIp: await clientIp(),
    ...params,
  });
  const res = await fetch('https://api.namecheap.com/xml.response', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(30000),
  });
  const xml = await res.text();
  if (!xml.includes('Status="OK"')) {
    const err = (xml.match(/<Error [^>]*>([^<]+)</) || [])[1] || xml.slice(0, 300);
    throw new Error(`${command} failed: ${err}`);
  }
  return xml;
}

const splitDomain = (domain) => {
  const [sld, ...rest] = domain.split('.');
  return { SLD: sld, TLD: rest.join('.') };
};

async function getZone(domain) {
  return parseHosts(await api('namecheap.domains.dns.getHosts', splitDomain(domain)));
}

const fmt = (h) => `${h.name.padEnd(24)} ${h.type.padEnd(8)} ${h.address}${h.type === 'MX' ? ` (mx ${h.mxPref})` : ''}`;
const key = (h) => `${h.name}\u0000${h.type}\u0000${h.address}\u0000${h.type === 'MX' ? h.mxPref : ''}`;
const sameSet = (a, b) => a.length === b.length && a.map(key).sort().join('\n') === b.map(key).sort().join('\n');

const [cmd, arg, flag] = process.argv.slice(2);

if (cmd === 'list') {
  const xml = await api('namecheap.domains.getList', { PageSize: '100' });
  for (const m of xml.matchAll(/<Domain [^>]*Name="([^"]+)"[^>]*IsOurDNS="([^"]+)"/g)) {
    console.log(`${m[1].padEnd(30)} ${m[2] === 'true' ? 'namecheap-dns' : 'external-dns'}`);
  }
} else if (cmd === 'get' && arg) {
  const { hosts, emailType } = await getZone(arg);
  console.log(`EmailType ${emailType || '(none)'}`);
  hosts.forEach((h) => console.log(fmt(h)));
} else if (cmd === 'apply' && arg) {
  const dryRun = flag === '--dry-run';
  const plan = JSON.parse(readFileSync(arg, 'utf8'));
  const backupDir = join(root, '.namecheap-backups');
  mkdirSync(backupDir, { recursive: true });
  for (const entry of plan) {
    const { hosts: current, emailType } = await getZone(entry.domain);
    const { next, dropped, added } = planHosts(current, entry);
    const nextType = entry.emailType || emailType;
    console.log(`\n${entry.domain} (${current.length} -> ${next.length} records, EmailType ${emailType || '(none)'}${nextType !== emailType ? ` -> ${nextType}` : ''})`);
    dropped.forEach((h) => console.log(`  - ${fmt(h)}`));
    added.forEach((h) => console.log(`  + ${fmt(h)}`));
    if (emailType === 'OX') {
      const problems = emailModeSwitchProblems({ currentType: emailType, nextType, next, added, live: await livePrivateEmail(entry.domain) });
      if (problems.length) throw new Error(`${entry.domain}: refusing the mail-mode change:\n  ${problems.join('\n  ')}`);
    }
    if (!dropped.length && !added.length && nextType === emailType) {
      console.log('  no change');
      continue;
    }
    if (!next.length) throw new Error(`${entry.domain}: plan would leave the zone empty; refusing`);
    if (dryRun) continue;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    writeFileSync(join(backupDir, `${entry.domain}.${stamp}.json`), JSON.stringify({ emailType, hosts: current }, null, 2));
    await api('namecheap.domains.dns.setHosts', setHostsParams(entry.domain, next, nextType));
    await sleep(PACE_MS);
    const after = await getZone(entry.domain);
    if (!sameSet(after.hosts, next) || (nextType && after.emailType !== nextType)) {
      throw new Error(`${entry.domain}: zone read back differs from the plan; previous state is in .namecheap-backups/${entry.domain}.${stamp}.json`);
    }
    console.log(`  applied and read back (backup in .namecheap-backups/)`);
    await sleep(PACE_MS);
  }
} else {
  console.error('usage: namecheap-dns.mjs list | get <domain> | apply <plan.json> [--dry-run]');
  process.exit(2);
}
