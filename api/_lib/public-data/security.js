// Security and network lookups: known vulnerabilities in a package (Google's
// OSV.dev), a CVE record (NIST NVD, with the MITRE CVE record as a second
// source), and DNS records (Google Public DNS, with Cloudflare as a second
// source). All keyless.

import { getJson, PublicDataInputError, text, int, clip } from './http.js';

// OSV ecosystem names are case-sensitive. Callers say "pypi" and "rubygems";
// the API wants "PyPI" and "RubyGems".
const OSV_ECOSYSTEMS = {
	npm: 'npm',
	pypi: 'PyPI',
	go: 'Go',
	'crates.io': 'crates.io',
	cargo: 'crates.io',
	maven: 'Maven',
	nuget: 'NuGet',
	rubygems: 'RubyGems',
	packagist: 'Packagist',
	composer: 'Packagist',
	hex: 'Hex',
	pub: 'Pub',
};

const SEVERITY_ORDER = { CRITICAL: 4, HIGH: 3, MODERATE: 2, MEDIUM: 2, LOW: 1 };

/** The versions that fix an OSV advisory for one package, deduplicated. */
function fixedVersions(vuln, packageName) {
	const fixed = new Set();
	for (const affected of vuln.affected || []) {
		if (affected.package?.name && affected.package.name.toLowerCase() !== packageName.toLowerCase()) continue;
		for (const range of affected.ranges || []) {
			for (const event of range.events || []) {
				if (event.fixed) fixed.add(event.fixed);
			}
		}
	}
	return [...fixed].slice(0, 6);
}

export const packageVulnerabilities = {
	name: 'package_vulnerabilities',
	title: 'Package vulnerability check',
	vendor: 'Google OSV.dev',
	hosts: ['api.osv.dev'],
	summary: 'Known security advisories for an open-source package, optionally for one exact version, with the versions that fix them.',
	description:
		'Check an open-source package for known security advisories in the OSV.dev database (npm, PyPI, Go, crates.io, Maven, NuGet, RubyGems, Packagist, Hex, Pub). Give a version to learn whether that exact version is affected; omit it to list every advisory on record for the package. Returns each advisory with its id, CVE aliases, severity and the versions that fix it. Use this when someone asks whether a dependency is safe to use or which version to upgrade to.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['name', 'ecosystem'],
		properties: {
			name: { type: 'string', description: 'Package name as published, for example "lodash", "django" or "github.com/gin-gonic/gin".' },
			ecosystem: {
				type: 'string',
				enum: ['npm', 'pypi', 'go', 'crates.io', 'maven', 'nuget', 'rubygems', 'packagist', 'hex', 'pub'],
				description: 'The package registry.',
			},
			version: { type: 'string', description: 'Exact version to check, for example "4.17.20". Omit to list every known advisory.' },
			limit: { type: 'integer', description: 'How many advisories to return, 1 to 20. Defaults to 10.' },
		},
	},
	async run(args) {
		const name = text(args?.name, 214);
		if (!name) throw new PublicDataInputError('name is required');
		const ecosystem = OSV_ECOSYSTEMS[text(args?.ecosystem, 20).toLowerCase()];
		if (!ecosystem) throw new PublicDataInputError(`ecosystem must be one of: ${Object.keys(OSV_ECOSYSTEMS).join(', ')}`);
		const version = text(args?.version, 80);
		const limit = int(args?.limit, 10, 1, 20);
		const { status, data } = await getJson('https://api.osv.dev/v1/query', {
			name: 'osv:query',
			body: { package: { name, ecosystem }, ...(version ? { version } : {}) },
		});
		if (status !== 200) throw new PublicDataInputError(`OSV rejected that query: ${clip(data?.message || 'invalid package or version', 160)}`);
		const vulns = (data?.vulns || [])
			.map((v) => {
				const severity = String(v.database_specific?.severity || '').toUpperCase() || null;
				return {
					id: v.id,
					aliases: (v.aliases || []).filter((a) => a.startsWith('CVE-')).slice(0, 4),
					summary: clip(v.summary || v.details || '', 220),
					severity,
					cvssVector: v.severity?.[0]?.score || null,
					fixedIn: fixedVersions(v, name),
					published: v.published || null,
					url: `https://osv.dev/vulnerability/${v.id}`,
				};
			})
			.sort(
				(a, b) =>
					(SEVERITY_ORDER[b.severity] || 0) - (SEVERITY_ORDER[a.severity] || 0) || String(b.published).localeCompare(String(a.published)),
			);
		return {
			package: name,
			ecosystem,
			version: version || null,
			affected: vulns.length > 0,
			total: vulns.length,
			truncated: vulns.length > limit || Boolean(data?.next_page_token),
			advisories: vulns.slice(0, limit),
			note: version
				? vulns.length
					? `${name} ${version} is affected by ${vulns.length} known ${vulns.length === 1 ? 'advisory' : 'advisories'}.`
					: `No known advisories affect ${name} ${version}. An unknown package name also returns none, so check the spelling.`
				: vulns.length
					? `Advisories across every version of ${name}. Pass a version to see which ones apply to it.`
					: `No advisories on record for ${name}. An unknown package name also returns none, so check the spelling.`,
			source: 'OSV.dev',
		};
	},
};

