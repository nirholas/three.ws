#!/usr/bin/env node
// Measure the DNS security posture of a domain: DNSSEC chain health and
// signature expiry, CAA against the CAs our certificates actually renew with,
// and SPF / DKIM / DMARC for every sender. Rules and rationale live in
// scripts/lib/dns-posture.mjs; the runbook that changes these records is
// docs/ops/dns-security.md.
//
//   npm run check:dns                                    # three.ws, its cert hosts, Resend
//   npm run check:dns -- agents.three.ws --no-resend     # another mail domain
//   npm run check:dns -- three.ws --hosts three.ws,www.three.ws --resolver 8.8.8.8
//   npm run check:dns -- --json
//
// Exits 1 when any check fails. Warnings (an unsigned zone, no CAA, DMARC at
// p=none) do not fail the run; they are hardening still to do.

import { evaluateDnsPosture, probeDnsPosture } from './lib/dns-posture.mjs';

// Hosts whose certificates the apex CAA set governs. privy.three.ws is a
// Cloudflare custom hostname whose CNAME target has no CAA, so the apex set
// applies to it too (RFC 8659 tree climbing).
export const DEFAULT_HOSTS = { 'three.ws': ['three.ws', 'www.three.ws', 'privy.three.ws'] };
// Domains the app sends transactional mail from through Resend (api/_lib/email.js).
export const RESEND_DOMAINS = new Set(['three.ws']);

const args = process.argv.slice(2);
const opt = (flag) => {
	const i = args.indexOf(flag);
	if (i < 0) return undefined;
	if (!args[i + 1] || args[i + 1].startsWith('--')) {
		console.error(`${flag} needs a value`);
		process.exit(2);
	}
	return args[i + 1];
};
const valued = new Set(['--hosts', '--resolver', '--dkim']);
const positional = args.filter((a, i) => !a.startsWith('--') && !valued.has(args[i - 1]));
const domain = (positional[0] || 'three.ws').toLowerCase();
const hosts = opt('--hosts')?.split(',').map((h) => h.trim()).filter(Boolean) || DEFAULT_HOSTS[domain] || [domain];
const resend = args.includes('--resend') || (RESEND_DOMAINS.has(domain) && !args.includes('--no-resend'));
const dkimSelectors = opt('--dkim')?.split(',').map((s) => s.trim()).filter(Boolean) || [];
const resolver = opt('--resolver') || '1.1.1.1';

const probe = await probeDnsPosture(domain, { hosts, resend, dkimSelectors, resolver });
const verdict = evaluateDnsPosture(probe);

if (args.includes('--json')) {
	console.log(JSON.stringify({ ...probe, verdict }, null, 2));
} else {
	console.log(`${verdict.pass ? 'PASS' : 'FAIL'}  ${domain} via ${resolver}`);
	for (const f of verdict.findings) {
		console.log(`      ${f.level.toUpperCase().padEnd(5)} ${f.check.padEnd(9)} ${f.message}`);
		if (f.action && f.level !== 'info') console.log(`                      fix: ${f.action}`);
	}
}
process.exit(verdict.pass ? 0 : 1);
