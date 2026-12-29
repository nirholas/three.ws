/** The parts that need no network: link extraction, classification, scoring, badges and reports. */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { extractReadmeLinks, deploymentCandidates, isIgnoredHost } from '../src/extract-urls.js';
import { __testables as probeInternals, isHealthyState, PROBE_STATES } from '../src/probe.js';
import { scoreRepo, summarise, gradeFor } from '../src/score.js';
import { advertisedPackages, __testables as registryInternals } from '../src/registry.js';
import { badgeSvg, repoBadge, deploymentBadge, fleetBadge } from '../src/badge.js';
import { esc, ago } from '../src/views/html.js';
import { attention, slim } from '../src/report.js';
import { mapPool } from '../src/pool.js';

const probe = (url, state, extra = {}) => ({ url, state, status: state === 'live' ? 200 : 404, ms: 12, finalUrl: url, redirected: false, detail: '', ...extra });

const baseRepo = {
	name: 'widget',
	description: 'A widget',
	stars: 10,
	topics: ['a', 'b', 'c'],
	license: 'MIT',
	pushedAt: new Date(Date.now() - 5 * 86400000).toISOString(),
	readmeBytes: 4000,
	hasDocsDir: true,
	deployments: [],
	links: [],
	packages: { checked: [], missing: [] }
};

describe('README link extraction', () => {
	it('pulls markdown, reference, HTML and bare links while skipping images', () => {
		const readme = `
# Widget
[Live demo](https://widget.example.dev/) and ![badge](https://img.shields.io/badge/x-y.svg)
<a href="https://docs.widget.dev">Docs site</a>
See https://spec.widget.dev/v1 for the format.

[ref]: https://ref.widget.dev/page
`;
		const urls = extractReadmeLinks(readme).map((link) => link.url);
		assert.ok(urls.includes('https://widget.example.dev/'));
		assert.ok(urls.includes('https://docs.widget.dev/'));
		assert.ok(urls.includes('https://spec.widget.dev/v1'));
		assert.ok(urls.includes('https://ref.widget.dev/page'));
		assert.equal(urls.some((url) => url.includes('shields.io')), false);
	});

	it('ignores URLs inside fenced code blocks', () => {
		const readme = ['```bash', 'curl https://api.widget.dev/v1/thing', '```', '[real](https://real.example.dev)'].join('\n');
		const urls = extractReadmeLinks(readme).map((link) => link.url);
		assert.deepEqual(urls, ['https://real.example.dev/']);
	});

	it('strips trailing punctuation from bare URLs', () => {
		const urls = extractReadmeLinks('Visit https://example.dev/page, then leave.').map((link) => link.url);
		assert.deepEqual(urls, ['https://example.dev/page']);
	});

	it('treats github, npm and badge hosts as not worth checking', () => {
		assert.equal(isIgnoredHost('https://github.com/a/b'), true);
		assert.equal(isIgnoredHost('https://www.npmjs.com/package/x'), true);
		assert.equal(isIgnoredHost('https://img.shields.io/badge.svg'), true);
		assert.equal(isIgnoredHost('https://widget.example.dev'), false);
	});

	it('rejects non-http schemes and unparseable values', () => {
		const urls = extractReadmeLinks('[mail](mailto:a@b.co) [js](javascript:alert(1)) [ok](https://ok.example.dev)').map((link) => link.url);
		assert.deepEqual(urls, ['https://ok.example.dev/']);
	});
});

