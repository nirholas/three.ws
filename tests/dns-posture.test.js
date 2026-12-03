// DNS posture rules (scripts/lib/dns-posture.mjs, `npm run check:dns`). The
// records these rules watch are the ones that cause outages when a hardening
// change is wrong: a DS with no matching key takes the whole zone offline, a
// CAA set without the renewing CA lets a certificate expire, two SPF records
// fail SPF for all mail, and DMARC enforcement before DKIM alignment bounces
// the app's own mail. Each test pins one of those failure modes.
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { caDomainFor, dkimKeyBits, evaluateDnsPosture } from '../scripts/lib/dns-posture.mjs';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const dkimRecord = (bits) => `v=DKIM1;k=rsa;p=${crypto.generateKeyPairSync('rsa', { modulusLength: bits }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`;
const DKIM_2048 = dkimRecord(2048);
const caa = (tag, value, flags = 0) => ({ flags, critical: (flags & 128) !== 0, tag, value });
const TARGET_CAA = [caa('issue', 'pki.goog'), caa('issue', 'letsencrypt.org'), caa('issue', 'ssl.com'), caa('iodef', 'mailto:security@three.ws')];
const cert = (issuerOrg) => ({ issuerOrg, wildcard: false });

// three.ws as check:dns saw it on 2026-12-03, with the records the runbook adds.
function healthy() {
	return {
		domain: 'three.ws',
		resolver: '1.1.1.1',
		dnssec: {
			rcode: 'NOERROR', authenticated: true, bogus: false,
			ds: [{ keyTag: 62777, algorithm: 13, digestType: 2, digest: '1DD0' }],
			dnskeys: [{ flags: 257, zoneKey: true, sep: true, protocol: 3, algorithm: 13, keyTag: 62777 }, { flags: 256, zoneKey: true, sep: false, protocol: 3, algorithm: 13, keyTag: 2419 }],
			rrsigs: [{ typeCovered: 'A', expiration: '2026-12-10T00:00:00.000Z' }],
		},
		caa: [
			{ host: 'three.ws', at: 'three.ws', records: TARGET_CAA, cert: cert('Google Trust Services') },
			{ host: 'privy.three.ws', at: 'three.ws', records: TARGET_CAA, cert: cert("Let's Encrypt") },
		],
		mail: {
			mx: ['mx1.privateemail.com', 'mx2.privateemail.com'],
			spf: ['v=spf1 include:spf.privateemail.com ~all'],
			dmarc: ['v=DMARC1; p=none; rua=mailto:security@three.ws; adkim=r; aspf=r; fo=1'],
			dkim: { default: [DKIM_2048], resend: [DKIM_2048] },
			resend: { mx: ['feedback-smtp.us-east-1.amazonses.com'], spf: ['v=spf1 include:amazonses.com ~all'] },
			tlsRpt: [], mtaSts: [],
		},
	};
}
const run = (mutate) => { const p = healthy(); mutate?.(p); return evaluateDnsPosture(p, { now: NOW }); };
const fails = (v, check) => v.findings.filter((f) => f.level === 'fail' && f.check === check).map((f) => f.message);
const warns = (v, check) => v.findings.filter((f) => f.level === 'warn' && f.check === check).map((f) => f.message);

describe('evaluateDnsPosture: the target state', () => {
	it('passes, with only the deliberate p=none monitoring stage left as a warning', () => {
		const v = run();
		expect(v.pass).toBe(true);
		expect(v.findings.filter((f) => f.level === 'warn').map((f) => f.check)).toEqual(['dmarc']);
	});
});

describe('DNSSEC', () => {
	it('fails a bogus chain, the zone-wide outage, and says how to roll back', () => {
		const v = run((p) => Object.assign(p.dnssec, { rcode: 'SERVFAIL', authenticated: false, bogus: true }));
		expect(fails(v, 'dnssec')[0]).toMatch(/SERVFAIL for every name/);
		expect(v.findings.find((f) => f.check === 'dnssec').action).toMatch(/Remove the DS/);
	});

	it('fails a DS that names no key-signing key, the state left behind by a DNS-host move', () => {
		expect(fails(run((p) => { p.dnssec.ds[0].keyTag = 11111; }), 'dnssec')[0]).toMatch(/matches no key-signing DNSKEY/);
	});

	it('warns two days before signatures expire and fails inside a day', () => {
		expect(warns(run((p) => { p.dnssec.rrsigs[0].expiration = '2026-12-05T12:00:00Z'; }), 'dnssec')[0]).toMatch(/expire in 2\.0 days/);
		expect(fails(run((p) => { p.dnssec.rrsigs[0].expiration = '2026-12-04T00:00:00Z'; }), 'dnssec')[0]).toMatch(/expire in 12\.0 hours/);
	});

	it('treats a name inside a signed zone (no DS of its own, answers authenticated) as validated', () => {
		const v = run((p) => { p.domain = 'agents.three.ws'; Object.assign(p.dnssec, { ds: [], dnskeys: [] }); });
		expect(warns(v, 'dnssec')).toEqual([]);
		expect(v.findings.find((f) => f.check === 'dnssec').message).toMatch(/validated as part of its parent zone/);
	});

	it('warns, not fails, on an unsigned zone', () => {
		const v = run((p) => Object.assign(p.dnssec, { ds: [], authenticated: false, rrsigs: [] }));
		expect(v.pass).toBe(true);
		expect(warns(v, 'dnssec')[0]).toMatch(/not DNSSEC-signed/);
	});
});

