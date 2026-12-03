// Pure host-record logic for scripts/namecheap-dns.mjs, split out so the merge
// rules are tested (tests/namecheap-hosts.test.js) without the live API.
//
// namecheap.domains.dns.setHosts REPLACES the whole zone and the domain's mail
// mode, so whatever this module reads back is written again on every apply.
// Three rules follow from that:
//   1. Values are XML-decoded on read. getHosts escapes `"` as &quot; inside
//      attributes; writing that back verbatim turns `0 issue "pki.goog"` into a
//      literal `&quot;` value and breaks CAA (and with it cert renewal).
//   2. EmailType is read and handed back unchanged. Omitting it lets Namecheap
//      reset the mail mode (OX = Private Email), which silently drops mail.
//   3. `add` replaces every record of that name+type; `append` adds beside them.
//      An SPF TXT at @ must be appended, or it deletes the verification TXTs.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(s) {
	return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
		if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
		return ENTITIES[e.toLowerCase()];
	});
}

const attrOf = (tag, name) => {
	const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`, 'i'));
	return m ? decodeXml(m[1]) : '';
};

export function parseHosts(xml) {
	const result = xml.match(/<DomainDNSGetHostsResult\b[^>]*>/i);
	const hosts = [...xml.matchAll(/<host\s[^>]*\/>/gi)].map(([tag]) => ({
		name: attrOf(tag, 'Name'),
		type: attrOf(tag, 'Type'),
		address: attrOf(tag, 'Address'),
		mxPref: attrOf(tag, 'MXPref') || '10',
		ttl: attrOf(tag, 'TTL') || '1800',
	}));
	return { hosts, emailType: result ? attrOf(result[0], 'EmailType') : '' };
}

const withDefaults = (r) => ({ mxPref: '10', ttl: '1800', ...r, ttl: String(r.ttl ?? '1800'), mxPref: String(r.mxPref ?? '10') });
const sameRecord = (a, b) => a.name === b.name && a.type === b.type && a.address === b.address;
const sameExact = (a, b) => sameRecord(a, b) && String(a.ttl) === String(b.ttl) && (a.type !== 'MX' || String(a.mxPref) === String(b.mxPref));

export function planHosts(current, entry) {
	const remove = entry.remove || [];
	const add = (entry.add || []).map(withDefaults);
	const selected = (h, sel) => h.name === sel.name && h.type === sel.type && (!sel.address || h.address === sel.address);

	// A live record identical to one the plan adds (TTL and MX preference
	// included) stays as it is, so re-running a plan reports no change and makes
	// no zone write. Every other record at an `add` name+type is replaced.
	const kept = current.filter((h) => !remove.some((sel) => selected(h, sel))
		&& !add.some((a) => h.name === a.name && h.type === a.type && !sameExact(h, a)));
	const fresh = add.filter((a) => !kept.some((h) => sameExact(h, a)));
	const appended = [];
	for (const a of (entry.append || []).map(withDefaults)) {
		if ([...kept, ...fresh, ...appended].some((h) => sameRecord(h, a))) continue;
		appended.push(a);
	}
	const added = [...fresh, ...appended];
	const next = [...kept, ...added];
	// RFC 1034 3.6.2: a CNAME owns its name outright. Namecheap accepts the
	// combination and then serves one or the other, so refuse it here.
	for (const c of next.filter((h) => h.type === 'CNAME')) {
		const others = next.filter((h) => h !== c && h.name === c.name);
		if (others.length) throw new Error(`CNAME at ${c.name} would sit beside ${[...new Set(others.map((h) => h.type))].join(', ')} at the same name; a CNAME must be the only record at its name`);
	}
	return { next, dropped: current.filter((h) => !kept.includes(h)), added };
}

// Private Email mode (EmailType OX) has Namecheap serve the apex MX, the
// default._domainkey DKIM key and the mail-client autodiscover records itself,
// outside the host list getHosts returns.
// Leaving that mode drops whatever Namecheap was serving for it, so a switch is
// only safe when the plan carries every record the live zone answers with now.
// `live` is what public DNS serves today:
//   { mx: [exchange], txt: { name: [values] }, cname: { name: target }, srv: { name: [{ priority, weight, port, target }] } }.
// Names are relative to the zone. The autodiscover CNAMEs and SRV are what mail
// clients configure themselves from; Private Email mode publishes them too.
const bare = (name) => String(name).trim().replace(/\.$/, '').toLowerCase();

export function emailModeSwitchProblems({ currentType, nextType, next, added = [], live }) {
	const problems = [];
	const addsMx = added.some((h) => h.type === 'MX');
	if (currentType === 'OX' && nextType === 'OX' && addsMx) {
		problems.push('the zone is in Private Email mode (EmailType OX), which manages MX itself; set "emailType" in the plan entry to "MX" (custom MX, carrying the Private Email MX and DKIM records) or remove the MX records from the plan');
	}
	if (currentType === 'OX' && nextType !== 'OX') {
		for (const mx of live.mx) {
			if (!next.some((h) => h.name === '@' && h.type === 'MX' && h.address.replace(/\.$/, '').toLowerCase() === mx)) {
				problems.push(`MX ${mx} at @ is served today by Private Email mode and is not in the plan; leaving the mode without it stops team mail`);
			}
		}
		for (const [name, values] of Object.entries(live.txt)) {
			for (const v of values) {
				if (!next.some((h) => h.name === name && h.type === 'TXT' && h.address === v)) {
					problems.push(`TXT at ${name} is served today by Private Email mode and is not in the plan; leaving the mode without it breaks DKIM for team mail`);
				}
			}
		}
		for (const [name, target] of Object.entries(live.cname || {})) {
			if (!next.some((h) => h.name === name && h.type === 'CNAME' && bare(h.address) === bare(target))) {
				problems.push(`CNAME at ${name} (${target}) is served today by Private Email mode and is not in the plan; leaving the mode without it breaks mail-client autoconfiguration`);
			}
		}
		for (const [name, records] of Object.entries(live.srv || {})) {
			for (const r of records) {
				if (!next.some((h) => h.name === name && h.type === 'SRV' && bare(h.address).split(/\s+/).includes(bare(r.target)))) {
					problems.push(`SRV at ${name} (${r.priority} ${r.weight} ${r.port} ${r.target}) is served today by Private Email mode and is not in the plan; leaving the mode without it breaks Outlook autodiscover`);
				}
			}
		}
	}
	return problems;
}

export function setHostsParams(domain, hosts, emailType) {
	const [sld, ...rest] = domain.split('.');
	const params = { SLD: sld, TLD: rest.join('.') };
	hosts.forEach((h, i) => {
		const n = i + 1;
		params[`HostName${n}`] = h.name;
		params[`RecordType${n}`] = h.type;
		params[`Address${n}`] = h.address;
		params[`TTL${n}`] = String(h.ttl);
		if (h.type === 'MX') params[`MXPref${n}`] = String(h.mxPref);
	});
	// Hand back the mode the domain already has. Only a zone with MX records and
	// no recorded mode gets MX, which is what Namecheap needs to serve them.
	const mode = emailType || (hosts.some((h) => h.type === 'MX') ? 'MX' : '');
	if (mode) params.EmailType = mode;
	return params;
}
