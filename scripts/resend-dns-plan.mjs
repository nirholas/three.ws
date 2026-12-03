#!/usr/bin/env node
// Fetch the DNS records Resend requires for a sending domain and write them as
// plans for scripts/namecheap-dns.mjs. Resend sends the app's transactional
// mail (api/_lib/email.js, from notifications@three.ws); without its DKIM key
// in DNS that mail is not DMARC-aligned. Runbook: docs/ops/dns-security.md.
//
//   node scripts/resend-dns-plan.mjs [domain] [--zone <zone>]   # default three.ws
//
// A subdomain sender (agent mail on agents.three.ws, api/_lib/mail/config.js)
// is written into its parent Namecheap zone: --zone defaults to the domain's
// last two labels.
//
// Needs RESEND_API_KEY in the environment or .env (production holds it on the
// three-ws-api Cloud Run service). Writes, under .namecheap-plans/ (ignored):
//   <domain>.resend-dkim.json  DKIM, send-domain SPF, CNAMEs. Safe to apply.
//   <domain>.resend-mx.json    the bounce MX, which leaves Private Email mode.
// Apply each with `node scripts/namecheap-dns.mjs apply <file> --dry-run`
// first, then without --dry-run, then `npm run check:dns`.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { livePrivateEmail } from './lib/dns-posture.mjs';
import { resendPlans } from './lib/resend-dns.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, '.env');
const env = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
const KEY = process.env.RESEND_API_KEY || (env.match(/^RESEND_API_KEY=(.+)$/m) || [])[1]?.trim().replace(/^(['"])(.*)\1$/, '$2');
if (!KEY) {
	console.error('RESEND_API_KEY is not set. Read it from production without printing it:\n'
		+ '  RESEND_API_KEY=$(gcloud run services describe three-ws-api --region us-central1 --project aerial-vehicle-466722-p5 --account nich@sperax.io --format=json | node -e "let s=\'\';process.stdin.on(\'data\',d=>s+=d).on(\'end\',()=>{const e=JSON.parse(s).spec.template.spec.containers[0].env||[];process.stdout.write((e.find(x=>x.name===\'RESEND_API_KEY\')||{}).value||\'\')})") node scripts/resend-dns-plan.mjs\n'
		+ 'If the service reads it from Secret Manager instead, use gcloud secrets versions access latest --secret=<name>.');
	process.exit(2);
}

const args = process.argv.slice(2);
const zoneAt = args.indexOf('--zone');
const zoneArg = zoneAt >= 0 ? args.splice(zoneAt, 2)[1] : null;
const domain = (args[0] || 'three.ws').toLowerCase();
const zone = (zoneArg || domain.split('.').slice(-2).join('.')).toLowerCase();

async function resend(path) {
	const res = await fetch(`https://api.resend.com${path}`, {
		headers: { authorization: `Bearer ${KEY}`, 'user-agent': 'three-ws-dns-plan/1' },
		signal: AbortSignal.timeout(20000),
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok) throw new Error(`Resend ${path} answered ${res.status}: ${body.message || body.name || 'no detail'}`);
	return body;
}

const list = await resend('/domains');
const found = (list.data || []).find((d) => String(d.name).toLowerCase() === domain);
if (!found) {
	console.error(`${domain} is not a domain on this Resend account (${(list.data || []).map((d) => d.name).join(', ') || 'none'}).\n`
		+ 'Mail the app sends from @' + domain + ' is refused by Resend until the domain is added (Resend dashboard, Domains, Add domain) and verified.');
	process.exit(1);
}
const detail = await resend(`/domains/${found.id}`);
console.log(`${domain}: Resend status ${detail.status}, region ${detail.region}, sending ${detail.capabilities?.sending ?? '?'}`);
for (const r of detail.records || []) console.log(`  ${String(r.status).padEnd(18)} ${r.record.padEnd(9)} ${r.type.padEnd(6)} ${r.name}`);

const { dkim, mx, skipped } = resendPlans(domain, detail, { live: await livePrivateEmail(zone), zone });
skipped.forEach((s) => console.log(`  skipped: ${s}`));

const outDir = join(root, '.namecheap-plans');
mkdirSync(outDir, { recursive: true });
for (const [suffix, plan] of [['resend-dkim', dkim], ['resend-mx', mx]]) {
	if (!plan) continue;
	const file = join(outDir, `${domain}.${suffix}.json`);
	writeFileSync(file, `${JSON.stringify([plan], null, 2)}\n`);
	console.log(`wrote ${file.slice(root.length + 1)}`);
}
console.log('next: node scripts/namecheap-dns.mjs apply .namecheap-plans/' + domain + '.resend-dkim.json --dry-run');
