// The GCP project cutover plan (docs/ops/dns-plans/three.ws.cutover.json): the
// one zone write that moves three.ws from the old project's load balancer to
// the `three-ws` project's. Namecheap's setHosts rewrites the whole zone, so
// this pins that the move touches the two web A records and nothing else: not
// the certificate-authorization CNAMEs the new certificate renews through, not
// the verification TXTs, not the CAA, SPF or DMARC from the hardening plan,
// and not the Private Email mail mode.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { emailModeSwitchProblems, planHosts } from '../scripts/lib/namecheap-hosts.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const entryOf = (file) => JSON.parse(read(file)).find((e) => e.domain === 'three.ws');
const cutover = entryOf('../docs/ops/dns-plans/three.ws.cutover.json');
const hardening = entryOf('../docs/ops/dns-plans/three.ws.hardening.json');

// The address the migration runbook reserved for the new load balancer.
const NEW_IP = read('../docs/ops/gcp-project-migration.md').match(/Static IP \| `three-ws-ip` = \*\*([\d.]+)\*\*/)[1];
const OLD_IP = '136.68.246.178';

const host = (name, type, address) => ({ name, type, address, mxPref: '10', ttl: '1800' });
// The zone as getHosts returns it before the cutover. Verification values are
// synthetic; only their presence matters.
const CURRENT = [
	host('@', 'A', OLD_IP),
	host('www', 'A', OLD_IP),
	host('world', 'CNAME', 'ghs.googlehosted.com.'),
	host('privy', 'CNAME', 'cmq0xdmk400s80cl5u6c1t8jl.api.privy.systems.'),
	host('_acme-challenge', 'CNAME', 'f7f2a1c4-effc-42ac-afba-8f85888878f4.4.authorize.certificatemanager.goog.'),
	host('_acme-challenge.www', 'CNAME', '1dfdc7cc-6f02-4711-8bca-925261ae3fa8.19.authorize.certificatemanager.goog.'),
	host('@', 'TXT', 'google-site-verification=synthetic-one'),
	host('@', 'TXT', 'google-site-verification=synthetic-two'),
	host('send', 'TXT', 'v=spf1 include:amazonses.com ~all'),
];
const live = { mx: ['mx1.privateemail.com', 'mx2.privateemail.com'], txt: { 'default._domainkey': ['v=DKIM1;k=rsa;p=MIIB'] } };

describe('three.ws GCP cutover plan', () => {
	const { next, dropped, added } = planHosts(CURRENT, cutover);

	it('points the apex and www at the three-ws project load balancer named in the migration runbook', () => {
		expect(NEW_IP).not.toBe(OLD_IP);
		expect(next.filter((h) => h.type === 'A').map((h) => `${h.name} ${h.address}`).sort()).toEqual([`@ ${NEW_IP}`, `www ${NEW_IP}`]);
	});

	it('drops only the two old A records, so certificate renewal, verification and other hosts are untouched', () => {
		expect(dropped.map((h) => `${h.type} ${h.name} ${h.address}`).sort()).toEqual([`A @ ${OLD_IP}`, `A www ${OLD_IP}`]);
		for (const h of CURRENT.filter((c) => c.type !== 'A')) expect(next).toContainEqual(h);
		expect(added).toHaveLength(2);
	});

	it('keeps Private Email mode, since it adds no MX', () => {
		expect(emailModeSwitchProblems({ currentType: 'OX', nextType: 'OX', next, added, live })).toEqual([]);
	});

	it('is a no-op once live, so re-running it after the move writes nothing', () => {
		const again = planHosts(next, cutover);
		expect(again.added).toEqual([]);
		expect(again.dropped).toEqual([]);
	});

	it('leaves the hardening records in place whichever of the two plans is applied first', () => {
		const hardenedThenCut = planHosts(planHosts(CURRENT, hardening).next, cutover);
		const cutThenHardened = planHosts(next, hardening);
		const key = (h) => `${h.type} ${h.name} ${h.address}`;
		expect(hardenedThenCut.next.map(key).sort()).toEqual(cutThenHardened.next.map(key).sort());
		expect(cutThenHardened.dropped).toEqual([]);
		expect(hardenedThenCut.next.filter((h) => h.type === 'CAA')).toHaveLength(4);
	});
});