describe('deployment claim detection', () => {
	const call = (overrides) =>
		deploymentCandidates({ repoName: 'widget', homepage: '', pagesUrl: '', manifestHomepage: '', links: [], ...overrides }).map((entry) => entry.url);

	it('counts the homepage field, Pages URL and manifest homepage', () => {
		const urls = call({ homepage: 'https://widget.dev', pagesUrl: 'https://owner.github.io/widget/', manifestHomepage: 'https://manifest.example.dev' });
		assert.deepEqual(urls.sort(), ['https://manifest.example.dev/', 'https://owner.github.io/widget/', 'https://widget.dev/']);
	});

	it('counts known hosting providers found in the README', () => {
		const urls = call({ links: [{ url: 'https://thing-abc.pages.dev/', label: 'API', source: 'markdown' }] });
		assert.deepEqual(urls, ['https://thing-abc.pages.dev/']);
	});

	it('counts a link labelled as live but not an ordinary reference', () => {
		const urls = call({
			links: [
				{ url: 'https://try.example.dev/', label: 'Live demo', source: 'markdown' },
				{ url: 'https://spec.formats.dev/', label: 'the specification', source: 'markdown' }
			]
		});
		assert.deepEqual(urls, ['https://try.example.dev/']);
	});

	it('does not claim a third party site because its link text contains the word live', () => {
		// A README linking "Debian live-build" is not promising to run debian.org.
		const urls = call({
			homepage: 'https://widget.dev',
			links: [{ url: 'https://live-team.pages.debian.net/live-manual/', label: 'Debian live-build', source: 'markdown' }]
		});
		assert.deepEqual(urls, ['https://widget.dev/']);
	});

	it('collapses many paths on one host into a small sample of that one site', () => {
		const links = Array.from({ length: 40 }, (unused, index) => ({ url: `https://widget.dev/page-${index}`, label: '', source: 'markdown' }));
		const urls = call({ homepage: 'https://widget.dev', links });
		// One site, one deployment claim, plus a couple of deeper paths as a spot check.
		assert.equal(urls.length, 3);
		assert.equal(urls[0], 'https://widget.dev/');
	});

	it('caps the total number of probes even across many hosts', () => {
		const links = Array.from({ length: 30 }, (unused, index) => ({ url: `https://host-${index}.pages.dev/`, label: '', source: 'markdown' }));
		assert.ok(call({ links }).length <= 8);
	});

	it('never invents an origin root that was not claimed', () => {
		// On a project Pages site the origin root is a different repository's page.
		const urls = call({ pagesUrl: 'https://owner.github.io/widget/' });
		assert.deepEqual(urls, ['https://owner.github.io/widget/']);
	});

	it('recovers a real URL from trailing markdown noise instead of probing the noise', () => {
		const urls = call({ links: [{ url: 'https://owner.github.io/widget/**', label: '', source: 'bare' }] });
		assert.deepEqual(urls, ['https://owner.github.io/widget/']);
	});

	it('drops template placeholders and interior globs rather than probing them', () => {
		const urls = call({
			links: [
				{ url: 'https://api.example.dev/${version}/thing', label: 'Live demo', source: 'markdown' },
				{ url: 'https://cdn.example.dev/*/asset.js', label: 'Live demo', source: 'markdown' },
				{ url: 'https://widget.dev/real', label: 'Live demo', source: 'markdown' }
			]
		});
		assert.deepEqual(urls, ['https://widget.dev/real']);
	});

	it('counts a host that spells out the repository name', () => {
		const urls = call({ links: [{ url: 'https://widget.example.io/', label: '', source: 'bare' }] });
		assert.deepEqual(urls, ['https://widget.example.io/']);
	});

	it('does not double count the same URL reached two ways', () => {
		const urls = call({ homepage: 'https://widget.dev', links: [{ url: 'https://widget.dev', label: 'Live', source: 'markdown' }] });
		assert.deepEqual(urls, ['https://widget.dev/']);
	});
});

