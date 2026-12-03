// DNS security posture for a domain: DNSSEC chain health, CAA against the CAs
// that actually issue our certificates, and the mail-authentication records
// (SPF, DKIM, DMARC) for every sender we use. Read by scripts/check-dns-posture.mjs
// (`npm run check:dns`) and the gcp-triage deep sweep. The runbook that changes
// these records is docs/ops/dns-security.md.
//
// Every rule here guards an outage as much as an attack, because the hardening
// records are the ones that break things when they are wrong:
//   - A DS at the registrar with no matching DNSKEY makes every name in the
//     zone SERVFAIL for validating resolvers (most of the internet).
//   - A CAA set that leaves out the CA a host renews with makes that renewal
//     fail silently, then the certificate expires.
//   - Two SPF records, or more than 10 DNS lookups in one, is a permerror that
//     fails SPF for every message. A DMARC policy above none while a sender is
//     not DKIM-aligned bounces that sender's mail.

import crypto from 'node:crypto';
import { answersOf, query } from './dns-wire.mjs';
import { handshake } from './tls-posture.mjs';

// Certificate issuer organization -> the CAA issuer domain that CA checks.
export const CA_DOMAINS = Object.freeze([
	[/google trust services/i, 'pki.goog'],
	[/let'?s encrypt/i, 'letsencrypt.org'],
	[/^ssl corp|ssl\.com/i, 'ssl.com'],
	[/sectigo|comodo|zerossl/i, 'sectigo.com'],
	[/digicert|geotrust|thawte|rapidssl/i, 'digicert.com'],
	[/godaddy|starfield/i, 'godaddy.com'],
	[/amazon/i, 'amazon.com'],
	[/globalsign/i, 'globalsign.com'],
]);

export const caDomainFor = (issuerOrg) => CA_DOMAINS.find(([re]) => re.test(issuerOrg || ''))?.[1] || null;

// CAs a CAA set for three.ws must keep, and why. Dropping one breaks a renewal
// that is not visible from the apex certificate alone.
export const REQUIRED_ISSUERS = Object.freeze({
	'pki.goog': 'Google-managed certificates on the load balancer (three.ws, www, agent subdomains) and Cloud Run domain mappings issue from Google Trust Services.',
	'letsencrypt.org': 'Google-managed certificates may be issued by Let\'s Encrypt (Google requires CAA to allow both), and Privy\'s Cloudflare custom hostname (privy.three.ws) currently renews with it.',
	'ssl.com': 'privy.three.ws is a Cloudflare custom hostname, and Cloudflare rotates its issuer between Let\'s Encrypt, Google Trust Services and SSL.com.',
});

const KNOWN_CAA_TAGS = new Set(['issue', 'issuewild', 'iodef', 'issuemail', 'issuevmc', 'contactemail', 'contactphone']);
const SPF_LOOKUP_TERM = /^[+~?-]?(include:|a(?:[:/]|$)|mx(?:[:/]|$)|ptr(?::|$)|exists:|redirect=)/i;
const DAY = 86400000;

const isSpf = (t) => /^v=spf1(\s|$)/i.test(t);
const isDmarc = (t) => /^v=DMARC1(\s*;|$)/i.test(t);

export function parseTags(record) {
	const out = {};
	for (const part of record.split(';')) {
		const i = part.indexOf('=');
		if (i > 0) out[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
	}
	return out;
}

// RFC 8659: `issue` value is an issuer domain, optionally followed by
// parameters after `;`. An empty domain (";") forbids issuance.
export const caaIssuerDomain = (value) => value.split(';')[0].trim().toLowerCase();

// Size of the RSA key in a DKIM record, or null when it is not RSA or unreadable.
export function dkimKeyBits(record) {
	const tags = parseTags(record);
	if (tags.k && tags.k.toLowerCase() !== 'rsa') return null;
	if (!tags.p) return 0; // empty p= means the key was revoked
	try {
		const key = crypto.createPublicKey({ key: Buffer.from(tags.p.replace(/\s+/g, ''), 'base64'), format: 'der', type: 'spki' });
		return key.asymmetricKeyDetails?.modulusLength ?? null;
	} catch {
		return null;
	}
}

/**
 * What public DNS serves for Private Email today: apex MX (with preferences),
 * its DKIM key, and the autodiscover/autoconfig records mail clients configure
 * from. scripts/namecheap-dns.mjs refuses a mail-mode change that would drop
 * any of it; scripts/resend-dns-plan.mjs carries what it can into the plan.
 */
export const PRIVATE_EMAIL_CNAMES = Object.freeze(['autodiscover', 'autoconfig']);
export const PRIVATE_EMAIL_SRV = Object.freeze(['_autodiscover._tcp']);

export async function livePrivateEmail(domain, { resolver = '1.1.1.1', timeoutMs = 5000 } = {}) {
	const ask = (name, type) => query(name, type, { server: resolver, timeoutMs });
	const [mx, dkim, cnames, srvs] = await Promise.all([
		ask(domain, 'MX'),
		ask(`default._domainkey.${domain}`, 'TXT'),
		Promise.all(PRIVATE_EMAIL_CNAMES.map((n) => ask(`${n}.${domain}`, 'CNAME'))),
		Promise.all(PRIVATE_EMAIL_SRV.map((n) => ask(`${n}.${domain}`, 'SRV'))),
	]);
	const records = answersOf(mx, 'MX');
	const dkimValues = answersOf(dkim, 'TXT').filter((t) => /(^|;)\s*(v=DKIM1|p=)/i.test(t));
	const cname = {};
	PRIVATE_EMAIL_CNAMES.forEach((n, i) => { const [t] = answersOf(cnames[i], 'CNAME'); if (t) cname[n] = t.toLowerCase(); });
	const srv = {};
	PRIVATE_EMAIL_SRV.forEach((n, i) => { const r = answersOf(srvs[i], 'SRV'); if (r.length) srv[n] = r.map((x) => ({ ...x, target: x.target.toLowerCase() })); });
	return {
		mx: records.map((r) => r.exchange.toLowerCase()),
		mxPref: Object.fromEntries(records.map((r) => [r.exchange.toLowerCase(), String(r.preference)])),
		txt: dkimValues.length ? { 'default._domainkey': dkimValues } : {},
		cname,
		srv,
	};
}

async function effectiveCaa(host, ask) {
	const labels = host.replace(/\.$/, '').split('.');
	for (let i = 0; i < labels.length; i++) {
		const name = labels.slice(i).join('.');
		const msg = await ask(name, 'CAA');
		const recs = answersOf(msg, 'CAA');
		if (recs.length) return { at: name, records: recs };
	}
	return { at: null, records: [] };
}

/**
 * Collect everything evaluateDnsPosture needs, from one validating resolver.
 * @param {string} domain registered domain (the zone apex)
 * @param {{ hosts?: string[], dkimSelectors?: string[], resend?: boolean, resolver?: string, timeoutMs?: number }} [o]
 */
export async function probeDnsPosture(domain, { hosts = [domain], dkimSelectors = [], resend = false, resolver = '1.1.1.1', timeoutMs = 5000 } = {}) {
	const ask = (name, type, extra = {}) => query(name, type, { server: resolver, timeoutMs, ...extra });
	const txt = async (name) => answersOf(await ask(name, 'TXT'), 'TXT');

	const [apexA, ds, dnskey, mx, apexTxt, dmarc, tlsRpt, mtaSts] = await Promise.all([
		ask(domain, 'A'), ask(domain, 'DS'), ask(domain, 'DNSKEY'), ask(domain, 'MX'),
		txt(domain), txt(`_dmarc.${domain}`), txt(`_smtp._tls.${domain}`), txt(`_mta-sts.${domain}`),
	]);
	// SERVFAIL that clears with checking disabled is a broken signature chain,
	// not an unreachable server.
	const bogus = apexA.rcode === 'SERVFAIL' && (await ask(domain, 'A', { checkingDisabled: true })).rcode === 'NOERROR';
	const rrsigs = [...answersOf(apexA, 'RRSIG'), ...answersOf(dnskey, 'RRSIG')];

	const mxHosts = answersOf(mx, 'MX').map((r) => r.exchange.toLowerCase());
	const selectors = [...new Set([...dkimSelectors, ...(mxHosts.some((h) => h.endsWith('privateemail.com')) ? ['default'] : []), ...(resend ? ['resend'] : [])])];
	const dkim = Object.fromEntries(await Promise.all(selectors.map(async (s) => [s, (await txt(`${s}._domainkey.${domain}`)).filter((t) => /(^|;)\s*(v=DKIM1|p=)/i.test(t))])));

	let resendMail = null;
	if (resend) {
		const [sendMx, sendTxt] = await Promise.all([ask(`send.${domain}`, 'MX'), txt(`send.${domain}`)]);
		resendMail = { mx: answersOf(sendMx, 'MX').map((r) => r.exchange.toLowerCase()), spf: sendTxt.filter(isSpf) };
	}

	const caa = await Promise.all(hosts.map(async (host) => {
		const [set, hs] = await Promise.all([effectiveCaa(host, ask), handshake({ servername: host, timeoutMs: 8000 })]);
		return { host, ...set, cert: hs.ok ? hs.cert : null, certError: hs.ok ? null : hs.error };
	}));

	return {
		domain,
		resolver,
		probedAt: new Date().toISOString(),
		dnssec: {
			rcode: apexA.rcode,
			authenticated: apexA.authenticated,
			bogus,
			ds: answersOf(ds, 'DS'),
			dnskeys: answersOf(dnskey, 'DNSKEY'),
			rrsigs,
		},
		caa,
		mail: {
			mx: mxHosts,
			spf: apexTxt.filter(isSpf),
			dmarc: dmarc.filter(isDmarc),
			dkim,
			resend: resendMail,
			tlsRpt: tlsRpt.filter((t) => /^v=TLSRPTv1/i.test(t)),
			mtaSts: mtaSts.filter((t) => /^v=STSv1/i.test(t)),
		},
	};
}

/**
 * @returns {{ pass: boolean, findings: Array<{ level: 'fail'|'warn'|'info', check: string, message: string, action?: string }> }}
 */
export function evaluateDnsPosture(p, { now = Date.now(), requiredIssuers = REQUIRED_ISSUERS } = {}) {
	const findings = [];
	const add = (level, check, message, action) => findings.push({ level, check, message, ...(action ? { action } : {}) });
	const d = p.domain;

	// DNSSEC
	const { dnssec } = p;
	const ksks = dnssec.dnskeys.filter((k) => k.sep && k.zoneKey);
	const dsMatched = dnssec.ds.filter((ds) => ksks.some((k) => k.keyTag === ds.keyTag && k.algorithm === ds.algorithm));
	const rollback = 'Remove the DS record at the registrar (Namecheap: Domain List, Manage, Advanced DNS, DNSSEC) or restore the DNSKEY it names. Do this immediately; validating resolvers keep failing until the parent DS TTL expires.';
	if (dnssec.bogus) {
		add('fail', 'dnssec', `DNSSEC validation fails for ${d}: validating resolvers return SERVFAIL for every name in the zone`, rollback);
	} else if (dnssec.ds.length && !dsMatched.length) {
		add('fail', 'dnssec', `DS at the parent (key tag ${dnssec.ds.map((x) => x.keyTag).join(', ')}) matches no key-signing DNSKEY in the zone`, rollback);
	} else if (dnssec.ds.length && !dnssec.authenticated) {
		add('fail', 'dnssec', `${d} has a DS but ${p.resolver} did not authenticate the answer (rcode ${dnssec.rcode})`, 'Confirm with `delv @1.1.1.1 ' + d + '`; a DS that does not validate is one step from a zone-wide outage.');
	} else if (!dnssec.ds.length && dnssec.authenticated) {
		add('info', 'dnssec', `${d} has no DS of its own and its answers are authenticated: it is validated as part of its parent zone`);
	} else if (!dnssec.ds.length) {
		add('warn', 'dnssec', `${d} is not DNSSEC-signed: resolvers cannot tell a forged answer from a real one`, 'Enable DNSSEC at the registrar; follow docs/ops/dns-security.md (DNSSEC) and re-run npm run check:dns.');
	} else {
		const algs = [...new Set(dsMatched.map((x) => x.algorithm))].join(', ');
		add('info', 'dnssec', `signed and validated; DS key tag ${dsMatched.map((x) => x.keyTag).join(', ')} (algorithm ${algs}) matches the zone KSK`);
		if (dsMatched.every((x) => x.digestType === 1)) add('warn', 'dnssec', 'the only DS digest is SHA-1 (digest type 1)', 'Publish a SHA-256 (type 2) DS at the registrar alongside it, then remove the SHA-1 one.');
		if (dsMatched.some((x) => [5, 7].includes(x.algorithm))) add('warn', 'dnssec', 'the zone signs with RSASHA1 (algorithm 5/7), which validators are dropping', 'Roll to algorithm 13 (ECDSAP256SHA256) at the DNS host.');
	}
	if (dnssec.rrsigs.length) {
		const soonest = Math.min(...dnssec.rrsigs.map((s) => Date.parse(s.expiration)));
		const days = (soonest - now) / DAY;
		if (days < 1) add('fail', 'dnssec', `zone signatures expire in ${Math.max(0, days * 24).toFixed(1)} hours (${new Date(soonest).toISOString()})`, `The DNS host has stopped re-signing ${d}. Open a ticket with the DNS host now, and if it cannot re-sign before expiry, remove the DS at the registrar to fall back to unsigned instead of failing.`);
		else if (days < 3) add('warn', 'dnssec', `zone signatures expire in ${days.toFixed(1)} days (${new Date(soonest).toISOString()})`, 'The DNS host normally re-signs about a week ahead; re-run tomorrow and escalate if the expiry has not moved.');
	}

	// CAA
	const anyCaa = p.caa.some((h) => h.records.length);
	if (!anyCaa) add('warn', 'caa', `no CAA record covers ${p.caa.map((h) => h.host).join(', ')}: any public CA may issue a certificate for them`, 'Publish the CAA set in docs/ops/dns-security.md (CAA); it keeps every CA we renew with.');
	const reported = new Set();
	for (const h of p.caa) {
		const issuer = h.cert ? caDomainFor(h.cert.issuerOrg) : null;
		if (h.cert && !issuer) add('warn', 'caa', `${h.host}: no CAA mapping for issuer "${h.cert.issuerOrg}"`, 'Add the CA to CA_DOMAINS in scripts/lib/dns-posture.mjs so CAA changes are checked against it.');
		if (!h.records.length) {
			if (h.cert) add('info', 'caa', `${h.host}: certificate from ${h.cert.issuerOrg} (${issuer || 'unmapped'}), no CAA restriction`);
			continue;
		}
		const issue = h.records.filter((r) => r.tag === 'issue').map((r) => caaIssuerDomain(r.value));
		const wild = h.records.filter((r) => r.tag === 'issuewild').map((r) => caaIssuerDomain(r.value));
		const allowed = (dom, wildcard) => (wildcard && wild.length ? wild : issue).includes(dom);
		if (h.cert && issuer && !allowed(issuer, h.cert.wildcard)) {
			add('fail', 'caa', `${h.host}: CAA at ${h.at} does not allow ${issuer}, the CA that issued its live certificate; the next renewal will be refused`, `Add \`0 ${h.cert.wildcard && wild.length ? 'issuewild' : 'issue'} "${issuer}"\` at ${h.at}.`);
		} else if (h.cert) {
			add('info', 'caa', `${h.host}: certificate from ${h.cert.issuerOrg} is allowed by CAA at ${h.at}`);
		}
		if (reported.has(h.at)) continue;
		reported.add(h.at);
		for (const r of h.records.filter((x) => x.critical && !KNOWN_CAA_TAGS.has(x.tag))) {
			add('fail', 'caa', `CAA at ${h.at} carries critical unknown tag "${r.tag}": every CA must refuse to issue`, `Remove the record or clear its critical flag (128 -> 0) at ${h.at}.`);
		}
		if (issue.includes('') && issue.length === 1) add('fail', 'caa', `CAA at ${h.at} forbids all issuance (issue ";")`, 'Replace it with the CAA set in docs/ops/dns-security.md.');
		if (h.at === d || h.at.endsWith(`.${d}`)) {
			for (const [dom, why] of Object.entries(requiredIssuers)) {
				if (!issue.includes(dom)) add('fail', 'caa', `CAA at ${h.at} leaves out ${dom}: ${why}`, `Add \`0 issue "${dom}"\` at ${h.at}.`);
				else if (wild.length && !wild.includes(dom)) add('warn', 'caa', `issuewild at ${h.at} leaves out ${dom}, so wildcard certificates from it would be refused`, `Add \`0 issuewild "${dom}"\` or drop issuewild so wildcards follow the issue list.`);
			}
		}
		if (!h.records.some((r) => r.tag === 'iodef')) add('info', 'caa', `CAA at ${h.at} has no iodef, so a CA has no address to report a refused request to`);
	}

	// Mail authentication
	const m = p.mail;
	const usesPrivateEmail = m.mx.some((h) => h.endsWith('privateemail.com'));
	const dmarcTags = m.dmarc.length === 1 ? parseTags(m.dmarc[0]) : null;
	const enforcing = dmarcTags && ['quarantine', 'reject'].includes((dmarcTags.p || '').toLowerCase()) && dmarcTags.pct !== '0';

	if (m.spf.length > 1) add('fail', 'spf', `${d} publishes ${m.spf.length} SPF records; receivers treat that as a permerror and SPF fails for every message`, 'Merge them into one v=spf1 record.');
	else if (!m.spf.length) add('warn', 'spf', `${d} has no SPF record: receivers get no signal that mail claiming to be @${d} from elsewhere is forged`, `Append \`v=spf1${usesPrivateEmail ? ' include:spf.privateemail.com' : ''} ~all\` as a TXT at ${d} (docs/ops/dns-security.md, SPF). Use append, not add, so other TXT records at that name stay.`);
	else {
		const terms = m.spf[0].split(/\s+/).slice(1);
		const lookups = terms.filter((t) => SPF_LOOKUP_TERM.test(t)).length;
		const all = terms.find((t) => /^[+~?-]?all$/i.test(t));
		if (lookups > 10) add('fail', 'spf', `SPF at ${d} needs ${lookups} top-level DNS lookups; over 10 is a permerror`, 'Flatten includes or move senders to subdomains.');
		if (!all || /^\+?all$/i.test(all)) add('fail', 'spf', `SPF at ${d} ends in ${all || 'no all term'}, which lets any server pass`, 'End the record with ~all (or -all once DMARC reports are clean).');
		if (usesPrivateEmail && !/include:spf\.privateemail\.com/i.test(m.spf[0])) add('fail', 'spf', `MX is Private Email but SPF at ${d} does not include spf.privateemail.com, so the team's own mail fails SPF`, 'Add include:spf.privateemail.com to the SPF record.');
	}

	if (m.dmarc.length > 1) add('fail', 'dmarc', `_dmarc.${d} has ${m.dmarc.length} DMARC records; receivers ignore all of them`, 'Keep exactly one.');
	else if (!dmarcTags) add('warn', 'dmarc', `${d} has no DMARC record: forged @${d} mail is judged by each receiver's own rules`, 'Publish the monitoring record in docs/ops/dns-security.md (DMARC): p=none with rua, then tighten once reports show every sender aligned.');
	else {
		if (!dmarcTags.rua) add('warn', 'dmarc', `DMARC at ${d} has no rua, so nobody sees which senders fail`, 'Add rua=mailto:<mailbox> so aggregate reports arrive.');
		if (!enforcing) add('warn', 'dmarc', `DMARC at ${d} is p=${dmarcTags.p || '?'}: reports only, forged mail is still delivered`, 'Raise to p=quarantine once aggregate reports show every legitimate sender passing DKIM alignment (docs/ops/dns-security.md, DMARC stages).');
		else add('info', 'dmarc', `DMARC at ${d} enforces p=${dmarcTags.p}`);
	}

	for (const [selector, recs] of Object.entries(m.dkim)) {
		const who = selector === 'resend' ? 'Resend (transactional mail from the app)' : selector === 'default' ? 'Private Email (team mailboxes)' : `selector ${selector}`;
		if (!recs.length) {
			add(enforcing ? 'fail' : 'warn', 'dkim', `${who}: no DKIM key at ${selector}._domainkey.${d}, so its mail is not DKIM-aligned${enforcing ? ' and DMARC is rejecting it' : ' and will fail DMARC once the policy is raised'}`, selector === 'resend' ? 'Run `node scripts/resend-dns-plan.mjs` to fetch the exact records from Resend, then apply the plan it writes.' : `Publish the ${who} DKIM key from the provider's dashboard.`);
			continue;
		}
		const bits = dkimKeyBits(recs[0]);
		if (bits === 0) add('warn', 'dkim', `${who}: the DKIM key at ${selector}._domainkey.${d} is revoked (empty p=)`, 'Publish the current key from the provider.');
		else if (bits && bits < 2048) add('warn', 'dkim', `${who}: DKIM key is RSA-${bits}; 1024-bit keys are factorable by well-funded attackers`, 'Rotate to a 2048-bit key in the provider dashboard.');
		else add('info', 'dkim', `${who}: DKIM key present${bits ? ` (RSA-${bits})` : ''}`);
	}

	if (m.resend) {
		if (!m.resend.spf.some((t) => /include:amazonses\.com/i.test(t))) add('warn', 'resend', `send.${d} has no SPF including amazonses.com: Resend's return-path fails SPF`, 'Run node scripts/resend-dns-plan.mjs and apply the plan.');
		if (!m.resend.mx.some((h) => /^feedback-smtp\.[a-z0-9-]+\.amazonses\.com$/.test(h))) add('warn', 'resend', `send.${d} has no feedback-smtp MX: Resend cannot receive bounces and complaints, and marks the domain unverified`, 'Run node scripts/resend-dns-plan.mjs and apply the plan.');
	}

	if (m.mx.length) {
		if (!m.tlsRpt.length) add('info', 'mail-tls', `no TLS-RPT record at _smtp._tls.${d}: failures to deliver inbound mail over TLS go unreported`);
		if (!m.mtaSts.length) add('info', 'mail-tls', `no MTA-STS at _mta-sts.${d}: inbound mail TLS is opportunistic and can be stripped by a network attacker`);
	}

	return { pass: !findings.some((f) => f.level === 'fail'), findings };
}
