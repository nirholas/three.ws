// The keyless public-data tool family (api/_lib/public-data), on both surfaces:
// agent chat (AGENT_TOOLS shape) and the hosted MCP server (toolDefs shape).
//
// The MCP defs are built from the shared registry at module load, so the static
// golden and safety audits (scripts/audit-mcp-golden.mjs, audit-mcp-safety.mjs)
// cannot see them. This file is their tripwire instead: it pins the published
// tool names and proves every def is read-only, public, policy-tabled and
// self-describing.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchUpstream = vi.fn();
vi.mock('../api/_lib/upstream-fetch.js', () => ({ fetchUpstream: (...a) => fetchUpstream(...a) }));

const publicDataLimit = vi.fn(async () => ({ success: true, reset: Date.now() + 60_000 }));
vi.mock('../api/_lib/rate-limit.js', () => ({
	limits: { publicData: (...a) => publicDataLimit(...a) },
	clientIp: () => '203.0.113.7',
}));

const { PUBLIC_DATA_TOOLS, PUBLIC_DATA_TOOL_NAMES, publicDataAgentTools, runPublicDataTool } = await import('../api/_lib/public-data/index.js');
const { clearPublicDataCache, USER_AGENT } = await import('../api/_lib/public-data/http.js');
const { toolDefs } = await import('../api/_mcp/tools/public-data.js');
const { POLICY } = await import('../packages/mcp-policy/src/table.js');
const { WHEN_TO_USE_RE } = await import('../api/_lib/mcp-census.js');

const agentTools = publicDataAgentTools();
const mcp = Object.fromEntries(toolDefs.map((d) => [d.name, d]));

function res(status, body) {
	return { ok: status >= 200 && status < 300, status, json: async () => body };
}

/** Route each mocked upstream call by a substring of its URL. */
function route(table) {
	fetchUpstream.mockImplementation(async (url, init, opts) => {
		for (const [needle, reply] of Object.entries(table)) {
			if (url.includes(needle)) return typeof reply === 'function' ? reply(url, init, opts) : reply;
		}
		throw new Error(`unexpected upstream call: ${url}`);
	});
}

function down(status = 503) {
	return () => {
		throw Object.assign(new Error(`upstream ${status}`), { name: 'UpstreamError', status });
	};
}

beforeEach(() => {
	fetchUpstream.mockReset();
	publicDataLimit.mockClear();
	clearPublicDataCache();
	delete process.env.GITHUB_TOKEN;
	delete process.env.GH_TOKEN;
});

describe('published contract', () => {
	it('pins the tool names external clients integrate against', () => {
		expect(PUBLIC_DATA_TOOL_NAMES).toEqual([
			'github_repo',
			'github_search',
			'npm_package',
			'pypi_package',
			'huggingface_models',
			'docker_image',
			'stack_overflow_search',
			'hacker_news',
			'package_vulnerabilities',
			'cve_lookup',
			'dns_lookup',
			'wikipedia',
			'pubmed_search',
			'drug_label',
			'nasa_images',
			'world_bank_indicator',
			'us_national_debt',
			'fx_rates',
			'app_store_search',
		]);
	});

	it.each(PUBLIC_DATA_TOOLS.map((t) => [t.name, t]))('%s describes itself completely', (_name, tool) => {
		expect(tool.name).toMatch(/^[a-z][a-z0-9_]{2,40}$/);
		for (const field of ['title', 'vendor', 'summary', 'description']) expect(tool[field], field).toEqual(expect.any(String));
		expect(tool.hosts.length).toBeGreaterThan(0);
		expect(tool.description).toMatch(WHEN_TO_USE_RE);
		expect(tool.parameters.type).toBe('object');
		expect(tool.parameters.additionalProperties).toBe(false);
		const props = tool.parameters.properties;
		for (const required of tool.parameters.required || []) expect(props).toHaveProperty(required);
		for (const [key, schema] of Object.entries(props)) expect(schema.description, `${tool.name}.${key}`).toEqual(expect.any(String));
	});

	it('serves every tool on the hosted MCP server as a free read-only tool', () => {
		expect(toolDefs.map((d) => d.name)).toEqual(PUBLIC_DATA_TOOL_NAMES);
		for (const def of toolDefs) {
			expect(def.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true });
			expect(def.description.startsWith('FREE, no account or payment. ')).toBe(true);
			expect(def.description).toMatch(WHEN_TO_USE_RE);
			expect(def.scope).toBeUndefined();
			expect(def.inputSchema).toBe(PUBLIC_DATA_TOOLS.find((t) => t.name === def.name).parameters);
		}
	});

	it('gives every tool a read-tier row in the policy table', () => {
		for (const name of PUBLIC_DATA_TOOL_NAMES) {
			expect(POLICY['three.ws'][name], name).toMatchObject({ group: 'utility', tier: 'read' });
		}
	});

	it('exposes every tool to agent chat in the AGENT_TOOLS shape', () => {
		expect(Object.keys(agentTools)).toEqual(PUBLIC_DATA_TOOL_NAMES);
		for (const tool of Object.values(agentTools)) {
			expect(tool.description).toEqual(expect.any(String));
			expect(tool.parameters.type).toBe('object');
			expect(tool.handler).toBeTypeOf('function');
		}
	});
});