describe('probe classification', () => {
	const { classifyStatus, classifyError } = probeInternals;

	it('separates the ways a request can fail to return a page', () => {
		assert.equal(classifyStatus(200, false), 'live');
		assert.equal(classifyStatus(200, true), 'redirected');
		assert.equal(classifyStatus(402, false), 'payment_required');
		assert.equal(classifyStatus(401, false), 'auth_required');
		assert.equal(classifyStatus(403, false), 'auth_required');
		assert.equal(classifyStatus(429, false), 'rate_limited');
		assert.equal(classifyStatus(404, false), 'not_found');
		assert.equal(classifyStatus(410, false), 'not_found');
		assert.equal(classifyStatus(503, false), 'server_error');
	});

	it('maps transport failures to their cause', () => {
		assert.equal(classifyError({ cause: { code: 'ENOTFOUND' } }), 'dns_failure');
		assert.equal(classifyError({ cause: { code: 'ECONNREFUSED' } }), 'refused');
		assert.equal(classifyError({ cause: { code: 'CERT_HAS_EXPIRED' } }), 'tls_failure');
		assert.equal(classifyError({ name: 'AbortError', message: 'aborted' }), 'timeout');
		assert.equal(classifyError(new Error('something else')), 'unreachable');
	});

	it('treats only live and redirected as healthy', () => {
		assert.equal(isHealthyState('live'), true);
		assert.equal(isHealthyState('redirected'), true);
		assert.equal(isHealthyState('payment_required'), false);
	});

	it('has a label and tone for every state the classifiers can produce', () => {
		for (const state of ['live', 'redirected', 'payment_required', 'auth_required', 'rate_limited', 'not_found', 'server_error', 'dns_failure', 'refused', 'tls_failure', 'timeout', 'unreachable']) {
			assert.ok(PROBE_STATES[state], state);
		}
	});
});

describe('scoring', () => {
	it('gives a fully healthy repository a top grade', () => {
		const { score, grade } = scoreRepo({
			...baseRepo,
			deployments: [probe('https://widget.dev/', 'live')],
			links: [probe('https://spec.example.org/', 'live')],
			packages: { checked: [{ name: 'widget', published: true, latest: '1.2.0', deprecated: false, role: 'manifest' }], missing: [], ownPackage: { name: 'widget', published: true, latest: '1.2.0' } },
			packageVersion: '1.2.0'
		});
		assert.equal(score, 100);
		assert.equal(grade.grade, 'A');
	});

	it('does not punish a library for having nothing deployed', () => {
		const withoutDeployment = scoreRepo(baseRepo);
		const deploymentCheck = withoutDeployment.checks.find((check) => check.id === 'deployment');
		assert.equal(deploymentCheck.status, 'skip');
		// A skipped check leaves the denominator entirely, so the rest still scores full marks.
		assert.equal(withoutDeployment.score, 100);
	});

	it('fails a repository whose only advertised deployment is down', () => {
		const { score, checks } = scoreRepo({ ...baseRepo, deployments: [probe('https://gone.example.dev/', 'payment_required')] });
		assert.equal(checks.find((check) => check.id === 'deployment').status, 'fail');
		assert.ok(score < 100);
	});

	it('warns when some but not all deployments respond', () => {
		const { checks } = scoreRepo({ ...baseRepo, deployments: [probe('https://a.example.dev/', 'live'), probe('https://b.example.dev/', 'not_found')] });
		assert.equal(checks.find((check) => check.id === 'deployment').status, 'warn');
	});

	it('fails a repository advertising a package that was never published', () => {
		const { checks } = scoreRepo({
			...baseRepo,
			packages: { checked: [{ name: 'ghost-package', published: false, latest: '', deprecated: false, role: 'readme' }], missing: ['ghost-package'] }
		});
		const check = checks.find((entry) => entry.id === 'packages');
		assert.equal(check.status, 'fail');
		assert.ok(check.evidence.includes('ghost-package'));
		assert.ok(check.fix);
	});

	it('does not count an auth wall or a rate limit as a dead link', () => {
		const { checks } = scoreRepo({ ...baseRepo, links: [probe('https://private.example.dev/', 'auth_required'), probe('https://slow.example.dev/', 'rate_limited')] });
		assert.equal(checks.find((check) => check.id === 'links').status, 'pass');
	});

	it('warns when the published version has drifted from the manifest', () => {
		const { checks } = scoreRepo({
			...baseRepo,
			packages: { checked: [{ name: 'widget', published: true, latest: '1.0.0', deprecated: false, role: 'manifest' }], missing: [], ownPackage: { name: 'widget', published: true, latest: '1.0.0' } },
			packageVersion: '2.0.0'
		});
		const check = checks.find((entry) => entry.id === 'release-sync');
		assert.equal(check.status, 'warn');
		assert.ok(check.evidence.includes('2.0.0'));
	});

	it('degrades a stale, undocumented, unlicensed repository', () => {
		const { score, grade } = scoreRepo({
			...baseRepo,
			description: '',
			license: '',
			topics: [],
			readmeBytes: 0,
			hasDocsDir: false,
			pushedAt: new Date(Date.now() - 900 * 86400000).toISOString()
		});
		assert.ok(score < 40);
		assert.equal(grade.grade, 'F');
	});

	it('maps scores onto grade bands at the boundaries', () => {
		assert.equal(gradeFor(100).grade, 'A');
		assert.equal(gradeFor(90).grade, 'A');
		assert.equal(gradeFor(89).grade, 'B');
		assert.equal(gradeFor(75).grade, 'B');
		assert.equal(gradeFor(60).grade, 'C');
		assert.equal(gradeFor(40).grade, 'D');
		assert.equal(gradeFor(0).grade, 'F');
	});

	it('never returns a score outside 0..100', () => {
		for (const repo of [baseRepo, { ...baseRepo, description: '', license: '', topics: [], readmeBytes: 0, hasDocsDir: false }]) {
			const { score } = scoreRepo(repo);
			assert.ok(score >= 0);
			assert.ok(score <= 100);
		}
	});
});

