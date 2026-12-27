// What this deployment calls itself: its environment and the commit it runs.
//
// Production runs on the Oracle server behind the Cloudflare Tunnel
// (docs/ops/oracle-production.md) with NODE_ENV=production. Nothing sets the
// variables Vercel used to inject (VERCEL_ENV, VERCEL_GIT_COMMIT_SHA,
// VERCEL_REGION), so code that read them labeled the live site `development`
// and its release `dev`. Every label of that kind comes from here instead.
//
// The release is the commit the build stamped into dist/build-info.json
// (scripts/write-build-info.mjs, run by deploy/oracle/up.sh as build:info),
// read once per process. COMMIT_SHA is the fallback for a run without a build.

import { readFileSync } from 'node:fs';
import path from 'node:path';

/** 'production' when NODE_ENV says so; any other NODE_ENV as given; else 'development'. */
export function deploymentEnvironment(source = process.env) {
	const value = String(source?.NODE_ENV ?? '').trim();
	return value || 'development';
}

let cachedCommit;

/**
 * The full commit SHA this process runs, or null when nothing names one.
 * `root` and `env` exist for tests; callers pass nothing.
 */
export function releaseCommit({ root = process.cwd(), env = process.env } = {}) {
	const useCache = arguments.length === 0;
	if (useCache && cachedCommit !== undefined) return cachedCommit;
	let commit = null;
	try {
		const info = JSON.parse(readFileSync(path.join(root, 'dist/build-info.json'), 'utf8'));
		if (typeof info?.commit === 'string' && info.commit && info.commit !== 'unknown') commit = info.commit;
	} catch {
		/* no stamp: a dev server or a test run */
	}
	if (!commit) {
		const fromEnv = String(env?.COMMIT_SHA ?? '').trim();
		commit = fromEnv || null;
	}
	if (useCache) cachedCommit = commit;
	return commit;
}

/** Test hook: forget the cached release. */
export function resetRuntimeInfoCache() {
	cachedCommit = undefined;
}
