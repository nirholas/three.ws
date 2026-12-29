#!/usr/bin/env node
/**
 * Fleet Console HTTP server.
 *
 * Routes:
 *   GET  /                    the dashboard, or the scanning state before the first snapshot
 *   GET  /r/:repo             one repository with every measurement behind its score
 *   GET  /docs                how the score is computed and how to embed a badge
 *   GET  /api/fleet           every repository in short form; ?full=1 for all measurements
 *   GET  /api/repo/:repo      one repository
 *   GET  /api/status          scan progress, safe to poll
 *   GET  /api/attention       only what is broken, ranked, for automation
 *   POST /api/scan            trigger a scan (requires FLEET_SCAN_TOKEN)
 *   GET  /badge/fleet.svg     fleet median badge
 *   GET  /badge/:repo.svg     per-repository health badge
 *   GET  /badge/:repo/deployment.svg
 *   GET  /healthz             liveness
 */

import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config, requireOwner, requireUsableToken } from './config.js';
import { runScan, progress } from './scan.js';
import { attention, slim } from './report.js';
import * as store from './store.js';
import { dashboardPage, scanningPage } from './views/dashboard.js';
import { repoPage, notFoundPage } from './views/repo.js';
import { docsPage } from './views/docs.js';
import { repoBadge, deploymentBadge, fleetBadge } from './badge.js';

// Constant-time token check: hashing both sides first gives equal-length
// buffers, so neither the content nor the length leaks through timing.
const digest = (value) => createHash('sha256').update(String(value)).digest();
const tokenMatches = (supplied, expected) => Boolean(supplied) && timingSafeEqual(digest(supplied), digest(expected));

const send = (res, status, body, headers = {}) => {
	res.writeHead(status, {
		'content-length': Buffer.byteLength(body),
		'x-content-type-options': 'nosniff',
		'referrer-policy': 'no-referrer',
		...headers
	});
	res.end(body);
};