const CVE_RE = /^CVE-(\d{4})-(\d{4,7})$/;

function english(list) {
	const rows = Array.isArray(list) ? list : [];
	return (rows.find((d) => d.lang === 'en' || d.lang === 'en-US') || rows[0])?.value || '';
}

/** The best CVSS reading NVD has: v3.1, then v4.0, then v3.0, then v2. */
function nvdCvss(metrics = {}) {
	for (const key of ['cvssMetricV31', 'cvssMetricV40', 'cvssMetricV30', 'cvssMetricV2']) {
		const rows = metrics[key];
		if (!Array.isArray(rows) || !rows.length) continue;
		const m = rows.find((r) => r.type === 'Primary') || rows[0];
		const c = m.cvssData || {};
		return { version: c.version || null, score: c.baseScore ?? null, severity: c.baseSeverity || m.baseSeverity || null, vector: c.vectorString || null };
	}
	return null;
}

function fromNvd(cve) {
	return {
		found: true,
		id: cve.id,
		status: cve.vulnStatus || null,
		published: cve.published || null,
		lastModified: cve.lastModified || null,
		description: clip(english(cve.descriptions), 900),
		cvss: nvdCvss(cve.metrics),
		weaknesses: [...new Set((cve.weaknesses || []).flatMap((w) => (w.description || []).map((d) => d.value)))].filter((w) => /^CWE-\d+$/.test(w)),
		knownExploited: cve.cisaExploitAdd
			? { addedToCisaKev: cve.cisaExploitAdd, remediationDue: cve.cisaActionDue || null, requiredAction: clip(cve.cisaRequiredAction || '', 300) }
			: null,
		references: (cve.references || []).slice(0, 6).map((r) => r.url),
		url: `https://nvd.nist.gov/vuln/detail/${cve.id}`,
		source: 'NIST National Vulnerability Database',
	};
}

/** The MITRE record carries CVSS under the CNA or an ADP container (CISA, usually). */
function mitreCvss(containers = {}) {
	const groups = [containers.cna, ...(containers.adp || [])].filter(Boolean);
	for (const group of groups) {
		for (const metric of group.metrics || []) {
			const c = metric.cvssV3_1 || metric.cvssV4_0 || metric.cvssV3_0 || metric.cvssV2_0;
			if (c) return { version: c.version || null, score: c.baseScore ?? null, severity: c.baseSeverity || null, vector: c.vectorString || null };
		}
	}
	return null;
}

function fromMitre(record) {
	const meta = record.cveMetadata || {};
	const cna = record.containers?.cna || {};
	return {
		found: true,
		id: meta.cveId,
		status: meta.state || null,
		published: meta.datePublished || null,
		lastModified: meta.dateUpdated || null,
		title: cna.title || null,
		description: clip(english(cna.descriptions), 900),
		cvss: mitreCvss(record.containers),
		weaknesses: [],
		knownExploited: null,
		references: (cna.references || []).slice(0, 6).map((r) => r.url),
		url: `https://www.cve.org/CVERecord?id=${meta.cveId}`,
		source: 'MITRE CVE Program',
	};
}