describe('outcomes', () => {
	it('returns a correctable error for bad arguments and never calls the upstream', async () => {
		expect(await agentTools.github_repo.handler({ repo: 'not a repo!!' })).toEqual({ error: expect.stringContaining('owner/name') });
		expect(await agentTools.cve_lookup.handler({ id: 'log4shell' })).toEqual({ error: expect.stringContaining('CVE-2021-44228') });
		expect(await agentTools.dns_lookup.handler({ name: 'no spaces allowed.com' })).toEqual({ error: expect.stringContaining('hostname') });
		expect(await agentTools.fx_rates.handler({ amount: -5 })).toEqual({ error: expect.stringContaining('positive') });
		expect(await agentTools.world_bank_indicator.handler({ indicator: 'gdp', countries: [] })).toEqual({ error: expect.stringContaining('countries') });
		expect(fetchUpstream).not.toHaveBeenCalled();
	});

	it('reports an outage as unavailable, naming the source, instead of throwing', async () => {
		route({ 'registry.npmjs.org': down(503), 'api.npmjs.org': down(503) });
		const out = await agentTools.npm_package.handler({ name: 'express' });
		expect(out).toEqual({ unavailable: expect.stringMatching(/^npm did not answer just now \(HTTP 503\)/) });
	});

	it('treats "no such thing" as an answer, not an error', async () => {
		route({ 'registry.npmjs.org': res(404, { error: 'Not found' }), 'api.npmjs.org': res(404, {}) });
		expect(await agentTools.npm_package.handler({ name: 'no-such-package-xyz' })).toEqual({ found: false, name: 'no-such-package-xyz' });
	});

	it('serves a repeated lookup from cache', async () => {
		route({ 'pypi.org': res(200, { info: { name: 'requests', version: '2.34.2' }, urls: [] }) });
		await agentTools.pypi_package.handler({ name: 'requests' });
		await agentTools.pypi_package.handler({ name: 'requests' });
		expect(fetchUpstream).toHaveBeenCalledTimes(1);
	});

	it('keeps serving the last good answer when the source fails after the cache expires', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			route({ 'pypi.org': res(200, { info: { name: 'requests', version: '2.34.2' }, urls: [] }) });
			await agentTools.pypi_package.handler({ name: 'requests' });
			vi.setSystemTime(Date.now() + 6 * 60_000);
			route({ 'pypi.org': down(503) });
			expect(await agentTools.pypi_package.handler({ name: 'requests' })).toMatchObject({ found: true, version: '2.34.2' });
			expect(fetchUpstream).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('sends an honest User-Agent and passes miss statuses through okWhen', async () => {
		route({ 'pypi.org': res(200, { info: { name: 'requests', version: '2.34.2' }, urls: [] }) });
		await agentTools.pypi_package.handler({ name: 'requests' });
		const [, init, opts] = fetchUpstream.mock.calls[0];
		expect(init.headers['user-agent']).toBe(USER_AGENT);
		expect(USER_AGENT).toContain('three.ws');
		expect(opts.name).toBe('pypi:json');
		expect(opts.okWhen({ ok: false, status: 404 })).toBe(true);
		expect(opts.okWhen({ ok: false, status: 429 })).toBe(false);
		expect(opts.okWhen({ ok: false, status: 503 })).toBe(false);
	});
});

describe('developer tools', () => {
	const repoBody = {
		full_name: 'nodejs/node',
		description: 'Node.js JavaScript runtime',
		stargazers_count: 100,
		forks_count: 20,
		open_issues_count: 3,
		language: 'JavaScript',
		license: { spdx_id: 'MIT' },
		topics: ['runtime'],
		default_branch: 'main',
		pushed_at: '2026-12-10T00:00:00Z',
		html_url: 'https://github.com/nodejs/node',
	};

	it('github_repo accepts a URL, maps the repository and its latest release', async () => {
		route({
			'/releases/latest': res(200, { tag_name: 'v1.2.3', name: 'One', published_at: '2026-12-01T00:00:00Z', html_url: 'https://github.com/nodejs/node/releases/tag/v1.2.3' }),
			'/repos/nodejs/node': res(200, repoBody),
		});
		const out = await agentTools.github_repo.handler({ repo: 'https://github.com/nodejs/node.git' });
		expect(out).toMatchObject({ found: true, repo: 'nodejs/node', stars: 100, license: 'MIT', latestRelease: { tag: 'v1.2.3' } });
	});

	it('github_repo still answers when the release call is rate limited', async () => {
		route({ '/releases/latest': down(403), '/repos/nodejs/node': res(200, repoBody) });
		const out = await agentTools.github_repo.handler({ repo: 'nodejs/node' });
		expect(out).toMatchObject({ found: true, latestRelease: null });
	});

	it('github tools send the optional token only when one is configured', async () => {
		route({ '/search/repositories': res(200, { total_count: 0, items: [] }) });
		await agentTools.github_search.handler({ query: 'first' });
		expect(fetchUpstream.mock.calls[0][1].headers.authorization).toBeUndefined();
		process.env.GITHUB_TOKEN = 'test-token';
		await agentTools.github_search.handler({ query: 'second' });
		expect(fetchUpstream.mock.calls[1][1].headers.authorization).toBe('Bearer test-token');
	});

	it('npm_package encodes a scoped name and reports weekly downloads', async () => {
		route({
			'registry.npmjs.org/@solana%2Fweb3.js/latest': res(200, { name: '@solana/web3.js', version: '3.2.1', license: 'MIT', dependencies: { a: '1', b: '2' }, repository: { url: 'git+https://github.com/x/y.git' } }),
			'api.npmjs.org/downloads/point/last-week/@solana/web3.js': res(200, { downloads: 42 }),
		});
		const out = await agentTools.npm_package.handler({ name: '@solana/web3.js' });
		expect(out).toMatchObject({ found: true, version: '3.2.1', dependencies: 2, weeklyDownloads: 42, repository: 'https://github.com/x/y' });
	});

	it('docker_image treats a bare name as an official image and drops the tag', async () => {
		route({
			'/repositories/library/nginx/tags': res(200, { count: 2, results: [{ name: 'latest', last_updated: '2026-12-10T00:00:00Z', full_size: 10, images: [{ architecture: 'amd64' }, { architecture: 'unknown' }] }] }),
			'/repositories/library/nginx/': res(200, { name: 'nginx', description: 'Official build of Nginx.', pull_count: 9, star_count: 1, last_updated: '2026-12-10T00:00:00Z' }),
		});
		const out = await agentTools.docker_image.handler({ image: 'nginx:1.27' });
		expect(out).toMatchObject({ found: true, image: 'nginx', official: true, totalTags: 2, url: 'https://hub.docker.com/_/nginx' });
		expect(out.recentTags[0].architectures).toEqual(['amd64']);
	});

	it('stack_overflow_search decodes HTML entities in titles', async () => {
		route({ 'api.stackexchange.com': res(200, { items: [{ title: 'Why is &quot;x&quot; &lt; 1 &#39;true&#39;?', link: 'https://stackoverflow.com/q/1', score: 5, answer_count: 2, accepted_answer_id: 9, tags: ['js'], creation_date: 1_700_000_000 }] }) });
		const out = await agentTools.stack_overflow_search.handler({ query: 'x' });
		expect(out.results[0]).toMatchObject({ title: `Why is "x" < 1 'true'?`, hasAcceptedAnswer: true, askedAt: '2023-11-14T22:13:20.000Z' });
	});

	it('hacker_news reads the front page when no query is given', async () => {
		route({ 'tags=front_page': res(200, { hits: [{ title: 'A', url: 'https://a.example', points: 10, num_comments: 4, author: 'pg', created_at: '2026-12-10T00:00:00Z', objectID: '123' }] }) });
		const out = await agentTools.hacker_news.handler({});
		expect(out).toMatchObject({ mode: 'front_page', results: [{ title: 'A', discussion: 'https://news.ycombinator.com/item?id=123' }] });
	});
});

describe('security tools', () => {
	it('package_vulnerabilities maps the ecosystem, ranks by severity and lists the fix', async () => {
		route({
			'api.osv.dev': res(200, {
				vulns: [
					{ id: 'GHSA-low', summary: 'minor', database_specific: { severity: 'LOW' }, published: '2026-01-01T00:00:00Z', affected: [] },
					{
						id: 'GHSA-crit',
						summary: 'remote code execution',
						aliases: ['CVE-2026-0001', 'PYSEC-1'],
						database_specific: { severity: 'CRITICAL' },
						published: '2025-01-01T00:00:00Z',
						affected: [{ package: { name: 'Django' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '5.2.8' }] }] }],
					},
				],
			}),
		});
		const out = await agentTools.package_vulnerabilities.handler({ name: 'django', ecosystem: 'pypi', version: '5.2.0' });
		expect(JSON.parse(fetchUpstream.mock.calls[0][1].body)).toEqual({ package: { name: 'django', ecosystem: 'PyPI' }, version: '5.2.0' });
		expect(out).toMatchObject({ affected: true, total: 2 });
		expect(out.advisories.map((a) => a.id)).toEqual(['GHSA-crit', 'GHSA-low']);
		expect(out.advisories[0]).toMatchObject({ aliases: ['CVE-2026-0001'], fixedIn: ['5.2.8'], severity: 'CRITICAL' });
	});

	it('package_vulnerabilities says so when a version is clean', async () => {
		route({ 'api.osv.dev': res(200, {}) });
		const out = await agentTools.package_vulnerabilities.handler({ name: 'left-pad', ecosystem: 'npm', version: '1.3.0' });
		expect(out).toMatchObject({ affected: false, total: 0, advisories: [] });
		expect(out.note).toContain('No known advisories affect left-pad 1.3.0');
	});

	const nvdBody = {
		vulnerabilities: [
			{
				cve: {
					id: 'CVE-2021-44228',
					vulnStatus: 'Analyzed',
					published: '2021-12-10T10:15:09.143',
					descriptions: [{ lang: 'es', value: 'hola' }, { lang: 'en', value: 'Apache Log4j2 JNDI features do not protect against attacker controlled endpoints.' }],
					metrics: { cvssMetricV31: [{ type: 'Primary', cvssData: { version: '3.1', baseScore: 10, baseSeverity: 'CRITICAL', vectorString: 'CVSS:3.1/AV:N' } }] },
					weaknesses: [{ description: [{ value: 'CWE-502' }, { value: 'NVD-CWE-noinfo' }] }],
					cisaExploitAdd: '2021-12-10',
					cisaActionDue: '2021-12-24',
					cisaRequiredAction: 'Apply updates.',
					references: [{ url: 'https://logging.apache.org/log4j/2.x/security.html' }],
				},
			},
		],
	};

	it('cve_lookup reads the NVD record, with the CISA known-exploited flag', async () => {
		route({ 'services.nvd.nist.gov': res(200, nvdBody) });
		const out = await agentTools.cve_lookup.handler({ id: 'cve-2021-44228' });
		expect(out).toMatchObject({
			found: true,
			id: 'CVE-2021-44228',
			cvss: { score: 10, severity: 'CRITICAL' },
			weaknesses: ['CWE-502'],
			knownExploited: { addedToCisaKev: '2021-12-10', remediationDue: '2021-12-24' },
			source: 'NIST National Vulnerability Database',
		});
		expect(out.description).toContain('Apache Log4j2');
	});

	it('cve_lookup falls back to the MITRE record when the NVD is down', async () => {
		route({
			'services.nvd.nist.gov': down(503),
			'cveawg.mitre.org': res(200, {
				cveMetadata: { cveId: 'CVE-2026-0001', state: 'PUBLISHED', datePublished: '2026-12-01T00:00:00Z' },
				containers: { cna: { title: 'Example flaw', descriptions: [{ lang: 'en', value: 'A flaw.' }] }, adp: [{ metrics: [{ cvssV3_1: { version: '3.1', baseScore: 7.5, baseSeverity: 'HIGH', vectorString: 'CVSS:3.1/AV:N' } }] }] },
			}),
		});
		const out = await agentTools.cve_lookup.handler({ id: 'CVE-2026-0001' });
		expect(out).toMatchObject({ found: true, id: 'CVE-2026-0001', title: 'Example flaw', cvss: { score: 7.5 }, source: 'MITRE CVE Program' });
	});

	it('cve_lookup answers found:false only when both sources say there is no record', async () => {
		route({ 'services.nvd.nist.gov': res(200, { vulnerabilities: [] }), 'cveawg.mitre.org': res(404, { error: 'CVE_RECORD_DNE' }) });
		expect(await agentTools.cve_lookup.handler({ id: 'CVE-1999-9999999' })).toEqual({ found: false, id: 'CVE-1999-9999999' });
	});

	it('cve_lookup reports an outage, not "no such CVE", when the NVD is down and MITRE has nothing', async () => {
		route({ 'services.nvd.nist.gov': down(503), 'cveawg.mitre.org': res(404, {}) });
		expect(await agentTools.cve_lookup.handler({ id: 'CVE-2021-44228' })).toEqual({ unavailable: expect.stringContaining('NIST NVD') });
	});

	it('dns_lookup reduces a URL to its host and falls back to the second resolver', async () => {
		route({
			'dns.google': down(502),
			'cloudflare-dns.com': res(200, { Status: 0, AD: true, Answer: [{ name: 'example.com.', type: 16, TTL: 300, data: '"v=spf1 -all"' }] }),
		});
		const out = await agentTools.dns_lookup.handler({ name: 'https://Example.com:443/path?q=1', type: 'TXT' });
		expect(fetchUpstream.mock.calls[1][0]).toBe('https://cloudflare-dns.com/dns-query?name=example.com&type=TXT');
		expect(fetchUpstream.mock.calls[1][1].headers.accept).toBe('application/dns-json');
		expect(out).toEqual({
			name: 'example.com',
			type: 'TXT',
			status: 'NOERROR',
			exists: true,
			dnssecValidated: true,
			records: [{ name: 'example.com', type: 'TXT', ttl: 300, value: 'v=spf1 -all' }],
			resolver: 'Cloudflare DNS',
		});
	});

	it('dns_lookup reports a name that does not exist', async () => {
		route({ 'dns.google': res(200, { Status: 3, AD: false }) });
		expect(await agentTools.dns_lookup.handler({ name: 'nope.example' })).toMatchObject({ status: 'NXDOMAIN', exists: false, records: [] });
	});
});

