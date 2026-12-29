/** One test for each mistake found in link, package, scoring, GitHub and storage code. */

import { describe, it, beforeEach, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dataDir = await mkdtemp(join(tmpdir(), 'fleet-console-test-'));
process.env.FLEET_DATA_DIR = dataDir;
process.env.FLEET_OWNER = '';
delete process.env.GITHUB_TOKEN;
delete process.env.GH_TOKEN;

const { config, requireOwner, __testables } = await import('../src/config.js');
const { deploymentCandidates, extractReadmeLinks, isIgnoredHost } = await import('../src/extract-urls.js');
const { advertisedPackages, clearPackageCache, lookupPackage, verifyPackages } = await import('../src/registry.js');
const { fetchPackageJson, fetchPagesUrl, fetchReadme, fetchRootEntries, listRepos } = await import('../src/github.js');
const { readText } = await import('../src/http.js');
const { CHECKS, scoreRepo, summarise } = await import('../src/score.js');
const { runScan, partialReasons, progress } = await import('../src/scan.js');
const store = await import('../src/store.js');
const { attention } = await import('../src/report.js');
const { deploymentBadge, fleetBadge, repoBadge } = await import('../src/badge.js');
const { dashboardPage, scanningPage } = await import('../src/views/dashboard.js');
const { docsPage } = await import('../src/views/docs.js');
const { page } = await import('../src/views/html.js');
const { notFoundPage, repoPage } = await import('../src/views/repo.js');

const urls = (markdown) => extractReadmeLinks(markdown).map((link) => link.url);
const status = (checks, id) => checks.find((check) => check.id === id).status;
const json = (value, init) => new Response(JSON.stringify(value), init);

const realFetch = globalThis.fetch;
/** Change settings for one test. */
const withConfig = async (values, use) => {
	const before = { ...config };
	Object.assign(config, values);
	try {
		await use();
	} finally {
		Object.assign(config, before);
	}
};
after(async () => {
	globalThis.fetch = realFetch;
	await rm(dataDir, { recursive: true, force: true });
});

describe('settings', () => {
	it('has no default owner and refuses a name that is not a login', () => {
		assert.equal(config.owner, '');
		for (const owner of ['', '../etc', 'a/b', '.', 'a b']) assert.throws(() => requireOwner(owner), owner);
		assert.equal(requireOwner('some-org'), 'some-org');
	});

	it('lets 0 turn automatic scans off, and caps a delay timers cannot hold', () => {
		assert.equal(__testables.interval('0', 5), 0);
		assert.equal(__testables.interval('', 5), 5);
		assert.equal(__testables.interval('-1', 5), 5);
		assert.equal(__testables.interval('99999999999', 5), __testables.MAX_TIMER_MS);
	});
});

describe('links', () => {
	it('ignores private addresses and names reserved for documentation', () => {
		for (const url of ['http://192.168.1.10:3000/', 'http://10.0.0.5/', 'http://169.254.169.254/', 'http://[::1]/', 'http://127.0.0.2/', 'http://app.localhost/', 'https://api.example.com/v1', 'https://x.test/']) {
			assert.equal(isIgnoredHost(url), true, url);
		}
		assert.equal(isIgnoredHost('https://1.1.1.1/'), false);
		assert.equal(isIgnoredHost('https://latest.dev/'), false);
	});

	it('keeps brackets that belong to the address', () => {
		const wiki = 'https://en.wikipedia.org/wiki/Rust_(programming_language)';
		assert.deepEqual(urls(`[Rust](${wiki})`), [wiki]);
		assert.deepEqual(urls(`See ${wiki}.`), [wiki]);
		assert.deepEqual(urls(`(see ${wiki})`), [wiki]);
		assert.deepEqual(urls('(see https://widget.dev/page)'), ['https://widget.dev/page']);
	});

	it('reads the target of a linked image, not the image', () => {
		const links = extractReadmeLinks('[![Live demo](https://cdn.widget.dev/shot.png)](https://widget.dev/app)');
		assert.deepEqual(links, [{ url: 'https://widget.dev/app', label: 'Live demo', source: 'markdown' }]);
	});

	it('drops credentials from an address', () => {
		assert.deepEqual(urls('[x](https://user:pass@widget.dev/)'), ['https://widget.dev/']);
	});

	it('reads links that are indented but not code', () => {
		const link = '<a href="https://widget.dev/">Live demo</a>';
		for (const text of [`<p align="center">\n    ${link}\n</p>`, `- Links\n    - ${link}`, `1. Open it\n\n    ${link}`, `- a\n    - b\n\n        ${link}`, `Text\n    ${link}`]) {
			assert.deepEqual(urls(text), ['https://widget.dev/'], JSON.stringify(text));
		}
	});

	it('ignores links in every kind of code block', () => {
		const url = 'https://api.widget.dev/v1';
		for (const text of [`Run:\n\n    curl ${url}`, `Run:\n\n\tcurl ${url}\n\n\tcurl ${url}`, `~~~\ncurl ${url}\n~~~`, `<pre><code>curl ${url}</code></pre>`, `- Run:\n\n      curl ${url}`]) {
			assert.deepEqual(urls(`${text}\n\n[real](https://widget.dev/)`), ['https://widget.dev/'], JSON.stringify(text));
		}
	});

	it('always checks the homepage, however long its address', () => {
		const homepage = 'https://me.github.io/my-widget-project/';
		const links = ['a', 'b', 'c'].map((path) => ({ url: `https://me.github.io/${path}`, label: '' }));
		const candidates = deploymentCandidates({ repoName: 'x', homepage, pagesUrl: 'https://me.github.io/my-widget-project/pages/', manifestHomepage: '', links });
		assert.deepEqual(candidates, [
			{ url: homepage, why: 'repository homepage field' },
			{ url: 'https://me.github.io/my-widget-project/pages/', why: 'GitHub Pages' },
			{ url: 'https://me.github.io/a', why: 'known hosting provider' }
		]);
	});

	it('takes a "live demo" on another host as an ordinary link when there is a homepage', () => {
		const input = { repoName: 'x', pagesUrl: '', manifestHomepage: '', links: [{ url: 'https://other.dev/', label: 'Live demo' }] };
		assert.deepEqual(deploymentCandidates({ ...input, homepage: 'https://widget.dev/' }).map((entry) => entry.url), ['https://widget.dev/']);
		assert.deepEqual(deploymentCandidates({ ...input, homepage: '' }).map((entry) => entry.url), ['https://other.dev/']);
	});

	it('does not try every href of a crafted tag', () => {
		const started = performance.now();
		const tag = `<a ${'href="x"'.repeat(120)}`;
		// Several times, because the engine speeds a slow pattern up at uneven moments.
		for (let round = 0; round < 5; round++) for (const end of ['>', ' ']) extractReadmeLinks(`${tag}${end}`.repeat(540));
		assert.ok(performance.now() - started < 1500);
	});

	it('stays fast on a README made to be slow', () => {
		const size = 512 * 1024;
		for (const piece of ['[', '![](', '[](', '[a](b', '[x](https://a ', '<a ', '<a href="x"', '<a href="x">', '<a>', `<a ${'href="x"'.repeat(120)}>`, '<pre>', '~~~', '- ', '\n', '    x\n', '\n\n    - x', '`', '(', 'https://a(', ')', '[x]:', '```', 'npm install ', '"', '. ']) {
			const text = piece.repeat(Math.ceil(size / piece.length));
			const started = performance.now();
			extractReadmeLinks(text);
			advertisedPackages(text);
			advertisedPackages(`npm install ${text.replaceAll('\n', ' ')}x`);
			const took = performance.now() - started;
			assert.ok(took < 5000, `${JSON.stringify(piece)} took ${Math.round(took)} ms`);
		}
	});
});

describe('install commands', () => {
	it('stops at comments and shell operators', () => {
		assert.deepEqual(advertisedPackages('```\nnpm install foo # then restart the server\nnpm i bar && npm run build\nnpm i baz; node app\n```'), ['foo', 'bar', 'baz']);
	});

	it('does not read prose as package names', () => {
		assert.deepEqual(advertisedPackages('First run npm install in the project folder.'), []);
		assert.deepEqual(advertisedPackages('Run `npm install` to get started.'), []);
		assert.deepEqual(advertisedPackages('Run `npm install foo` to get started.'), ['foo']);
	});

	it('does not read a sentence that starts with a command as package names', () => {
		for (const text of ['npm install will fetch everything', '- npm install and then run the server', '> npm install the CLI first', 'npm install foo, then restart']) {
			assert.deepEqual(advertisedPackages(text), [], text);
		}
		assert.deepEqual(advertisedPackages('```\nnpm install foo // the thing\n```'), ['foo']);
	});

	it('reads several names where the line is clearly a command', () => {
		for (const text of ['$ npm i foo bar', '`npm i foo bar`', '```\nnpm i foo bar\n```', 'Run:\n\n    npm i foo bar', '<pre>\nnpm i foo bar\n</pre>', 'npm install with `npm i foo bar` works']) {
			assert.deepEqual(advertisedPackages(text), ['foo', 'bar'], text);
		}
	});

	it('does not read the value of a flag as a package', () => {
		assert.deepEqual(advertisedPackages('npm install --prefix app -w site foo'), ['foo']);
		assert.deepEqual(advertisedPackages('pnpm add -w foo'), ['foo']);
	});

	it('finds commands in lists, HTML and one-line fences', () => {
		assert.deepEqual(advertisedPackages('1. npm install foo\n<pre><code>yarn add bar</code></pre>\n```npm i baz```\n$ npm i qux'), ['foo', 'bar', 'baz', 'qux']);
	});
});

describe('npm lookups', () => {
	beforeEach(clearPackageCache);

	it('does not remember a failed lookup, and does not call it unpublished', async () => {
		globalThis.fetch = async () => {
			throw new Error('offline');
		};
		const { checked, missing } = await verifyPackages({ manifest: { name: 'widget' }, readme: '' });
		assert.equal(checked[0].error, 'offline');
		assert.deepEqual(missing, []);
		globalThis.fetch = async () => json({ 'dist-tags': { latest: '1.0.0' }, versions: {} });
		assert.equal((await lookupPackage('widget')).published, true);
	});

	it('does not score a registry that could not be read as verified', () => {
		const failed = { name: 'a', published: false, latest: '', error: 'registry responded 503' };
		const { checks } = scoreRepo({ packages: { checked: [failed], missing: [] } });
		assert.equal(status(checks, 'packages'), 'skip');
		const mixed = scoreRepo({ packages: { checked: [failed, { name: 'b', published: true, latest: '1.0.0', error: '' }], missing: [] } });
		assert.match(mixed.checks.find((check) => check.id === 'packages').evidence, /^1 verified.*1 could not/);
	});

	it('does not look up the name of a private package', async () => {
		let calls = 0;
		globalThis.fetch = async () => {
			calls += 1;
			return json({}, { status: 404 });
		};
		assert.deepEqual((await verifyPackages({ manifest: { name: 'my-app', private: true }, readme: '' })).checked, []);
		assert.equal(calls, 0);
		assert.deepEqual((await verifyPackages({ manifest: { name: 'my-app' }, readme: '' })).missing, ['my-app']);
	});

	it('looks up at most 50 names per repository', async () => {
		let calls = 0;
		globalThis.fetch = async () => {
			calls += 1;
			return json({}, { status: 404 });
		};
		await verifyPackages({ manifest: null, readme: `$ npm i ${Array.from({ length: 200 }, (unused, index) => `pkg-${index}`).join(' ')}` });
		assert.equal(calls, 50);
	});
});

describe('GitHub answers', () => {
	const refused = async () => json({}, { status: 403, headers: { 'x-ratelimit-remaining': '0' } });

	it('tells "none" from "could not be read"', async () => {
		globalThis.fetch = refused;
		assert.equal(await fetchReadme('o/r'), null);
		assert.equal(await fetchRootEntries('o/r', 'main'), null);
		assert.equal(await fetchPackageJson('o/r', 'main'), null);
		assert.equal(await fetchPagesUrl('o/r'), null);
		globalThis.fetch = async () => json({}, { status: 404 });
		assert.deepEqual(await fetchPackageJson('o/r', 'main'), {});
		assert.equal(await fetchPagesUrl('o/r'), '');
		assert.equal(await fetchReadme('o/r'), '');
		assert.deepEqual(await fetchRootEntries('o/r', 'main'), []);
	});

	it('skips the checks for what could not be read', () => {
		const { checks } = scoreRepo({ readmeBytes: null, hasDocsDir: null });
		assert.equal(status(checks, 'readme'), 'skip');
		assert.equal(status(checks, 'docs'), 'skip');
		assert.equal(status(scoreRepo({ readmeBytes: 9000, hasDocsDir: null }).checks, 'docs'), 'skip');
		assert.equal(status(scoreRepo({ readmeBytes: 0, hasDocsDir: false }).checks, 'readme'), 'fail');
	});

	it('treats a package.json that is not an object as none', async () => {
		for (const text of ['null', '7', 'not json']) {
			globalThis.fetch = async () => new Response(text);
			assert.deepEqual(await fetchPackageJson('o/r', 'main'), {}, text);
		}
	});

	it('does not say "none" about what could not be read', () => {
		const evidence = (repo, id) => scoreRepo(repo).checks.find((check) => check.id === id).evidence;
		for (const repo of [{ readmeBytes: null }, { packageName: null }]) {
			for (const id of ['packages', 'deployment']) assert.match(evidence(repo, id), /did not answer/, id);
		}
		assert.match(evidence({ pagesUrl: null }, 'deployment'), /did not answer/);
		assert.match(evidence({ pagesUrl: null }, 'packages'), /advertises no npm package/);
		assert.match(evidence({ readmeBytes: null }, 'links'), /did not answer/);
		assert.match(evidence({ packageName: null }, 'release-sync'), /did not answer/);
		assert.match(evidence({ pagesUrl: '' }, 'deployment'), /does not advertise/);
	});

	it('sends the token to GitHub and to nobody else, and gives every request a time limit', async () => {
		const sent = [];
		globalThis.fetch = async (url, { headers, signal }) => {
			sent.push([new URL(url).hostname, headers.authorization, signal instanceof AbortSignal]);
			return json({}, { status: 404 });
		};
		clearPackageCache();
		await withConfig({ githubToken: 'ghp_test' }, async () => {
			await fetchReadme('o/r');
			await fetchPackageJson('o/r', 'main');
			await lookupPackage('widget');
		});
		assert.deepEqual(sent, [['api.github.com', 'Bearer ghp_test', true], ['raw.githubusercontent.com', undefined, true], ['registry.npmjs.org', undefined, true]]);
	});

	it('uses the stored answer after a 304', async () => {
		globalThis.fetch = async () => new Response('hello', { headers: { etag: '"1"' } });
		assert.equal(await fetchReadme('o/etag'), 'hello');
		globalThis.fetch = async (url, { headers }) => new Response(null, { status: headers['if-none-match'] === '"1"' ? 304 : 500 });
		assert.equal(await fetchReadme('o/etag'), 'hello');
	});

	it('reads every page, leaves out forks and archived repositories, and puts most stars first', async () => {
		const pages = [Array.from({ length: 100 }, (unused, index) => ({ name: `repo-${index}`, stargazers_count: index })), [{ name: 'top', stargazers_count: 500 }, { name: 'old', archived: true }, { name: 'copy', fork: true }]];
		globalThis.fetch = async (url) => json(pages[new URL(url).searchParams.get('page') - 1]);
		const { repos, truncated } = await listRepos('paged');
		assert.equal(repos.length, 101);
		assert.deepEqual(repos.slice(0, 2).map((repo) => repo.name), ['top', 'repo-99']);
		assert.equal(truncated, false);
		await withConfig({ includeForks: true, includeArchived: true }, async () => assert.equal((await listRepos('paged')).repos.length, 103));
	});

	it('says so when GitHub has more repositories than are read', async () => {
		globalThis.fetch = async (url) => json(Array.from({ length: 100 }, (unused, index) => ({ name: `r-${new URL(url).searchParams.get('page')}-${index}` })));
		const { repos, truncated } = await listRepos('huge');
		assert.equal(repos.length, 1000);
		assert.equal(truncated, true);
		assert.match(partialReasons({ partial: true, listTruncated: true, summary: { repos: 1000 }, totalOwned: 1000 })[0], /first 1,000/);
	});

	it('reads branch names with special characters', async () => {
		let asked = '';
		globalThis.fetch = async (url) => {
			asked = url;
			return json({ name: 'x' });
		};
		assert.deepEqual(await fetchPackageJson('o/r', 'feature/a#1'), { name: 'x' });
		assert.ok(asked.endsWith('/o/r/feature/a%231/package.json'));
	});

	it('explains an owner with nothing but forks instead of showing an empty fleet', async () => {
		globalThis.fetch = async () => json([{ name: 'x', fork: true }]);
		await assert.rejects(listRepos('someone'), /only has forks/);
	});

	it('limits the size of an answer', async () => {
		await assert.rejects(readText(new Response('x'.repeat(100)), 10), /larger than 10 bytes/);
		assert.equal(await readText(new Response('x'.repeat(100)), 10, { truncate: true }), 'x'.repeat(10));
		assert.equal(await readText(new Response('short'), 10), 'short');
	});
});

describe('a whole scan', () => {
	const repo = (name) => ({ name, full_name: `someone/${name}`, default_branch: 'main', html_url: `https://github.com/someone/${name}` });
	/** GitHub and npm as one function. `published` lists what npm knows. */
	const world = ({ published = [], readme = 'npm install fresh-widget', readmeStatus = 200, manifest = {}, manifestStatus = 404, pagesStatus = 404, repos = [repo('alpha')] }) => async (input) => {
		const url = String(input);
		if (url.includes('/users/')) return json(repos);
		if (url.endsWith('/package.json')) return json(manifest, { status: manifestStatus });
		if (url.endsWith('/pages')) return json({}, { status: pagesStatus });
		if (url.endsWith('/readme')) return new Response(readme, { status: readmeStatus });
		if (url.includes('/contents/')) return json([{ name: 'docs', type: 'dir' }]);
		if (url.startsWith('https://registry.npmjs.org/')) {
			const known = published.includes(url.split('/').pop());
			return known ? json({ 'dist-tags': { latest: '1.0.0' }, versions: {} }) : json({}, { status: 404 });
		}
		return json({}, { status: 404 });
	};

	it('notices a package published after an earlier scan', async () => {
		globalThis.fetch = world({});
		assert.deepEqual((await runScan({ owner: 'someone' })).repos[0].packages.missing, ['fresh-widget']);
		globalThis.fetch = world({ published: ['fresh-widget'] });
		assert.deepEqual((await runScan({ owner: 'someone' })).repos[0].packages.missing, []);
	});

	it('is partial when a README could not be read, and says so', async () => {
		globalThis.fetch = world({ readmeStatus: 451 });
		const snapshot = await runScan({ owner: 'someone' });
		assert.equal(snapshot.partial, true);
		assert.equal(snapshot.partialReason, 'unreadable');
		assert.equal(status(snapshot.repos[0].checks, 'readme'), 'skip');
		assert.match(partialReasons(snapshot)[0], /1 of 1 repositories could not be read in full/);
		assert.equal(progress.running, false);
	});

	it('is partial when package.json or the Pages address could not be read', async () => {
		const repos = [{ ...repo('alpha'), has_pages: true }];
		for (const [answers, partial] of [[{}, false], [{ manifestStatus: 429 }, true], [{ pagesStatus: 403 }, true]]) {
			globalThis.fetch = world({ repos, readme: '', ...answers });
			const snapshot = await runScan({ owner: 'someone' });
			assert.equal(snapshot.partial, partial, JSON.stringify(answers));
			assert.equal(attention(snapshot).partial, partial);
		}
	});

	it('is partial when GitHub has more repositories than are read', async () => {
		globalThis.fetch = async (url) => (String(url).includes('/users/') ? json(Array.from({ length: 100 }, (unused, index) => repo(`r-${index}`))) : json({}, { status: 404 }));
		await withConfig({ maxRepos: 1000, githubConcurrency: 50 }, async () => {
			const { partial, partialReason, listTruncated } = await runScan({ owner: 'someone' });
			assert.deepEqual({ partial, partialReason, listTruncated }, { partial: true, partialReason: 'list_cap', listTruncated: true });
		});
	});

	it('keeps to FLEET_MAX_REPOS and FLEET_MAX_LINKS_PER_REPO', async () => {
		// Refused before any request is sent, because the addresses are private.
		const readme = [1, 2, 3, 4].map((index) => `[x](http://site-${index}.dev:1/)`).join(' ');
		globalThis.fetch = world({ readme, repos: [repo('alpha'), repo('beta')] });
		const lookups = mock.method(dns, 'lookup', (name, options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }]));
		syncBuiltinESMExports();
		try {
			await withConfig({ maxRepos: 1, maxLinksPerRepo: 2 }, async () => {
				const snapshot = await runScan({ owner: 'someone' });
				assert.equal(snapshot.repos.length, 1);
				assert.equal(snapshot.partialReason, 'repo_cap');
				assert.deepEqual(snapshot.repos[0].links.map((link) => link.state), ['private_address', 'private_address']);
			});
		} finally {
			lookups.mock.restore();
			syncBuiltinESMExports();
		}
	});

	it('keeps only short text from package.json', async () => {
		globalThis.fetch = world({ readme: '', manifestStatus: 200, manifest: { private: true, name: 'n'.repeat(1e5), version: 'v'.repeat(1e5) } });
		const [long] = (await runScan({ owner: 'someone' })).repos;
		assert.equal(long.packageName.length, 214);
		assert.equal(long.packageVersion.length, 214);
		globalThis.fetch = world({ readme: '', manifestStatus: 200, manifest: { name: ['x'], version: { a: 1 } } });
		assert.partialDeepStrictEqual((await runScan({ owner: 'someone' })).repos[0], { packageName: '', packageVersion: '' });
	});

	it('needs an owner', async () => {
		await assert.rejects(runScan(), /FLEET_OWNER/);
	});
});