const html = (res, status, body) => send(res, status, body, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' });

const json = (res, status, value, { maxAge = 60 } = {}) =>
	send(res, status, JSON.stringify(value, null, 2), {
		'content-type': 'application/json; charset=utf-8',
		'cache-control': `public, max-age=${maxAge}`,
		'access-control-allow-origin': '*'
	});

const svg = (res, body) =>
	send(res, 200, body, {
		'content-type': 'image/svg+xml; charset=utf-8',
		// READMEs load badges through GitHub's image proxy, which honours this.
		'cache-control': 'public, max-age=900, s-maxage=900',
		'access-control-allow-origin': '*'
	});

async function triggerScan(reason) {
	if (progress.running) return;
	try {
		const snapshot = await runScan();
		await store.save(snapshot);
		console.log(`[scan] ${reason}: ${snapshot.repos.length} repos in ${(snapshot.durationMs / 1000).toFixed(1)}s, median ${snapshot.summary.medianScore}`);
	} catch (error) {
		console.error(`[scan] ${reason} failed:`, error?.message || error);
	}
}

/** Split a request into path and query, with the path decoded. Null when it is malformed. */
const parseTarget = (target) => {
	try {
		const url = new URL(target, 'http://localhost');
		return { path: decodeURIComponent(url.pathname).replace(/(?<!\/)\/+$/, '') || '/', query: url.searchParams };
	} catch {
		return null;
	}
};

const handler = async (req, res) => {
	const target = parseTarget(req.url);
	if (!target) return json(res, 400, { error: 'malformed address' }, { maxAge: 0 });
	const { path, query } = target;
	const snapshot = store.getSnapshot();

	if (path === '/healthz') {
		return json(res, 200, { ok: true, hasSnapshot: Boolean(snapshot), scanning: progress.running, owner: config.owner }, { maxAge: 0 });
	}

	if (path === '/api/status') {
		return json(res, 200, { hasSnapshot: Boolean(snapshot), generatedAt: snapshot?.generatedAt || null, progress, owner: config.owner, authenticated: Boolean(config.githubToken) }, { maxAge: 0 });
	}

	if (path === '/api/scan') {
		if (req.method !== 'POST') return json(res, 405, { error: 'use POST' }, { maxAge: 0 });
		if (!config.scanToken) return json(res, 403, { error: 'FLEET_SCAN_TOKEN is not configured, so on-demand scans are disabled' }, { maxAge: 0 });
		const supplied = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
		if (!tokenMatches(supplied, config.scanToken)) return json(res, 401, { error: 'bad token' }, { maxAge: 0 });
		if (progress.running) return json(res, 409, { error: 'a scan is already running', progress }, { maxAge: 0 });
		triggerScan('on demand');
		return json(res, 202, { started: true, progress }, { maxAge: 0 });
	}

	if (path === '/badge/fleet.svg') return svg(res, fleetBadge(snapshot));

	const deploymentBadgeMatch = path.match(/^\/badge\/([^/]+)\/deployment\.svg$/);
	if (deploymentBadgeMatch) return svg(res, deploymentBadge(store.findRepo(deploymentBadgeMatch[1])));

	const badgeMatch = path.match(/^\/badge\/(.+)\.svg$/);
	if (badgeMatch) return svg(res, repoBadge(store.findRepo(badgeMatch[1])));

	if (path === '/api/fleet') {
		if (!snapshot) return json(res, 503, { error: 'no snapshot yet', progress }, { maxAge: 0 });
		const full = query.get('full') === '1';
		return json(res, 200, full ? snapshot : { ...snapshot, repos: snapshot.repos.map(slim) });
	}

	if (path === '/api/attention') {
		if (!snapshot) return json(res, 503, { error: 'no snapshot yet', progress }, { maxAge: 0 });
		return json(res, 200, attention(snapshot));
	}

	const apiRepo = path.match(/^\/api\/repo\/(.+)$/);
	if (apiRepo) {
		const repo = store.findRepo(apiRepo[1]);
		if (!repo) return json(res, 404, { error: 'no such repository in the current snapshot' }, { maxAge: 0 });
		return json(res, 200, { ...repo, history: store.historyFor(repo.name) });
	}

	if (path === '/docs') return html(res, 200, docsPage({ owner: config.owner, snapshot }));

	const repoPath = path.match(/^\/r\/(.+)$/);
	if (repoPath) {
		const name = repoPath[1];
		const repo = store.findRepo(name);
		if (!repo) return html(res, 404, notFoundPage({ owner: config.owner, name }));
		return html(res, 200, repoPage({ repo, owner: config.owner, history: store.historyFor(repo.name) }));
	}

	if (path === '/') {
		if (!snapshot) return html(res, 200, scanningPage({ owner: config.owner, progress, authenticated: Boolean(config.githubToken) }));
		return html(res, 200, dashboardPage({ snapshot, history: store.getHistory() }));
	}

	return html(res, 404, notFoundPage({ owner: config.owner, name: path.slice(1) }));
};

async function main() {
	requireUsableToken();
	await store.load(requireOwner(config.owner));

	const server = createServer((req, res) => {
		handler(req, res).catch((error) => {
			console.error('[request]', req.method, req.url.split('?')[0], error?.message || error);
			if (!res.headersSent) json(res, 500, { error: 'internal error' }, { maxAge: 0 });
			else res.end();
		});
	});

	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(config.port, config.host, () => {
			server.off('error', reject);
			resolve();
		});
	});
	console.log(`[fleet-console] http://${config.host}:${server.address().port} for owner ${config.owner}${config.githubToken ? '' : ' (unauthenticated GitHub access)'}`);

	if (config.scanOnBoot && !store.getSnapshot()) triggerScan('boot');
	if (config.scanIntervalMs > 0) {
		setInterval(() => triggerScan('scheduled'), config.scanIntervalMs).unref?.();
	}

	for (const signal of ['SIGTERM', 'SIGINT']) {
		process.on(signal, () => {
			console.log(`[fleet-console] ${signal}, closing`);
			server.close(() => process.exit(0));
			setTimeout(() => process.exit(0), 8000).unref();
		});
	}
}

// Compared as real paths, so spaces and symlinks in the path do not matter.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((error) => {
		console.error('[fleet-console] failed to start:', error?.message || error);
		process.exit(1);
	});
}

export { handler };