describe('knowledge tools', () => {
	it('wikipedia summarises the best match in the requested language', async () => {
		route({
			'/w/rest.php/v1/search/page': res(200, { pages: [{ key: 'Berlin', title: 'Berlin', description: 'Hauptstadt' }, { key: 'Berlin,_Berlin', title: 'Berlin, Berlin' }] }),
			'/api/rest_v1/page/summary/Berlin': res(200, { title: 'Berlin', extract: 'Berlin ist die Hauptstadt.', timestamp: '2026-12-01T00:00:00Z', content_urls: { desktop: { page: 'https://de.wikipedia.org/wiki/Berlin' } } }),
		});
		const out = await agentTools.wikipedia.handler({ query: 'Berlin', language: 'DE' });
		expect(fetchUpstream.mock.calls[0][0]).toMatch(/^https:\/\/de\.wikipedia\.org\//);
		expect(out).toMatchObject({ found: true, title: 'Berlin', summary: 'Berlin ist die Hauptstadt.', url: 'https://de.wikipedia.org/wiki/Berlin' });
		expect(out.otherMatches).toEqual([{ title: 'Berlin, Berlin', description: null, url: 'https://de.wikipedia.org/wiki/Berlin%2C_Berlin' }]);
	});

	it('wikipedia rejects a language that is not a language code', async () => {
		expect(await agentTools.wikipedia.handler({ query: 'x', language: 'evil.example/' })).toEqual({ error: expect.stringContaining('language') });
		expect(fetchUpstream).not.toHaveBeenCalled();
	});

	it('pubmed_search joins the search to its summaries and shortens long author lists', async () => {
		route({
			'esearch.fcgi': res(200, { esearchresult: { count: '4415', idlist: ['111'] } }),
			'esummary.fcgi': res(200, {
				result: {
					uids: ['111'],
					111: { uid: '111', title: 'A trial.', fulljournalname: 'The Journal', pubdate: '2020 Dec 31', authors: ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => ({ name })), pubtype: ['Clinical Trial'], articleids: [{ idtype: 'doi', value: '10.1/x' }] },
				},
			}),
		});
		const out = await agentTools.pubmed_search.handler({ query: 'vaccine' });
		expect(fetchUpstream.mock.calls[0][0]).toContain('tool=three.ws&email=');
		expect(out).toMatchObject({ total: 4415, results: [{ pmid: '111', doi: '10.1/x', authors: ['A', 'B', 'C', 'and 3 more'], url: 'https://pubmed.ncbi.nlm.nih.gov/111/' }] });
	});

	it('drug_label keeps the name a single quoted phrase and carries the reference notice', async () => {
		route({ 'api.fda.gov': res(200, { meta: { results: { total: 3 } }, results: [{ openfda: { brand_name: ['Advil'], generic_name: ['IBUPROFEN'], manufacturer_name: ['Haleon'] }, purpose: ['Pain reliever'], warnings: ['Allergy alert'], effective_time: '20260115' }] }) });
		const out = await agentTools.drug_label.handler({ name: 'advil" OR openfda.brand_name:*' });
		const url = decodeURIComponent(fetchUpstream.mock.calls[0][0]);
		expect(url).toContain('search=openfda.brand_name:"advil OR openfda.brand name"+openfda.generic_name:"advil OR openfda.brand name"');
		expect(out).toMatchObject({ found: true, brandNames: ['Advil'], manufacturer: 'Haleon', labelUpdated: '2026-01-15', matchingLabels: 3 });
		expect(out.notice).toContain('not medical advice');
	});

	it('nasa_images returns direct image links and rejects an inverted year range', async () => {
		route({ 'images-api.nasa.gov': res(200, { collection: { metadata: { total_hits: 1 }, items: [{ data: [{ nasa_id: 'as11-40-5903', title: 'Buzz Aldrin', date_created: '1969-07-20T00:00:00Z', center: 'JSC', description: 'On the <b>Moon</b>.' }], links: [{ href: 'https://images-assets.nasa.gov/x~thumb.jpg', render: 'image' }] }] } }) });
		const out = await agentTools.nasa_images.handler({ query: 'Apollo 11', year_end: 1969 });
		expect(fetchUpstream.mock.calls[0][0]).toContain('&year_end=1969');
		expect(out.results[0]).toMatchObject({ title: 'Buzz Aldrin', description: 'On the Moon.', image: 'https://images-assets.nasa.gov/x~thumb.jpg', url: 'https://images.nasa.gov/details/as11-40-5903' });
		expect(await agentTools.nasa_images.handler({ query: 'x', year_start: 2000, year_end: 1990 })).toEqual({ error: expect.stringContaining('year_start') });
	});
});