describe('CAA', () => {
	it('fails when CAA leaves out the CA a host renews with', () => {
		const v = run((p) => { p.caa.forEach((h) => { h.records = [caa('issue', 'pki.goog'), caa('issue', 'ssl.com')]; }); });
		expect(fails(v, 'caa')).toEqual(expect.arrayContaining([
			expect.stringMatching(/privy\.three\.ws: CAA at three\.ws does not allow letsencrypt\.org.*next renewal will be refused/),
			expect.stringMatching(/leaves out letsencrypt\.org/),
		]));
	});

	it('requires ssl.com even while Privy happens to hold a Let\'s Encrypt certificate', () => {
		const v = run((p) => { p.caa.forEach((h) => { h.records = TARGET_CAA.filter((r) => r.value !== 'ssl.com'); }); });
		expect(fails(v, 'caa')).toEqual([expect.stringMatching(/leaves out ssl\.com: privy\.three\.ws is a Cloudflare custom hostname/)]);
	});

	it('fails a critical tag no CA understands, which blocks all issuance', () => {
		const v = run((p) => { p.caa.forEach((h) => { h.records = [...TARGET_CAA, caa('tbs', 'x', 128)]; }); });
		expect(fails(v, 'caa')).toEqual([expect.stringMatching(/critical unknown tag "tbs"/)]);
	});

	it('reads issuer parameters and checks issuewild for wildcard certificates', () => {
		const v = run((p) => {
			p.caa[0].records = [caa('issue', 'pki.goog; accounturi=x'), caa('issue', 'letsencrypt.org'), caa('issue', 'ssl.com'), caa('issuewild', 'letsencrypt.org')];
			p.caa[0].cert.wildcard = true;
			p.caa = [p.caa[0]];
		});
		expect(fails(v, 'caa')[0]).toMatch(/does not allow pki\.goog/);
		expect(v.findings.find((f) => f.level === 'fail').action).toMatch(/issuewild "pki\.goog"/);
	});

	it('only warns when there is no CAA at all', () => {
		const v = run((p) => p.caa.forEach((h) => { h.records = []; h.at = null; }));
		expect(v.pass).toBe(true);
		expect(warns(v, 'caa')[0]).toMatch(/any public CA may issue/);
	});
});

describe('mail authentication', () => {
	it('fails two SPF records, a missing Private Email include, and +all', () => {
		expect(fails(run((p) => { p.mail.spf.push('v=spf1 -all'); }), 'spf')[0]).toMatch(/2 SPF records/);
		expect(fails(run((p) => { p.mail.spf = ['v=spf1 include:amazonses.com ~all']; }), 'spf')[0]).toMatch(/does not include spf\.privateemail\.com/);
		expect(fails(run((p) => { p.mail.spf = ['v=spf1 include:spf.privateemail.com +all']; }), 'spf')[0]).toMatch(/lets any server pass/);
	});

	it('fails an SPF record over the 10-lookup limit', () => {
		const spf = `v=spf1 ${Array.from({ length: 11 }, (_, i) => `include:s${i}.example`).join(' ')} ~all`;
		expect(fails(run((p) => { p.mail.spf = [spf]; }), 'spf')[0]).toMatch(/11 top-level DNS lookups/);
	});

	it('turns a missing Resend DKIM key into a failure once DMARC enforces, because that mail now bounces', () => {
		expect(warns(run((p) => { p.mail.dkim.resend = []; }), 'dkim')[0]).toMatch(/will fail DMARC once the policy is raised/);
		const v = run((p) => { p.mail.dkim.resend = []; p.mail.dmarc = ['v=DMARC1; p=reject; rua=mailto:security@three.ws']; });
		expect(fails(v, 'dkim')[0]).toMatch(/DMARC is rejecting it/);
	});

	it('warns on a 1024-bit DKIM key and a Resend domain without its bounce MX', () => {
		expect(warns(run((p) => { p.mail.dkim.default = [dkimRecord(1024)]; }), 'dkim')[0]).toMatch(/RSA-1024/);
		expect(warns(run((p) => { p.mail.resend.mx = []; }), 'resend')[0]).toMatch(/feedback-smtp MX/);
	});

	it('fails duplicate DMARC records, which receivers ignore entirely', () => {
		expect(fails(run((p) => { p.mail.dmarc.push('v=DMARC1; p=reject'); }), 'dmarc')[0]).toMatch(/2 DMARC records/);
	});
});

describe('helpers', () => {
	it('maps live certificate issuers to their CAA domains', () => {
		expect(caDomainFor('Google Trust Services')).toBe('pki.goog');
		expect(caDomainFor("Let's Encrypt")).toBe('letsencrypt.org');
		expect(caDomainFor('SSL Corporation')).toBe('ssl.com');
		expect(caDomainFor('Unknown CA')).toBe(null);
	});

	it('reads DKIM key size, and reports a revoked key as 0', () => {
		expect(dkimKeyBits(DKIM_2048)).toBe(2048);
		expect(dkimKeyBits('v=DKIM1; k=rsa; p=')).toBe(0);
		expect(dkimKeyBits('v=DKIM1; k=ed25519; p=abc')).toBe(null);
	});
});
