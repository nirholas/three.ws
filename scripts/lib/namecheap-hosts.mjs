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

export function planHosts(current, entry) {
	const remove = entry.remove || [];
	const add = (entry.add || []).map(withDefaults);
	const selected = (h, sel) => h.name === sel.name && h.type === sel.type && (!sel.address || h.address === sel.address);

	const kept = current.filter((h) => !remove.some((sel) => selected(h, sel)) && !add.some((a) => h.name === a.name && h.type === a.type));
	const appended = [];
	for (const a of (entry.append || []).map(withDefaults)) {
		if ([...kept, ...add, ...appended].some((h) => sameRecord(h, a))) continue;
		appended.push(a);
	}
	const added = [...add, ...appended];
	return { next: [...kept, ...added], dropped: current.filter((h) => !kept.includes(h)), added };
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