describe('economy tools', () => {
	it('world_bank_indicator resolves a named indicator and encodes the country separator', async () => {
		route({
			'api.worldbank.org': res(200, [
				{ page: 1 },
				[
					{ indicator: { id: 'SP.POP.TOTL', value: 'Population, total' }, country: { id: 'JP', value: 'Japan' }, countryiso3code: 'JPN', date: '2025', value: 123 },
					{ indicator: { id: 'SP.POP.TOTL', value: 'Population, total' }, country: { id: 'US', value: 'United States' }, countryiso3code: 'USA', date: '2025', value: 341 },
					{ indicator: { id: 'SP.POP.TOTL', value: 'Population, total' }, country: { id: 'US', value: 'United States' }, countryiso3code: 'USA', date: '2024', value: null },
				],
			]),
		});
		const out = await agentTools.world_bank_indicator.handler({ indicator: 'Population', countries: ['us', 'jp'], years: 2 });
		expect(fetchUpstream.mock.calls[0][0]).toBe('https://api.worldbank.org/v2/country/US%3BJP/indicator/SP.POP.TOTL?format=json&mrnev=2&per_page=4');
		expect(out).toMatchObject({
			indicator: 'SP.POP.TOTL',
			label: 'Population, total',
			countries: [
				{ country: 'Japan', code: 'JPN', values: [{ year: 2025, value: 123 }] },
				{ country: 'United States', code: 'USA', values: [{ year: 2025, value: 341 }] },
			],
		});
	});

	it('world_bank_indicator turns the HTTP 200 error envelope into a correctable error', async () => {
		route({ 'api.worldbank.org': res(200, [{ message: [{ id: '120', key: 'Invalid value' }] }]) });
		expect(await agentTools.world_bank_indicator.handler({ indicator: 'gdp', countries: ['ZZ'] })).toEqual({ error: expect.stringContaining('World Bank') });
	});

	it('us_national_debt reports the latest figure, its change and the average rates of the latest month only', async () => {
		route({
			debt_to_penny: res(200, {
				data: [
					{ record_date: '2026-12-08', tot_pub_debt_out_amt: '40826500329547.18', debt_held_public_amt: '33040067186826.02', intragov_hold_amt: '7786433142721.16' },
					{ record_date: '2026-12-01', tot_pub_debt_out_amt: '40000000000000.00', debt_held_public_amt: '32000000000000.00', intragov_hold_amt: '8000000000000.00' },
				],
			}),
			avg_interest_rates: res(200, {
				data: [
					{ record_date: '2026-11-30', security_desc: 'Treasury Bills', avg_interest_rate_amt: '4.101' },
					{ record_date: '2026-11-30', security_desc: 'Domestic Series', avg_interest_rate_amt: '7.577' },
					{ record_date: '2026-11-30', security_desc: 'Total Interest-bearing Debt', avg_interest_rate_amt: '3.627' },
					{ record_date: '2026-10-31', security_desc: 'Treasury Bills', avg_interest_rate_amt: '4.014' },
				],
			}),
		});
		const out = await agentTools.us_national_debt.handler({ days: 1 });
		expect(out).toMatchObject({
			asOf: '2026-12-08',
			totalDebtUsd: 40826500329547.18,
			change: { since: '2026-12-01', businessDays: 1, amountUsd: 826500329547.18, percent: 2.07 },
			averageInterestRates: { asOf: '2026-11-30', percent: { 'Treasury Bills': 4.101, 'Total Interest-bearing Debt': 3.627 } },
		});
	});

	it('fx_rates converts an amount and says when a date fell on a non-working day', async () => {
		route({ 'api.frankfurter.dev/v1/2020-01-04': res(200, { amount: 100, base: 'USD', date: '2020-01-03', rates: { EUR: 89.71 } }) });
		const out = await agentTools.fx_rates.handler({ base: 'usd', symbols: ['eur', 'USD'], amount: 100, date: '2020-01-04' });
		expect(fetchUpstream.mock.calls[0][0]).toBe('https://api.frankfurter.dev/v1/2020-01-04?base=USD&amount=100&symbols=EUR');
		expect(out).toMatchObject({ base: 'USD', amount: 100, rateDate: '2020-01-03', rates: { EUR: 89.71 } });
		expect(out.note).toContain('previous working day');
	});

	it('fx_rates explains an unknown currency instead of reporting an outage', async () => {
		route({ 'api.frankfurter.dev': res(404, { message: 'not found' }) });
		expect(await agentTools.fx_rates.handler({ base: 'XXQ' })).toEqual({ error: expect.stringContaining('European Central Bank') });
	});

	it('app_store_search maps apps and podcasts', async () => {
		route({
			'entity=software': res(200, { results: [{ trackName: 'Signal', sellerName: 'Signal Messenger, LLC', averageUserRating: 4.7264, userRatingCount: 10, formattedPrice: 'Free', version: '8.40', trackViewUrl: 'https://apps.apple.com/us/app/signal/id1?uo=4' }] }),
			'media=podcast': res(200, { results: [{ collectionName: 'The Daily', artistName: 'The New York Times', trackCount: 2806, collectionViewUrl: 'https://podcasts.apple.com/us/podcast/the-daily/id2?uo=4' }] }),
		});
		const apps = await agentTools.app_store_search.handler({ query: 'signal' });
		expect(apps.results[0]).toMatchObject({ name: 'Signal', rating: 4.73, url: 'https://apps.apple.com/us/app/signal/id1' });
		const shows = await agentTools.app_store_search.handler({ query: 'the daily', kind: 'podcast' });
		expect(shows.results[0]).toMatchObject({ name: 'The Daily', episodes: 2806, url: 'https://podcasts.apple.com/us/podcast/the-daily/id2' });
	});
});

