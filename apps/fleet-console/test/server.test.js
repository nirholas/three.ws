/** The HTTP routes, on a real socket over a snapshot on disk. Only the probe results are made up. */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

// config.js snapshots the environment at import time, so the data directory has
// to be pointed at a scratch path before anything in the service is loaded.
const dataDir = await mkdtemp(join(tmpdir(), 'fleet-console-test-'));
process.env.FLEET_DATA_DIR = dataDir;
process.env.FLEET_SCAN_ON_BOOT = 'false';
process.env.FLEET_SCAN_INTERVAL_MS = '0';
process.env.FLEET_OWNER = 'test-owner';
delete process.env.FLEET_SCAN_TOKEN;

const store = await import('../src/store.js');
const { handler } = await import('../src/server.js');
const { scoreRepo, summarise } = await import('../src/score.js');
const { partialReasons } = await import('../src/scan.js');

const probe = (url, state) => ({
	url,
	state,
	status: state === 'live' ? 200 : state === 'not_found' ? 404 : null,
	ms: 21,
	finalUrl: url,
	redirected: false,
	detail: ''
});

/** Two repositories built by the service's own scorer, one healthy and one not. */
function buildSnapshot() {
	const gathered = [
		{
			name: 'healthy-widget',
			fullName: 'test-owner/healthy-widget',
			description: 'A widget that keeps its promises',
			htmlUrl: 'https://github.com/test-owner/healthy-widget',
			stars: 42,
			language: 'JavaScript',
			topics: ['widget', 'cli', 'node'],
			license: 'MIT',
			pushedAt: new Date(Date.now() - 3 * 86400000).toISOString(),
			readmeBytes: 5200,
			hasDocsDir: true,
			packageVersion: '1.4.0',
			deployments: [probe('https://healthy-widget.example.dev/', 'live')],
			links: [probe('https://spec.example.org/v1', 'live')],
			packages: {
				checked: [{ name: 'healthy-widget', published: true, latest: '1.4.0', deprecated: false, role: 'manifest' }],
				missing: [],
				ownPackage: { name: 'healthy-widget', published: true, latest: '1.4.0' }
			}
		},
		{
			name: 'broken-widget',
			fullName: 'test-owner/broken-widget',
			description: '',
			htmlUrl: 'https://github.com/test-owner/broken-widget',
			stars: 7,
			language: 'TypeScript',
			topics: [],
			license: '',
			pushedAt: new Date(Date.now() - 800 * 86400000).toISOString(),
			readmeBytes: 220,
			hasDocsDir: false,
			packageVersion: '0.1.0',
			deployments: [probe('https://broken-widget.example.dev/', 'not_found')],
			links: [probe('https://gone.example.dev/', 'dns_failure')],
			packages: {
				checked: [{ name: 'broken-widget', published: false, latest: '', deprecated: false, role: 'manifest' }],
				missing: ['broken-widget'],
				ownPackage: { name: 'broken-widget', published: false, latest: '' }
			}
		}
	];

	const repos = gathered.map((repo) => ({ ...repo, ...scoreRepo(repo) }));
	return {
		owner: 'test-owner',
		generatedAt: new Date().toISOString(),
		durationMs: 4200,
		partial: true,
		partialReason: 'repo_cap',
		totalOwned: 9,
		authenticated: true,
		rateLimit: { limit: 5000, remaining: 4900, resetAt: new Date(Date.now() + 600000).toISOString() },
		summary: summarise(repos),
		repos
	};
}

let base = '';
let server = null;

const get = (path, init) => fetch(`${base}${path}`, init);

