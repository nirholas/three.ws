// What this deployment calls itself: its environment and its release.
//
// Production runs on the Oracle server (NODE_ENV=production, no VERCEL_*
// variable at all; checked in the live container on 2026-12-27). Code that
// still read Vercel's variables reported the live site as `development` and
// its release as `dev`:
//   - every ops alert email and ops_alerts row was stamped [three.ws development]
//     (alerts.js: process.env.VERCEL_ENV || 'development')
//   - GET /api/healthz answered "version": "dev"
//     (process.env.VERCEL_GIT_COMMIT_SHA || npm_package_version || 'dev', and
//     the container starts with plain `node`, so neither is set)
//   - Sentry and Axiom would label production events `development` with no
//     release the moment they are configured.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deploymentEnvironment, releaseCommit, resetRuntimeInfoCache } from '../api/_lib/runtime-info.js';
import { createOpsAlerter } from '../api/_lib/alerts.js';

const SHA = '50b5d875c3cb9ab2910b68ae89f3324b06620a0a';

function buildRoot(info) {
	const root = mkdtempSync(path.join(tmpdir(), 'runtime-info-'));
	mkdirSync(path.join(root, 'dist'));
	if (info) writeFileSync(path.join(root, 'dist/build-info.json'), JSON.stringify(info));
	return root;
}

afterEach(() => {
	resetRuntimeInfoCache();
	vi.unstubAllEnvs();
});

describe('deploymentEnvironment', () => {
	it('is production when NODE_ENV says so, with no Vercel variable anywhere', () => {
		expect(deploymentEnvironment({ NODE_ENV: 'production' })).toBe('production');
	});

	it('ignores VERCEL_ENV: the platform no longer runs on Vercel', () => {
		expect(deploymentEnvironment({ VERCEL_ENV: 'production' })).toBe('development');
		expect(deploymentEnvironment({ NODE_ENV: 'production', VERCEL_ENV: 'preview' })).toBe('production');
	});

	it('passes any other NODE_ENV through and defaults to development', () => {
		expect(deploymentEnvironment({ NODE_ENV: 'test' })).toBe('test');
		expect(deploymentEnvironment({})).toBe('development');
	});
});

describe('releaseCommit', () => {
	it('reads the commit the build stamped into dist/build-info.json', () => {
		expect(releaseCommit({ root: buildRoot({ commit: SHA, commitShort: SHA.slice(0, 9) }) })).toBe(SHA);
	});

	it('falls back to COMMIT_SHA, never to a Vercel variable', () => {
		const root = buildRoot(null);
		expect(releaseCommit({ root, env: { COMMIT_SHA: SHA } })).toBe(SHA);
		expect(releaseCommit({ root, env: { VERCEL_GIT_COMMIT_SHA: SHA } })).toBeNull();
	});

	it('treats an unknown stamp as no release', () => {
		expect(releaseCommit({ root: buildRoot({ commit: 'unknown' }), env: {} })).toBeNull();
	});
});

describe('ops alerts carry the real environment', () => {
	it('stamps a production alert "production" when only NODE_ENV is set', async () => {
		vi.stubEnv('NODE_ENV', 'production');
		vi.stubEnv('VERCEL_ENV', '');
		const rows = [];
		const alerter = createOpsAlerter({
			transports: {},
			cache: { get: async () => null, set: async () => {} },
			persist: async (row) => rows.push(row),
		});
		await alerter.send('lane down', 'detail', { severity: 'info' });
		expect(rows[0].environment).toBe('production');
	});
});
