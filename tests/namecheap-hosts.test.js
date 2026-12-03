// Merge rules for scripts/namecheap-dns.mjs. Namecheap's setHosts REPLACES the
// whole zone, so every record the tool reads back is written again on every
// apply: a value that does not survive the round trip, a record a plan did not
// mean to drop, or a lost mail setting is an outage, not a cosmetic bug.
import { describe, expect, it } from 'vitest';
import { emailModeSwitchProblems, parseHosts, planHosts, setHostsParams } from '../scripts/lib/namecheap-hosts.mjs';

// Shape of a namecheap.domains.dns.getHosts response for a domain on Private
// Email, with values the way the API escapes them inside XML attributes.
const XML = `<?xml version="1.0" encoding="utf-8"?>
<ApiResponse Status="OK" xmlns="http://api.namecheap.com/xml.response">
  <CommandResponse Type="namecheap.domains.dns.getHosts">
    <DomainDNSGetHostsResult Domain="three.ws" EmailType="OX" IsUsingOurDNS="true">
      <host HostId="1" Name="@" Type="A" Address="136.68.246.178" MXPref="10" TTL="1800" AssociatedAppTitle="" FriendlyName="" IsActive="true" IsDDNSEnabled="false" />
      <host HostId="2" Name="@" Type="TXT" Address="google-site-verification=abc" MXPref="10" TTL="1800" />
      <host HostId="3" Name="@" Type="TXT" Address="google-gws-recovery-domain-verification=72754452" MXPref="10" TTL="1800" />
      <host HostId="4" Name="@" Type="CAA" Address="0 issue &quot;pki.goog&quot;" MXPref="10" TTL="1800" />
      <host HostId="5" Name="send" Type="TXT" Address="v=spf1 include:amazonses.com ~all" MXPref="10" TTL="1800" />
      <host HostId="6" Name="note" Type="TXT" Address="a&amp;b &lt;c&gt; &apos;d&apos;" MXPref="10" TTL="1800" />
    </DomainDNSGetHostsResult>
  </CommandResponse>
</ApiResponse>`;

describe('parseHosts', () => {
	it('decodes XML entities so a value is written back exactly as it is served', () => {
		const hosts = parseHosts(XML).hosts;
		expect(hosts.find((h) => h.type === 'CAA').address).toBe('0 issue "pki.goog"');
		expect(hosts.find((h) => h.name === 'note').address).toBe("a&b <c> 'd'");
	});

	it('reads the domain mail mode so an apply can hand it back unchanged', () => {
		expect(parseHosts(XML).emailType).toBe('OX');
	});
});

describe('planHosts', () => {
	const current = () => parseHosts(XML).hosts;

	it('appends a record beside others of the same name and type without dropping them', () => {
		const spf = { name: '@', type: 'TXT', address: 'v=spf1 include:spf.privateemail.com ~all' };
		const { next, dropped } = planHosts(current(), { append: [spf] });
		expect(dropped).toEqual([]);
		expect(next.filter((h) => h.name === '@' && h.type === 'TXT').map((h) => h.address)).toEqual([
			'google-site-verification=abc',
			'google-gws-recovery-domain-verification=72754452',
			'v=spf1 include:spf.privateemail.com ~all',
		]);
	});

	it('does not duplicate an appended record that already exists, so a re-run changes nothing', () => {
		const caa = { name: '@', type: 'CAA', address: '0 issue "pki.goog"' };
		const { next, added } = planHosts(current(), { append: [caa] });
		expect(added).toEqual([]);
		expect(next).toHaveLength(current().length);
	});

	it('still replaces the whole name+type set for add, and drops exact matches for remove', () => {
		const { next, dropped } = planHosts(current(), {
			add: [{ name: 'send', type: 'TXT', address: 'v=spf1 include:amazonses.com -all' }],
			remove: [{ name: 'note', type: 'TXT' }],
		});
		expect(dropped.map((h) => h.name)).toEqual(['send', 'note']);
		expect(next.find((h) => h.name === 'send').address).toBe('v=spf1 include:amazonses.com -all');
	});

	it('treats an add that matches what is live as no change, so a re-run makes no zone write', () => {
		const dmarc = { name: '_dmarc', type: 'TXT', address: 'v=DMARC1; p=none; rua=mailto:security@three.ws' };
		const once = planHosts(current(), { add: [dmarc] });
		const twice = planHosts(once.next, { add: [dmarc] });
		expect(twice.dropped).toEqual([]);
		expect(twice.added).toEqual([]);
		expect(twice.next).toHaveLength(once.next.length);
	});

	it('still rewrites a live add record whose TTL or MX preference the plan changes', () => {
		const mx = { name: 'send', type: 'MX', address: 'feedback-smtp.us-east-1.amazonses.com', mxPref: '10' };
		const once = planHosts(current(), { add: [mx] });
		const repref = planHosts(once.next, { add: [{ ...mx, mxPref: '20' }] });
		expect(repref.dropped.map((h) => h.mxPref)).toEqual(['10']);
		expect(repref.added.map((h) => h.mxPref)).toEqual(['20']);
		const rettl = planHosts(once.next, { add: [{ ...mx, ttl: '300' }] });
		expect(rettl.added.map((h) => h.ttl)).toEqual(['300']);
	});
});