describe('hosted MCP handlers', () => {
	const req = { headers: {} };

	it('returns the result as text and structured content', async () => {
		route({ 'pypi.org': res(200, { info: { name: 'requests', version: '2.34.2' }, urls: [] }) });
		const out = await mcp.pypi_package.handler({ name: 'requests' }, { userId: null, rateKey: null }, req);
		expect(out.isError).toBeUndefined();
		expect(out.structuredContent).toMatchObject({ found: true, version: '2.34.2' });
		expect(JSON.parse(out.content[0].text)).toEqual(out.structuredContent);
	});

	it('budgets an anonymous caller by address and a signed-in caller by account', async () => {
		route({ 'pypi.org': res(200, { info: { name: 'requests', version: '2.34.2' }, urls: [] }) });
		await mcp.pypi_package.handler({ name: 'requests' }, { userId: null, rateKey: null }, req);
		await mcp.pypi_package.handler({ name: 'requests' }, { userId: 'u_1', rateKey: null }, req);
		expect(publicDataLimit.mock.calls.map((c) => c[0])).toEqual(['ip:203.0.113.7', 'user:u_1']);
	});

	it('refuses with a retry time once the minute budget is spent, without calling the upstream', async () => {
		publicDataLimit.mockResolvedValueOnce({ success: false, reset: Date.now() + 30_000 });
		const out = await mcp.pypi_package.handler({ name: 'requests' }, { userId: null, rateKey: null }, req);
		expect(out.isError).toBe(true);
		expect(out.structuredContent.error).toBe('rate_limited');
		expect(out.structuredContent.retryAfterSeconds).toBeGreaterThan(0);
		expect(fetchUpstream).not.toHaveBeenCalled();
	});

	it('marks bad arguments and outages as errors, with different codes', async () => {
		const bad = await mcp.cve_lookup.handler({ id: 'nope' }, {}, req);
		expect(bad).toMatchObject({ isError: true, structuredContent: { error: 'invalid_arguments' } });
		route({ 'pypi.org': down(500) });
		const outage = await mcp.pypi_package.handler({ name: 'requests' }, {}, req);
		expect(outage).toMatchObject({ isError: true, structuredContent: { error: 'upstream_unavailable' } });
	});
});

describe('runPublicDataTool', () => {
	it('names a timeout as a timeout', async () => {
		fetchUpstream.mockImplementation(async () => {
			throw Object.assign(new Error('timed out after 8000ms'), { name: 'TimeoutError' });
		});
		const out = await runPublicDataTool(PUBLIC_DATA_TOOLS.find((t) => t.name === 'wikipedia'), { query: 'x' });
		expect(out).toMatchObject({ ok: false, kind: 'upstream', message: expect.stringContaining('timed out') });
	});
});