describe('stored results', () => {
	const snapshot = (owner, score) => ({
		owner,
		generatedAt: new Date().toISOString(),
		repos: [{ name: 'same-name', score }],
		summary: { medianScore: score, averageScore: score, deployments: { healthy: 0, total: 0 }, links: { dead: 0 }, missingPackages: [] }
	});

	it('keeps owners apart, whatever the capitals', async () => {
		await store.save(snapshot('first', 90));
		await store.save(snapshot('second', 10));
		await store.save(snapshot('First', 80));
		assert.deepEqual(store.historyFor('same-name').map((entry) => entry.score), [90, 80]);
		await store.load('second');
		assert.deepEqual(store.historyFor('same-name').map((entry) => entry.score), [10]);
		assert.deepEqual((await readdir(dataDir)).sort(), ['first', 'second']);
	});

	it('keeps what another process saved in between', async () => {
		await store.save(snapshot('shared', 1));
		const file = join(dataDir, 'shared', 'history.json');
		const entries = JSON.parse(await readFile(file, 'utf8'));
		await writeFile(file, JSON.stringify([...entries, { ...entries[0], scores: { 'same-name': 2 } }]));
		await store.save(snapshot('shared', 3));
		assert.deepEqual(store.historyFor('same-name').map((entry) => entry.score), [1, 2, 3]);
	});
});