describe('setHostsParams', () => {
	const hosts = () => parseHosts(XML).hosts;

	it('hands the current EmailType back, so Private Email routing survives an apply', () => {
		expect(setHostsParams('three.ws', hosts(), 'OX').EmailType).toBe('OX');
	});

	it('sends the decoded CAA value, which the transport then form-encodes once', () => {
		const p = setHostsParams('three.ws', hosts(), 'OX');
		const i = Object.entries(p).find(([k, v]) => k.startsWith('RecordType') && v === 'CAA')[0].slice('RecordType'.length);
		expect(p[`Address${i}`]).toBe('0 issue "pki.goog"');
		expect(p.SLD).toBe('three');
		expect(p.TLD).toBe('ws');
	});
});

describe('planHosts guards', () => {
	const current = () => parseHosts(XML).hosts;

	it('refuses a CNAME that would share its name with any other record (RFC 1034)', () => {
		expect(() => planHosts(current(), { add: [{ name: 'send', type: 'CNAME', address: 'send.forge.rmta.net' }] })).toThrow(/CNAME at send would sit beside TXT/);
		expect(() => planHosts(current(), { add: [{ name: 'mail', type: 'CNAME', address: 'send.forge.rmta.net' }] })).not.toThrow();
	});
});

describe('emailModeSwitchProblems', () => {
	const PE_MX = [{ name: '@', type: 'MX', address: 'mx1.privateemail.com', mxPref: '10', ttl: '1800' }, { name: '@', type: 'MX', address: 'mx2.privateemail.com', mxPref: '10', ttl: '1800' }];
	const PE_DKIM = { name: 'default._domainkey', type: 'TXT', address: 'v=DKIM1;k=rsa;p=MIIB', ttl: '1800' };
	const live = { mx: ['mx1.privateemail.com', 'mx2.privateemail.com'], txt: { 'default._domainkey': ['v=DKIM1;k=rsa;p=MIIB'] } };
	const sendMx = { name: 'send', type: 'MX', address: 'feedback-smtp.us-east-1.amazonses.com', mxPref: '10', ttl: '1800' };

	it('allows an apply that keeps the current mode and adds no MX', () => {
		expect(emailModeSwitchProblems({ currentType: 'OX', nextType: 'OX', next: current(), live })).toEqual([]);
	});

	it('demands an explicit decision before MX records go into a Private Email zone', () => {
		expect(emailModeSwitchProblems({ currentType: 'OX', nextType: 'OX', next: [...current(), sendMx], added: [sendMx], live })[0]).toMatch(/set "emailType"/);
		expect(emailModeSwitchProblems({ currentType: 'OX', nextType: 'OX', next: [...current(), ...PE_MX], added: [], live })).toEqual([]);
	});

	it('refuses to leave Private Email mode without the live MX and DKIM records in the plan', () => {
		const problems = emailModeSwitchProblems({ currentType: 'OX', nextType: 'MX', next: [...current(), sendMx], live });
		expect(problems).toEqual([
			expect.stringMatching(/MX mx1\.privateemail\.com at @ is served today/),
			expect.stringMatching(/MX mx2\.privateemail\.com at @ is served today/),
			expect.stringMatching(/TXT at default\._domainkey is served today/),
		]);
	});

	it('allows the switch once the plan carries everything Private Email serves today', () => {
		expect(emailModeSwitchProblems({ currentType: 'OX', nextType: 'MX', next: [...current(), sendMx, ...PE_MX, PE_DKIM], live })).toEqual([]);
	});

	it('refuses to leave Private Email mode while dropping the autodiscover records mail clients configure from', () => {
		const withAuto = { ...live, cname: { autodiscover: 'privateemail.com', autoconfig: 'privateemail.com' }, srv: { '_autodiscover._tcp': [{ priority: 0, weight: 0, port: 443, target: 'autodiscover.privateemail.com' }] } };
		const base = [...current(), sendMx, ...PE_MX, PE_DKIM];
		expect(emailModeSwitchProblems({ currentType: 'OX', nextType: 'MX', next: base, live: withAuto })).toEqual([
			expect.stringMatching(/CNAME at autodiscover \(privateemail\.com\) is served today/),
			expect.stringMatching(/CNAME at autoconfig \(privateemail\.com\) is served today/),
			expect.stringMatching(/SRV at _autodiscover\._tcp \(0 0 443 autodiscover\.privateemail\.com\) is served today/),
		]);
		const carried = [
			...base,
			{ name: 'autodiscover', type: 'CNAME', address: 'privateemail.com.', ttl: '1800' },
			{ name: 'autoconfig', type: 'CNAME', address: 'privateemail.com', ttl: '1800' },
			{ name: '_autodiscover._tcp', type: 'SRV', address: '0 0 443 autodiscover.privateemail.com.', ttl: '1800' },
		];
		expect(emailModeSwitchProblems({ currentType: 'OX', nextType: 'MX', next: carried, live: withAuto })).toEqual([]);
	});
});

function current() {
	return parseHosts(XML).hosts;
}
