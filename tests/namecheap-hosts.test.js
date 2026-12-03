// Merge rules for scripts/namecheap-dns.mjs. Namecheap's setHosts REPLACES the
// whole zone, so every record the tool reads back is written again on every
// apply: a value that does not survive the round trip, a record a plan did not
// mean to drop, or a lost mail setting is an outage, not a cosmetic bug.
import { describe, expect, it } from 'vitest';
import { parseHosts, planHosts, setHostsParams } from '../scripts/lib/namecheap-hosts.mjs';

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