before(async () => {
	await store.load('test-owner');
	server = createServer((req, res) => {
		handler(req, res).catch(() => {
			if (!res.headersSent) res.writeHead(500);
			res.end();
		});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
	if (server) await new Promise((resolve) => server.close(resolve));
	await rm(dataDir, { recursive: true, force: true });
});

describe('before the first scan', () => {
	it('is alive and says so, without claiming to have data', async () => {
		const res = await get('/healthz');
		assert.equal(res.status, 200);
		assert.partialDeepStrictEqual(await res.json(), { ok: true, hasSnapshot: false, owner: 'test-owner' });
	});

	it('serves the scanning state rather than an empty dashboard', async () => {
		const res = await get('/');
		assert.equal(res.status, 200);
		assert.ok(res.headers.get('content-type').includes('text/html'));
		const body = await res.text();
		assert.ok(body.includes('<!doctype html>'));
		assert.ok(body.toLowerCase().includes('scan'));
	});

	it('tells an API client there is nothing to read yet instead of returning an empty fleet', async () => {
		for (const path of ['/api/fleet', '/api/attention']) {
			const res = await get(path);
			assert.equal(res.status, 503, path);
			assert.ok((await res.json()).error);
		}
	});

	it('renders a badge that admits it has no measurement', async () => {
		const res = await get('/badge/fleet.svg');
		assert.equal(res.status, 200);
		assert.ok(res.headers.get('content-type').includes('image/svg+xml'));
		assert.ok((await res.text()).includes('not scanned'));
	});
});

describe('a stored snapshot, served', () => {
	before(async () => {
		await store.save(buildSnapshot());
	});

	it('persists the snapshot to disk and reloads it, so a restart is not an outage', async () => {
		const reloaded = await store.load('test-owner');
		assert.equal(reloaded.owner, 'test-owner');
		assert.equal(reloaded.repos.length, 2);
		assert.equal(store.findRepo('HEALTHY-WIDGET').name, 'healthy-widget');
	});

	it('reports the whole fleet in slim form, and the full measurements on request', async () => {
		const slimRes = await get('/api/fleet');
		assert.equal(slimRes.status, 200);
		const slimBody = await slimRes.json();
		assert.equal(slimBody.summary.repos, 2);
		assert.deepEqual(slimBody.repos.map((repo) => repo.name).sort(), ['broken-widget', 'healthy-widget']);
		assert.equal(slimBody.repos[0].checks, undefined);

		const fullBody = await (await get('/api/fleet?full=1')).json();
		assert.equal(fullBody.repos.every((repo) => Array.isArray(repo.checks) && repo.checks.length > 0), true);
	});

	it('ranks what is broken worst first, and says that the scan was partial', async () => {
		const res = await get('/api/attention');
		assert.equal(res.status, 200);
		const report = await res.json();
		assert.ok(report.count > 0);
		assert.equal(report.partial, true);
		assert.match(report.partialDetail[0], /FLEET_MAX_REPOS/);
		assert.equal(report.items[0].severity, 'high');
		assert.ok(report.items.map((item) => item.kind).includes('deployment_down'));
		assert.ok(report.items.map((item) => item.kind).includes('package_unpublished'));
		assert.equal(report.items.every((item) => item.repo && item.target), true);
	});

	it('serves one repository with its history, and 404s a name it never scanned', async () => {
		const res = await get('/api/repo/broken-widget');
		assert.equal(res.status, 200);
		const repo = await res.json();
		assert.ok(repo.score < 60);
		assert.equal(repo.checks.find((check) => check.id === 'packages').status, 'fail');
		assert.partialDeepStrictEqual(repo.history.at(-1), { score: repo.score });

		assert.equal((await get('/api/repo/never-existed')).status, 404);
	});

	it('renders the dashboard with every repository on it', async () => {
		const res = await get('/');
		assert.equal(res.status, 200);
		const body = await res.text();
		assert.ok(body.includes('healthy-widget'));
		assert.ok(body.includes('broken-widget'));
		assert.ok(body.includes('test-owner'));
	});

	it('names the real reason a scan was partial instead of blaming the rate limit', async () => {
		const body = await (await get('/')).text();
		assert.ok(body.includes('Partial scan.'));
		assert.ok(body.includes('FLEET_MAX_REPOS'));
		assert.ok(!body.includes('rate-limit budget'));
	});

	it('renders a repository page, and a 404 page for one that was never scanned', async () => {
		const res = await get('/r/healthy-widget');
		assert.equal(res.status, 200);
		const body = await res.text();
		assert.ok(body.includes('healthy-widget.example.dev'));
		assert.ok(res.headers.get('content-type').includes('text/html'));

		const missing = await get('/r/never-existed');
		assert.equal(missing.status, 404);
		assert.ok((await missing.text()).includes('never-existed'));
	});

	it('explains the scoring model on its own docs page', async () => {
		const res = await get('/docs');
		assert.equal(res.status, 200);
		assert.ok((await res.text()).includes('<!doctype html>'));
	});

	it('serves fleet, repository and deployment badges as cacheable SVG', async () => {
		for (const path of ['/badge/fleet.svg', '/badge/healthy-widget.svg', '/badge/broken-widget/deployment.svg']) {
			const res = await get(path);
			assert.equal(res.status, 200, path);
			assert.ok(res.headers.get('content-type').includes('image/svg+xml'), path);
			assert.ok(res.headers.get('cache-control').includes('max-age'), path);
			const body = await res.text();
			assert.equal(body.startsWith('<svg'), true, path);
			assert.equal(body.trim().endsWith('</svg>'), true, path);
		}
		assert.ok((await (await get('/badge/broken-widget/deployment.svg')).text()).includes('0/1 live'));
	});

	it('reports scan progress on a pollable endpoint that is never cached', async () => {
		const res = await get('/api/status');
		assert.ok(res.headers.get('cache-control').includes('max-age=0'));
		const body = await res.json();
		assert.partialDeepStrictEqual(body, { hasSnapshot: true, owner: 'test-owner' });
		assert.equal(body.progress.running, false);
	});

	it('refuses on-demand scans while no scan token is configured, and rejects the wrong method', async () => {
		assert.equal((await get('/api/scan', { method: 'POST' })).status, 403);
		assert.equal((await get('/api/scan')).status, 405);
	});

	it('answers an unknown path with a 404 page rather than a stack trace', async () => {
		const res = await get('/not/a/route');
		assert.equal(res.status, 404);
		assert.ok((await res.text()).includes('<!doctype html>'));
	});

	it('allows a browser on another origin to read the JSON surfaces', async () => {
		assert.equal((await get('/api/fleet')).headers.get('access-control-allow-origin'), '*');
	});
});

describe('why a scan covered less than the fleet', () => {
	const snapshot = (overrides) => ({
		partial: true,
		authenticated: true,
		summary: { repos: 6 },
		totalOwned: 189,
		rateLimit: { resetAt: '2030-08-11T06:00:00.000Z' },
		...overrides
	});

	it('says nothing at all about a complete scan', () => {
		assert.deepEqual(partialReasons({ partial: false, summary: { repos: 9 }, totalOwned: 9 }), []);
		assert.deepEqual(partialReasons(null), []);
	});

	it('blames the repository cap, not GitHub, when the cap is what stopped the scan', () => {
		const [reason, ...rest] = partialReasons(snapshot({ partialReason: 'repo_cap' }));
		assert.deepEqual(rest, []);
		assert.ok(reason.includes('FLEET_MAX_REPOS'));
		assert.ok(reason.includes('6 most-starred of 189'));
		assert.doesNotMatch(reason, /rate|budget/i);
	});

	it('blames the request budget when that is what ran out', () => {
		const reasons = partialReasons(snapshot({ partialReason: 'rate_limit', totalOwned: 6 }));
		assert.equal(reasons.length, 1);
		assert.ok(reasons[0].includes('request budget ran out'));
		assert.ok(reasons[0].includes('2030-08-11T06:00:00.000Z'));
	});

	it('points an unauthenticated operator at the token that would fix it', () => {
		const [reason] = partialReasons(snapshot({ partialReason: 'rate_limit', authenticated: false, totalOwned: 6 }));
		assert.ok(reason.includes('GITHUB_TOKEN'));
	});

	it('still explains a partial scan that has no recorded reason', () => {
		const reasons = partialReasons(snapshot({ totalOwned: 6 }));
		assert.deepEqual(reasons, ['6 of 6 repositories were scanned.']);
	});

	it('reports both causes when both applied, so half a fix is not mistaken for a whole one', () => {
		const reasons = partialReasons(snapshot({ partialReason: 'rate_limit' }));
		assert.equal(reasons.length, 2);
		assert.ok(reasons[0].includes('request budget'));
		assert.ok(reasons[1].includes('FLEET_MAX_REPOS'));
	});
});
