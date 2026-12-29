/**
 * Runtime configuration. Every value comes from the environment, read once at
 * import time.
 */

import { homedir } from 'node:os';
import { join } from 'node:path';

const int = (raw, fallback) => {
	const n = Number.parseInt(raw ?? '', 10);
	return Number.isFinite(n) && n > 0 ? n : fallback;
};

/** Longest delay a Node timer accepts. Anything above it fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** Like `int`, but 0 is a real answer: it turns the timer off. */
const interval = (raw, fallback) => {
	const n = Number.parseInt(raw ?? '', 10);
	return Number.isFinite(n) && n >= 0 ? Math.min(n, MAX_TIMER_MS) : fallback;
};

const bool = (raw, fallback) => {
	if (raw === undefined || raw === '') return fallback;
	return raw === '1' || raw.toLowerCase() === 'true';
};

export const config = {
	/** GitHub user or organisation to scan. There is no default. */
	owner: process.env.FLEET_OWNER || '',
	/** Optional token. Without one GitHub allows 60 requests an hour. */
	githubToken: process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim() || '',
	/** Where results are kept, one folder per owner. */
	dataDir: process.env.FLEET_DATA_DIR || join(homedir(), '.fleet-console'),
	/** The dashboard has no login, so it is only reachable from this machine by default. */
	host: process.env.HOST || '127.0.0.1',
	port: int(process.env.PORT, 8080),

	/** Repositories per scan, highest star count first. */
	maxRepos: int(process.env.FLEET_MAX_REPOS, 400),
	includeForks: bool(process.env.FLEET_INCLUDE_FORKS, false),
	includeArchived: bool(process.env.FLEET_INCLUDE_ARCHIVED, false),

	/** Repositories scanned at once. Each one makes up to four GitHub requests. */
	githubConcurrency: int(process.env.FLEET_GITHUB_CONCURRENCY, 6),
	/** Requests to other people's sites at once, across the whole scan. */
	probeConcurrency: int(process.env.FLEET_PROBE_CONCURRENCY, 12),
	probeTimeoutMs: int(process.env.FLEET_PROBE_TIMEOUT_MS, 10000),
	/** Ordinary README links checked per repository. */
	maxLinksPerRepo: int(process.env.FLEET_MAX_LINKS_PER_REPO, 12),

	/** Time between automatic scans. 0 turns them off. */
	scanIntervalMs: interval(process.env.FLEET_SCAN_INTERVAL_MS, 6 * 60 * 60 * 1000),
	/** Scan when the server starts and no earlier result was found on disk. */
	scanOnBoot: bool(process.env.FLEET_SCAN_ON_BOOT, true),
	/** Secret required by POST /api/scan. Empty means the endpoint is off. */
	scanToken: process.env.FLEET_SCAN_TOKEN || '',
	/** Past scans kept for the trend lines. */
	historyLimit: int(process.env.FLEET_HISTORY_LIMIT, 60),

	userAgent: 'fleet-console/1.0'
};

/**
 * Return `owner` if it can be a GitHub login. It becomes part of a file path
 * and of API addresses, so nothing else is let through.
 */
export function requireOwner(owner) {
	if (!owner) throw new Error('No owner to scan. Set FLEET_OWNER to a GitHub user or organisation.');
	if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(owner)) throw new Error('FLEET_OWNER is not a valid GitHub user or organisation name.');
	return owner;
}

/**
 * Refuse a token that cannot be sent as a header. `fetch` would refuse it too,
 * with a message that repeats the token.
 */
export function requireUsableToken(token = config.githubToken) {
	if (/[^\x21-\x7e]/.test(token)) throw new Error('GITHUB_TOKEN or GH_TOKEN contains a space, a line break or another character no token has.');
}

export const __testables = { interval, MAX_TIMER_MS };
