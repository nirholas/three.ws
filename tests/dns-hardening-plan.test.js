// The committed apex hardening plan (docs/ops/dns-plans/three.ws.hardening.json)
// run through the same merge and posture rules `namecheap-dns.mjs apply` and
// `npm run check:dns` use. A wrong plan here is an outage, not a style issue:
// `add` on the apex TXT would delete the search-engine verification records, a
// CAA set missing a renewing CA lets that host's certificate lapse, and an MX
// in a Private Email zone is refused at apply time. Each case pins one of those.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { emailModeSwitchProblems, planHosts } from '../scripts/lib/namecheap-hosts.mjs';
import { evaluateDnsPosture, parseTags, REQUIRED_ISSUERS } from '../scripts/lib/dns-posture.mjs';

const plan = JSON.parse(readFileSync(new URL('../docs/ops/dns-plans/three.ws.hardening.json', import.meta.url), 'utf8'));
const entry = plan.find((e) => e.domain === 'three.ws');

// The apex as getHosts returns it: the records the plan must leave alone.
// Verification values are synthetic; only their presence matters.
const host = (name, type, address) => ({ name, type, address, mxPref: '10', ttl: '1800' });
const CURRENT = [
	host('@', 'A', '34.0.0.1'),
	host('www', 'CNAME', 'ghs.googlehosted.com.'),
	host('@', 'TXT', 'google-site-verification=synthetic-one'),
	host('@', 'TXT', 'google-site-verification=synthetic-two'),
	host('send', 'TXT', 'v=spf1 include:amazonses.com ~all'),
];

// Namecheap's CAA Address is `<flags> <tag> "<value>"`.
const caaOf = (address) => {
	const m = address.match(/^(\d+)\s+(\w+)\s+"(.*)"$/);
	if (!m) throw new Error(`not a CAA address: ${address}`);
	const flags = Number(m[1]);
	return { flags, critical: (flags & 128) !== 0, tag: m[2].toLowerCase(), value: m[3] };
};

describe('three.ws hardening plan', () => {
	const { next, dropped, added } = planHosts(CURRENT, entry);

	it('drops nothing that is live today, so the verification TXTs and Resend SPF stay', () => {
		expect(dropped).toEqual([]);
		for (const h of CURRENT) expect(next).toContainEqual(h);
	});

	it('adds exactly one apex SPF record and one DMARC record', () => {
		const spf = next.filter((h) => h.name === '@' && h.type === 'TXT' && /^v=spf1\b/i.test(h.address));
		expect(spf.map((h) => h.address)).toEqual(['v=spf1 include:spf.privateemail.com ~all']);
		const dmarc = next.filter((h) => h.name === '_dmarc' && h.type === 'TXT');
		expect(dmarc).toHaveLength(1);
		expect(parseTags(dmarc[0].address)).toMatchObject({ v: 'DMARC1', p: 'none', rua: 'mailto:security@three.ws' });
	});

	it('is a no-op when applied a second time', () => {
		const again = planHosts(next, entry);
		expect(again.added).toEqual([]);
		expect(again.dropped).toEqual([]);
	});

	it('allows every CA a three.ws host renews with, and nothing critical', () => {
		const caa = next.filter((h) => h.type === 'CAA').map((h) => caaOf(h.address));
		const issuers = caa.filter((r) => r.tag === 'issue').map((r) => r.value);
		expect(issuers.sort()).toEqual(Object.keys(REQUIRED_ISSUERS).sort());
		expect(caa.some((r) => r.critical)).toBe(false);
		expect(caa.some((r) => r.tag === 'issuewild')).toBe(false);
	});

	it('adds no MX, so it applies cleanly while the zone stays in Private Email mode', () => {
		expect(emailModeSwitchProblems({ currentType: 'OX', nextType: entry.emailType || 'OX', next, added, live: { mx: ['mx1.privateemail.com'], txt: {} } })).toEqual([]);
	});

	it('leaves check:dns with no CAA, SPF or DMARC failure once it lands', () => {
		const caa = next.filter((h) => h.type === 'CAA').map((h) => caaOf(h.address));
		const v = evaluateDnsPosture({
			domain: 'three.ws',
			resolver: '1.1.1.1',
			dnssec: {
				rcode: 'NOERROR', authenticated: true, bogus: false,
				ds: [{ keyTag: 62777, algorithm: 13, digestType: 2, digest: '1DD0' }],
				dnskeys: [{ flags: 257, zoneKey: true, sep: true, protocol: 3, algorithm: 13, keyTag: 62777 }],
				rrsigs: [{ typeCovered: 'A', expiration: '2026-12-10T00:00:00.000Z' }],
			},
			caa: [
				{ host: 'three.ws', at: 'three.ws', records: caa, cert: { issuerOrg: 'Google Trust Services', wildcard: false } },
				{ host: 'www.three.ws', at: 'three.ws', records: caa, cert: { issuerOrg: 'Google Trust Services', wildcard: false } },
				{ host: 'privy.three.ws', at: 'three.ws', records: caa, cert: { issuerOrg: "Let's Encrypt", wildcard: false } },
			],
			mail: {
				mx: ['mx1.privateemail.com', 'mx2.privateemail.com'],
				spf: next.filter((h) => h.name === '@' && h.type === 'TXT' && /^v=spf1\b/i.test(h.address)).map((h) => h.address),
				dmarc: next.filter((h) => h.name === '_dmarc').map((h) => h.address),
				dkim: {},
				resend: null,
				tlsRpt: [], mtaSts: [],
			},
		}, { now: Date.parse('2026-12-03T12:00:00Z') });
		const bad = v.findings.filter((f) => ['caa', 'spf', 'dmarc'].includes(f.check) && f.level === 'fail');
		expect(bad).toEqual([]);
		expect(v.findings.filter((f) => f.check === 'caa' && f.level === 'warn')).toEqual([]);
		expect(v.findings.filter((f) => f.check === 'spf' && f.level === 'warn')).toEqual([]);
	});
});
