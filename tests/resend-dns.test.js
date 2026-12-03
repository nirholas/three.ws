// Turning Resend's domain records into Namecheap plans (scripts/lib/resend-dns.mjs).
// The records come from Resend's API, so this is where a record meant for some
// other setup (inbound mail at the apex, click tracking we do not use) is kept
// out of our zone, and where the one change that touches team mail (an MX
// record, which needs Private Email mode left behind) is split into its own,
// separately applied plan.
import { describe, expect, it } from 'vitest';
import { resendPlans } from '../scripts/lib/resend-dns.mjs';

// Shape of GET https://api.resend.com/domains/:id (resend.com/docs/api-reference/domains/get-domain).
const detail = (records, extra = {}) => ({
	object: 'domain', id: 'd_1', name: 'three.ws', status: 'partially_failed', region: 'us-east-1',
	open_tracking: false, click_tracking: false, tracking_subdomain: 'links', records, ...extra,
});
const SPF_MX = { record: 'SPF', name: 'send', type: 'MX', ttl: 'Auto', status: 'failed', value: 'feedback-smtp.us-east-1.amazonses.com', priority: 10 };
const SPF_TXT = { record: 'SPF', name: 'send', type: 'TXT', ttl: 'Auto', status: 'verified', value: '"v=spf1 include:amazonses.com ~all"' };
const DKIM = { record: 'DKIM', name: 'resend._domainkey', type: 'TXT', ttl: 'Auto', status: 'failed', value: 'p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCB' };
const TRACKING = { record: 'Tracking', name: 'links.three.ws', type: 'CNAME', ttl: 'Auto', status: 'not_started', value: 'links1.resend-dns.com' };
const RECEIVING = { record: 'Receiving', name: '@', type: 'MX', ttl: 'Auto', status: 'not_started', value: 'inbound-smtp.us-east-1.amazonaws.com', priority: 10 };
const live = { mx: ['mx1.privateemail.com', 'mx2.privateemail.com'], txt: { 'default._domainkey': ['v=DKIM1;k=rsa;p=MIIB'] } };

describe('resendPlans', () => {
	it('puts DKIM and the send-domain SPF in the safe plan, with Resend\'s quoting removed', () => {
		const { dkim } = resendPlans('three.ws', detail([SPF_MX, SPF_TXT, DKIM]), { live });
		expect(dkim).toEqual({
			domain: 'three.ws',
			add: [
				{ name: 'send', type: 'TXT', address: 'v=spf1 include:amazonses.com ~all', ttl: '1800' },
				{ name: 'resend._domainkey', type: 'TXT', address: 'p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCB', ttl: '1800' },
			],
		});
	});

	it('moves the bounce MX into its own plan that leaves Private Email mode carrying every live mail record', () => {
		const { mx } = resendPlans('three.ws', detail([SPF_MX, SPF_TXT, DKIM]), { live });
		expect(mx).toEqual({
			domain: 'three.ws',
			emailType: 'MX',
			add: [{ name: 'send', type: 'MX', address: 'feedback-smtp.us-east-1.amazonses.com', mxPref: '10', ttl: '1800' }],
			append: [
				{ name: '@', type: 'MX', address: 'mx1.privateemail.com', mxPref: '10', ttl: '1800' },
				{ name: '@', type: 'MX', address: 'mx2.privateemail.com', mxPref: '10', ttl: '1800' },
				{ name: 'default._domainkey', type: 'TXT', address: 'v=DKIM1;k=rsa;p=MIIB', ttl: '1800' },
			],
		});
	});

	it('carries the live autodiscover CNAMEs into the mode switch, and flags the SRV it cannot write blind', () => {
		const withAuto = { ...live, cname: { autodiscover: 'privateemail.com', autoconfig: 'privateemail.com' }, srv: { '_autodiscover._tcp': [{ priority: 0, weight: 0, port: 443, target: 'autodiscover.privateemail.com' }] } };
		const { mx, skipped } = resendPlans('three.ws', detail([SPF_MX, SPF_TXT, DKIM]), { live: withAuto });
		expect(mx.append).toEqual(expect.arrayContaining([
			{ name: 'autodiscover', type: 'CNAME', address: 'privateemail.com', ttl: '1800' },
			{ name: 'autoconfig', type: 'CNAME', address: 'privateemail.com', ttl: '1800' },
		]));
		expect(skipped).toEqual([expect.stringMatching(/SRV _autodiscover\._tcp .*namecheap-dns\.mjs get three\.ws/)]);
	});

	it('never lets an apex MX into a plan, and skips tracking while tracking is off', () => {
		const { dkim, mx, skipped } = resendPlans('three.ws', detail([DKIM, TRACKING, RECEIVING]), { live });
		expect(mx).toBe(null);
		expect(dkim.add.map((r) => r.name)).toEqual(['resend._domainkey']);
		expect(skipped).toEqual([
			expect.stringMatching(/Tracking CNAME links: open and click tracking are off/),
			expect.stringMatching(/Receiving MX @: an MX at the apex would take inbound mail away from the team mailboxes/),
		]);
	});

	it('includes the tracking CNAME, by its relative name, once tracking is turned on', () => {
		const { dkim } = resendPlans('three.ws', detail([DKIM, TRACKING], { click_tracking: true }), { live });
		expect(dkim.add).toContainEqual({ name: 'links', type: 'CNAME', address: 'links1.resend-dns.com', ttl: '1800' });
	});

	it('writes a subdomain sender (agent mail on agents.three.ws) into the three.ws zone, whichever way Resend names its records', () => {
		const sub = (records) => detail(records, { name: 'agents.three.ws' });
		const zoneRelative = resendPlans('agents.three.ws', sub([
			{ ...DKIM, name: 'resend._domainkey.agents' },
			{ ...SPF_TXT, name: 'send.agents' },
			{ ...SPF_MX, name: 'send.agents' },
			{ ...RECEIVING, name: 'agents' },
		]), { live, zone: 'three.ws' });
		const domainRelative = resendPlans('agents.three.ws', sub([
			{ ...DKIM, name: 'resend._domainkey' },
			{ ...SPF_TXT, name: 'send' },
			{ ...SPF_MX, name: 'send' },
			{ ...RECEIVING, name: '@' },
		]), { live, zone: 'three.ws' });
		for (const { dkim, mx, skipped } of [zoneRelative, domainRelative]) {
			expect(dkim.domain).toBe('three.ws');
			expect(dkim.add.map((r) => `${r.type} ${r.name}`)).toEqual(['TXT resend._domainkey.agents', 'TXT send.agents']);
			expect(mx.domain).toBe('three.ws');
			expect(mx.add.map((r) => `${r.type} ${r.name} ${r.address}`)).toEqual([
				'MX send.agents feedback-smtp.us-east-1.amazonses.com',
				'MX agents inbound-smtp.us-east-1.amazonaws.com',
			]);
			expect(mx.append.filter((r) => r.type === 'MX').map((r) => r.name)).toEqual(['@', '@']);
			expect(skipped).toEqual([]);
		}
	});

	it('refuses a zone the sending domain is not inside', () => {
		expect(() => resendPlans('agents.three.ws', detail([DKIM], { name: 'agents.three.ws' }), { live, zone: 'other.ws' })).toThrow(/not inside the other\.ws zone/);
	});

	it('refuses records for a different domain than the one asked for', () => {
		expect(() => resendPlans('three.ws', detail([DKIM], { name: 'agents.three.ws' }), { live })).toThrow(/agents\.three\.ws/);
	});
});
