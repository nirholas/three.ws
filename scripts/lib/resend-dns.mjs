// Turn the DNS records Resend asks for (GET /domains/:id) into plans for
// scripts/namecheap-dns.mjs. Used by scripts/resend-dns-plan.mjs; tested in
// tests/resend-dns.test.js.
//
// Two plans, applied separately:
//   dkim: the DKIM key, the send-domain SPF and any CNAMEs. These only add
//         names Resend owns, so they cannot disturb other mail. DKIM alone is
//         what makes app mail DMARC-aligned.
//   mx:   the bounce/complaint MX on the send subdomain. In Private Email mode
//         (EmailType OX) Namecheap manages MX itself, so this plan switches to
//         custom MX and carries the apex MX and DKIM key public DNS serves for
//         Private Email today. Applied on its own, then verified.
//
// Records that do not belong in this zone are skipped with the reason: any
// MX at the apex (Resend inbound "Receiving" mail would take the team's
// inbound mail away from Private Email) and the tracking CNAME while open
// and click tracking are off.

const TTL = '1800'; // Namecheap "automatic"
const unquote = (v) => String(v).replace(/^"([\s\S]*)"$/, '$1');

/**
 * @param {string} domain the sending domain on Resend
 * @param {object} detail Resend GET /domains/:id response
 * @param {{ live: { mx: string[], mxPref?: Record<string, string>, txt: Record<string, string[]>, cname?: Record<string, string>, srv?: Record<string, object[]> }, zone?: string }} o
 *   live: public DNS for Private Email in the zone today (livePrivateEmail); zone: the Namecheap domain holding the records (defaults to domain)
 */
export function resendPlans(domain, detail, { live, zone = domain }) {
	if (String(detail.name).toLowerCase() !== domain) throw new Error(`Resend returned records for ${detail.name}, not ${domain}`);
	if (domain !== zone && !domain.endsWith(`.${zone}`)) throw new Error(`${domain} is not inside the ${zone} zone`);
	// Record names in the plan are relative to the Namecheap zone. For a
	// subdomain sender (agents.three.ws in the three.ws zone) Resend may name a
	// record relative to the zone (`send.agents`) or to the sending domain
	// (`send`); both land on the same zone-relative name.
	const sub = domain === zone ? '' : domain.slice(0, -(zone.length + 1));
	const rel = (name) => {
		const n = String(name || '@').toLowerCase().replace(/\.$/, '');
		if (n === domain || n === '@' || n === '') return sub || '@';
		if (n === zone) return '@';
		if (n.endsWith(`.${zone}`)) return n.slice(0, -(zone.length + 1));
		if (!sub || n === sub || n.endsWith(`.${sub}`)) return n;
		return `${n}.${sub}`;
	};
	const tracking = Boolean(detail.open_tracking || detail.click_tracking);
	const dkimAdds = [];
	const mxAdds = [];
	const skipped = [];
	for (const r of detail.records || []) {
		const name = rel(r.name);
		const label = `${r.record} ${r.type} ${name}`;
		if (r.type === 'MX' && name === '@') {
			skipped.push(`${label}: an MX at the apex would take inbound mail away from the team mailboxes (Private Email); receive Resend mail on a subdomain instead`);
		} else if (r.record === 'Tracking' && !tracking) {
			skipped.push(`${label}: open and click tracking are off for this domain, so the tracking hostname is not needed`);
		} else if (r.type === 'MX') {
			mxAdds.push({ name, type: 'MX', address: String(r.value).replace(/\.$/, ''), mxPref: String(r.priority ?? 10), ttl: TTL });
		} else if (r.type === 'TXT' || r.type === 'CNAME') {
			if (name === '@') skipped.push(`${label}: apex ${r.type} records are managed in docs/ops/dns-security.md, not taken from Resend`);
			else dkimAdds.push({ name, type: r.type, address: r.type === 'TXT' ? unquote(r.value) : String(r.value).replace(/\.$/, ''), ttl: TTL });
		} else {
			skipped.push(`${label}: record type not handled`);
		}
	}
	const mx = mxAdds.length ? {
		domain: zone,
		emailType: 'MX',
		add: mxAdds,
		append: [
			...live.mx.map((address) => ({ name: '@', type: 'MX', address, mxPref: String(live.mxPref?.[address] ?? 10), ttl: TTL })),
			...Object.entries(live.txt).flatMap(([name, values]) => values.map((address) => ({ name, type: 'TXT', address, ttl: TTL }))),
			...Object.entries(live.cname || {}).map(([name, address]) => ({ name, type: 'CNAME', address: address.replace(/\.$/, ''), ttl: TTL })),
		],
	} : null;
	// The autodiscover SRV is not written here: Namecheap's host-record form for
	// SRV is not one this tool has seen round-trip, so guessing it could publish
	// a broken record. If the zone already holds it as a host record, the switch
	// keeps it; if Private Email mode serves it, namecheap-dns.mjs refuses the
	// switch until it is added by hand (docs/ops/dns-security.md, Resend).
	if (mx) {
		for (const [name, records] of Object.entries(live.srv || {})) {
			for (const r of records) skipped.push(`SRV ${name} ${r.priority} ${r.weight} ${r.port} ${r.target}: served today for mail-client autodiscover; check \`node scripts/namecheap-dns.mjs get ${domain}\` lists it before applying the mx plan, or add it in the Namecheap dashboard first`);
		}
	}
	return { dkim: dkimAdds.length ? { domain: zone, add: dkimAdds } : null, mx, skipped };
}