describe('fleet summary', () => {
	it('rolls up scores, deployments, links and missing packages', () => {
		const repos = [
			{ ...baseRepo, name: 'a', score: 100, grade: gradeFor(100), stars: 5, deployments: [probe('https://a.dev/', 'live')], links: [], packages: { checked: [], missing: [] } },
			{ ...baseRepo, name: 'b', score: 50, grade: gradeFor(50), stars: 3, deployments: [probe('https://b.dev/', 'not_found')], links: [probe('https://x.dev/', 'dns_failure')], packages: { checked: [], missing: ['ghost'] } }
		];
		const summary = summarise(repos);
		assert.equal(summary.repos, 2);
		assert.equal(summary.stars, 8);
		assert.equal(summary.medianScore, 75);
		assert.partialDeepStrictEqual(summary.deployments, { total: 2, healthy: 1 });
		assert.partialDeepStrictEqual(summary.links, { total: 1, dead: 1 });
		assert.deepEqual(summary.missingPackages, [{ repo: 'b', name: 'ghost' }]);
		assert.equal(summary.byGrade.A, 1);
	});

	it('handles an empty fleet without dividing by zero', () => {
		const summary = summarise([]);
		assert.equal(summary.medianScore, 0);
		assert.equal(summary.averageScore, 0);
		assert.equal(summary.repos, 0);
	});
});

describe('npm registry parsing', () => {
	it('finds package names across npm, yarn, pnpm and bun install lines', () => {
		const readme = `
\`npm install @scope/thing\`
yarn add other-thing@^2.0.0
pnpm add -D dev-thing
bun add third-thing
`;
		assert.deepEqual(advertisedPackages(readme).sort(), ['@scope/thing', 'dev-thing', 'other-thing', 'third-thing']);
	});

	it('skips flags, local paths, tarballs and git specifiers', () => {
		const names = advertisedPackages('npm install -g ./local-dir ../other https://x.test/a.tgz github:owner/repo real-package');
		assert.deepEqual(names, ['real-package']);
	});

	it('does not mistake a port number on an install line for a package', () => {
		assert.deepEqual(advertisedPackages('npm install serve 3001'), ['serve']);
	});

	it('strips a version range without eating a scope', () => {
		assert.equal(registryInternals.stripVersionRange('@scope/thing@1.2.3'), '@scope/thing');
		assert.equal(registryInternals.stripVersionRange('thing@^1.0.0'), 'thing');
		assert.equal(registryInternals.stripVersionRange('@scope/thing'), '@scope/thing');
	});

	it('rejects names the registry could never hold', () => {
		assert.equal(registryInternals.PACKAGE_NAME.test('Valid-Name'), false);
		assert.equal(registryInternals.PACKAGE_NAME.test('valid-name'), true);
		assert.equal(registryInternals.PACKAGE_NAME.test('@scope/valid'), true);
	});
});