describe('pages', () => {
	it('escapes everything a repository can put on them', () => {
		const evil = `"'><img src=x onerror=alert(1)>`;
		const site = (state) => ({ url: `https://x.dev/${evil}`, state, status: evil, ms: evil, why: evil, detail: evil });
		const facts = {
			name: evil, description: evil, htmlUrl: evil, language: evil, license: evil, topics: [evil, evil, evil], stars: 1, pushedAt: evil, readmeBytes: 1,
			packageName: evil, packageVersion: evil, scanError: evil, deployments: [site('live'), site(evil)], links: [site('not_found')],
			packages: { checked: [{ name: evil, published: true, latest: evil, role: evil }], missing: [evil], ownPackage: { published: true, latest: evil } }
		};
		const repo = { ...facts, ...scoreRepo(facts) };
		const unnamed = { ...repo, checks: repo.checks.map((check) => ({ ...check, status: 'fail', evidence: evil, fix: evil })) };
		const snapshot = { owner: evil, repos: [repo], summary: summarise([repo]), durationMs: 1, partial: true, partialReason: 'rate_limit', rateLimit: { resetAt: evil }, generatedAt: evil };
		const history = [{ at: evil, score: 1, medianScore: 1 }, { at: evil, score: 2, medianScore: 2 }];
		const progress = { running: true, done: 0, total: 1, current: evil, phase: 'failed', error: evil };
		const pages = {
			dashboard: dashboardPage({ snapshot, history }),
			repo: repoPage({ repo, owner: evil, history }),
			checks: repoPage({ repo: unnamed, owner: evil, history }),
			missing: notFoundPage({ owner: evil, name: evil }),
			docs: docsPage({ owner: evil, snapshot }),
			scanning: scanningPage({ owner: evil, progress, authenticated: false }),
			idle: scanningPage({ owner: evil, progress: { ...progress, running: false }, authenticated: false }),
			badges: repoBadge(repo) + deploymentBadge(repo) + fleetBadge(snapshot)
		};
		for (const [name, html] of Object.entries(pages)) {
			assert.ok(!html.includes('<img src=x'), name);
			assert.ok(!html.includes(`"'>`), name);
		}
	});

	it('does not say "none" on the page of a repository that could not be read', () => {
		const repo = { name: 'x', stars: 0, score: 0, grade: null, checks: [] };
		assert.match(repoPage({ repo, owner: 'someone', history: [] }), /advertises no npm package/);
		assert.doesNotMatch(repoPage({ repo: { ...repo, incomplete: true }, owner: 'someone', history: [] }), /advertises no|carries no/);
	});

	it('prints the weights the scorer uses', () => {
		const html = docsPage({ owner: 'someone', snapshot: null });
		for (const { title, weight } of Object.values(CHECKS)) assert.ok(html.includes(`<td>${title}</td><td class="mono">${weight}</td>`), title);
	});

	it('shows badge Markdown with a full address', () => {
		const html = docsPage({ owner: 'someone', snapshot: null });
		assert.ok(html.includes('![fleet](https://YOUR-CONSOLE/badge/fleet.svg)'));
		assert.ok(html.includes("location.origin+cell.dataset.badge"));
	});

	it('draws the page icon in a real colour', () => {
		const icon = decodeURIComponent(page({ title: '', description: '', body: '', owner: '' }).match(/data:image\/svg\+xml,([^"]+)/)[1]);
		assert.ok(icon.includes('stroke="#4ade80"'));
	});

	it('does not claim that everything was checked', () => {
		const summary = { repos: 0, stars: 0, medianScore: 0, averageScore: 0, deployments: { total: 0, healthy: 0 }, links: { total: 0, dead: 0 }, missingPackages: [] };
		const html = dashboardPage({ snapshot: { owner: 'someone', summary, repos: [], durationMs: 0, partial: true, totalOwned: 9 }, history: [] });
		assert.doesNotMatch(html, /Every (URL|package|advertised)/);
	});
});