export const cveLookup = {
	name: 'cve_lookup',
	title: 'CVE lookup',
	vendor: 'NIST NVD',
	hosts: ['services.nvd.nist.gov', 'cveawg.mitre.org'],
	summary: 'The official record for a CVE id: description, CVSS score and severity, weakness class, and whether CISA lists it as exploited in the wild.',
	description:
		'Look up a CVE by id in the NIST National Vulnerability Database, falling back to the MITRE CVE record. Returns the description, CVSS score, severity and vector, CWE weakness ids, references, and whether CISA lists it in the Known Exploited Vulnerabilities catalog with its remediation deadline. Use this when someone names a CVE and asks how serious it is, what it affects, or whether it is being exploited.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['id'],
		properties: {
			id: { type: 'string', description: 'CVE identifier, for example "CVE-2021-44228".' },
		},
	},
	async run(args) {
		const id = text(args?.id, 30).toUpperCase();
		if (!CVE_RE.test(id)) throw new PublicDataInputError('id must look like "CVE-2021-44228"');
		let nvdError = null;
		try {
			// NVD allows five anonymous requests per 30 seconds and answers slowly
			// when busy, so it gets a longer timeout and a single retry.
			const { status, data } = await getJson(`https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=${id}`, {
				name: 'nvd:cves',
				timeoutMs: 12_000,
			});
			const cve = status === 200 ? data?.vulnerabilities?.[0]?.cve : null;
			if (cve) return fromNvd(cve);
		} catch (err) {
			nvdError = err;
		}
		// NVD has no record, or is down. MITRE publishes a CVE first, so a new id
		// can exist there days before NVD has analysed it.
		const mitre = await getJson(`https://cveawg.mitre.org/api/cve/${id}`, { name: 'mitre:cve' }).catch((err) => {
			throw nvdError || err;
		});
		if (mitre.status === 200 && mitre.data?.cveMetadata?.cveId) return fromMitre(mitre.data);
		if (nvdError) throw nvdError;
		return { found: false, id };
	},
};

const DNS_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'CAA', 'SRV', 'PTR'];
const DNS_TYPE_NUMBERS = { 1: 'A', 2: 'NS', 5: 'CNAME', 6: 'SOA', 12: 'PTR', 15: 'MX', 16: 'TXT', 28: 'AAAA', 33: 'SRV', 257: 'CAA' };
const DNS_STATUS = { 0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED' };
const HOSTNAME_RE = /^(?=.{1,253}$)(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63}$/;

function parseHostname(value) {
	const host = text(value, 300)
		.toLowerCase()
		.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
		.replace(/[/?#].*$/, '')
		.replace(/:\d+$/, '')
		.replace(/\.$/, '');
	if (!HOSTNAME_RE.test(host)) throw new PublicDataInputError('name must be a hostname such as "example.com"');
	return host;
}

async function dohQuery(host, type) {
	const query = `name=${encodeURIComponent(host)}&type=${type}`;
	try {
		const res = await getJson(`https://dns.google/resolve?${query}`, { name: 'dns:google' });
		if (res.status === 200 && typeof res.data?.Status === 'number') return { ...res.data, resolver: 'Google Public DNS' };
	} catch {
		// Fall through to the second resolver.
	}
	const res = await getJson(`https://cloudflare-dns.com/dns-query?${query}`, {
		name: 'dns:cloudflare',
		headers: { accept: 'application/dns-json' },
	});
	if (res.status !== 200 || typeof res.data?.Status !== 'number') throw new Error('dns: neither resolver answered');
	return { ...res.data, resolver: 'Cloudflare DNS' };
}

export const dnsLookup = {
	name: 'dns_lookup',
	title: 'DNS record lookup',
	vendor: 'Google Public DNS',
	hosts: ['dns.google', 'cloudflare-dns.com'],
	summary: 'Live DNS records for any hostname (A, AAAA, CNAME, MX, TXT, NS and more), with DNSSEC validation status.',
	description:
		'Resolve DNS records for a hostname through Google Public DNS, falling back to Cloudflare. Returns each record with its TTL, whether the name exists, and whether the answer was DNSSEC-validated. Use this when someone asks where a domain points, which mail servers it uses, what its TXT records (SPF, DKIM, verification) say, or whether a DNS change has gone live.',
	parameters: {
		type: 'object',
		additionalProperties: false,
		required: ['name'],
		properties: {
			name: { type: 'string', description: 'Hostname, for example "example.com". A URL is reduced to its host.' },
			type: { type: 'string', enum: DNS_TYPES, description: 'Record type. Defaults to A.' },
		},
	},
	async run(args) {
		const host = parseHostname(args?.name);
		const type = text(args?.type, 10).toUpperCase() || 'A';
		if (!DNS_TYPES.includes(type)) throw new PublicDataInputError(`type must be one of: ${DNS_TYPES.join(', ')}`);
		const answer = await dohQuery(host, type);
		const records = (answer.Answer || []).map((r) => ({
			name: String(r.name || '').replace(/\.$/, ''),
			type: DNS_TYPE_NUMBERS[r.type] || String(r.type),
			ttl: r.TTL,
			value: String(r.data ?? '').replace(/^"(.*)"$/s, '$1'),
		}));
		return {
			name: host,
			type,
			status: DNS_STATUS[answer.Status] || `RCODE ${answer.Status}`,
			exists: answer.Status !== 3,
			dnssecValidated: Boolean(answer.AD),
			records,
			resolver: answer.resolver,
		};
	},
};

export const securityTools = [packageVulnerabilities, cveLookup, dnsLookup];