describe('badges', () => {
	it('renders valid, self-describing SVG', () => {
		const svg = badgeSvg({ label: 'fleet health', message: '92/100 A', tone: 'good' });
		assert.equal(svg.startsWith('<svg'), true);
		assert.ok(svg.includes('role="img"'));
		assert.ok(svg.includes('aria-label="fleet health: 92/100 A"'));
		assert.equal(svg.trim().endsWith('</svg>'), true);
	});

	it('escapes text so a repository name can never break the markup', () => {
		assert.ok(badgeSvg({ label: 'a<b>', message: '"x"&y', tone: 'bad' }).includes('a&lt;b&gt;'));
	});

	it('reports an unknown repository rather than inventing a score', () => {
		assert.ok(repoBadge(null).includes('unknown'));
		assert.ok(fleetBadge(null).includes('not scanned'));
	});

	it('summarises deployment health', () => {
		assert.ok(deploymentBadge({ deployments: [probe('https://a.dev/', 'live'), probe('https://b.dev/', 'not_found')] }).includes('1/2 live'));
		assert.ok(deploymentBadge({ deployments: [] }).includes('none advertised'));
	});

	it('scales the badge width with its text', () => {
		const narrow = badgeSvg({ label: 'a', message: 'b', tone: 'good' });
		const wide = badgeSvg({ label: 'a much longer label', message: 'and a longer message', tone: 'good' });
		const width = (svg) => Number(svg.match(/width="(\d+)"/)[1]);
		assert.ok(width(wide) > width(narrow));
	});
});

describe('attention feed', () => {
	const snapshot = {
		owner: 'someone',
		generatedAt: '2030-01-01T00:00:00.000Z',
		repos: [
			{
				...baseRepo,
				name: 'alpha',
				htmlUrl: 'https://github.com/someone/alpha',
				deployments: [probe('https://alpha.dev/', 'payment_required')],
				links: [probe('https://dead.example.dev/', 'dns_failure')],
				packages: { checked: [], missing: ['ghost-pkg'] },
				checks: [{ id: 'license', title: 'Declares a license', weight: 6, status: 'fail', evidence: 'none', fix: 'Add a LICENSE file.' }]
			}
		]
	};

	it('ranks broken deployments and unpublished packages above dead links', () => {
		const report = attention(snapshot);
		assert.equal(report.count, 4);
		assert.equal(report.items[0].severity, 'high');
		assert.equal(report.items.at(-1).kind, 'dead_link');
		assert.ok(report.items.map((item) => item.kind).includes('package_unpublished'));
		assert.ok(report.items.map((item) => item.kind).includes('check_failed:license'));
	});

	it('slims a repository down to what a list view needs', () => {
		const record = slim(snapshot.repos[0]);
		assert.partialDeepStrictEqual(record, { name: 'alpha', unpublishedPackages: ['ghost-pkg'] });
		assert.deepEqual(record.broken, [{ url: 'https://alpha.dev/', state: 'payment_required' }]);
		assert.deepEqual(record.live, []);
	});
});

describe('view helpers', () => {
	it('escapes every character that could close a tag or an attribute', () => {
		assert.equal(esc('<script>"x"&\'y\'</script>'), '&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;');
	});

	it('renders relative times in plain language', () => {
		assert.match(ago(new Date(Date.now() - 30 * 1000).toISOString()), /second/);
		assert.equal(ago(new Date(Date.now() - 3 * 86400000).toISOString()), '3 days ago');
		assert.equal(ago(''), 'never');
		assert.equal(ago('not a date'), 'never');
	});
});

describe('bounded concurrency', () => {
	it('preserves input order and never exceeds the limit', async () => {
		let active = 0;
		let peak = 0;
		const result = await mapPool([1, 2, 3, 4, 5, 6, 7, 8], 3, async (value) => {
			active += 1;
			peak = Math.max(peak, active);
			await new Promise((resolve) => setTimeout(resolve, 5));
			active -= 1;
			return value * 2;
		});
		assert.deepEqual(result, [2, 4, 6, 8, 10, 12, 14, 16]);
		assert.ok(peak <= 3);
	});

	it('handles an empty list', async () => {
		assert.deepEqual(await mapPool([], 4, async () => 1), []);
	});
});
