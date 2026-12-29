/**
 * The scan orchestrator.
 *
 * One pass: enumerate the fleet, gather each repository's own claims, probe
 * those claims against the live internet, verify its packages against the npm
 * registry, and score the result. Progress can be read while it runs.
 */

import { config, requireOwner, requireUsableToken } from './config.js';
import { createLimiter, mapPool } from './pool.js';
import { listRepos, fetchReadme, fetchPackageJson, fetchPagesUrl, fetchRootEntries, rateLimit } from './github.js';
import { extractReadmeLinks, deploymentCandidates } from './extract-urls.js';
import { probeUrl } from './probe.js';
import { clearPackageCache, verifyPackages } from './registry.js';
import { scoreRepo, summarise } from './score.js';

/** Live progress for the dashboard's scanning state. */
export const progress = {
	running: false,
	startedAt: null,
	finishedAt: null,
	total: 0,
	done: 0,
	current: '',
	phase: 'idle',
	error: '',
	lastDurationMs: 0
};

/** Shared by all repositories, so the limit holds for the scan as a whole. */
const limited = createLimiter(config.probeConcurrency);

/** The longest name npm allows. A hostile package.json could hold a megabyte. */
const MAX_MANIFEST_VALUE = 214;
const short = (value) => (typeof value === 'string' ? value.slice(0, MAX_MANIFEST_VALUE) : '');

const DOC_DIRS = new Set(['docs', 'doc', 'documentation', 'website', 'site']);

/**
 * Why a snapshot covers less than the whole fleet, in plain sentences.
 *
 * Shared by the CLI and the dashboard so the two can never disagree about the
 * cause. More than one can hold, and then all are reported.
 *
 * @param {object|null} snapshot
 * @returns {string[]} one sentence per reason, empty when the scan was complete
 */
export function partialReasons(snapshot) {
	if (!snapshot?.partial) return [];
	const out = [];
	const scanned = snapshot.summary?.repos ?? 0;
	const owned = snapshot.totalOwned ?? scanned;

	if (snapshot.partialReason === 'rate_limit') {
		const resets = snapshot.rateLimit?.resetAt ? `, which resets at ${snapshot.rateLimit.resetAt}` : '';
		const raise = snapshot.authenticated ? 'Some measurements may be incomplete.' : 'Set GITHUB_TOKEN to raise the budget from 60 to 5000 requests an hour.';
		out.push(`The GitHub request budget ran out during this scan${resets}. ${raise}`);
	}
	if (scanned < owned) {
		out.push(`Only the ${scanned} most-starred of ${owned} repositories were scanned. Raise FLEET_MAX_REPOS to cover the whole fleet.`);
	}
	if (snapshot.listTruncated) {
		out.push('Only the first 1,000 repositories GitHub listed were read, and there may be more.');
	}
	if (snapshot.incompleteRepos) {
		out.push(`${snapshot.incompleteRepos} of ${scanned} repositories could not be read in full. What could not be read was not scored.`);
	}
	if (out.length === 0) out.push(`${scanned} of ${owned} repositories were scanned.`);
	return out;
}

async function gatherRepo(repo) {
	const [readmeText, manifest, entries, pagesUrl] = await Promise.all([
		fetchReadme(repo.fullName),
		fetchPackageJson(repo.fullName, repo.defaultBranch),
		fetchRootEntries(repo.fullName, repo.defaultBranch),
		repo.hasPages ? fetchPagesUrl(repo.fullName) : Promise.resolve('')
	]);

	const readme = readmeText ?? '';
	const links = extractReadmeLinks(readme);
	const candidates = deploymentCandidates({
		repoName: repo.name,
		homepage: repo.homepage,
		pagesUrl,
		manifestHomepage: typeof manifest?.homepage === 'string' ? manifest.homepage : '',
		links
	});

	const candidateUrls = new Set(candidates.map((entry) => entry.url));
	// Check links that are not already covered by a deployment probe.
	const linkTargets = links
		.map((link) => link.url)
		.filter((url) => !candidateUrls.has(url))
		.slice(0, config.maxLinksPerRepo);

	const [deployments, linkResults, packages] = await Promise.all([
		mapPool(candidates, 4, async (candidate) => ({ ...(await limited(() => probeUrl(candidate.url))), why: candidate.why })),
		mapPool(linkTargets, 4, (url) => limited(() => probeUrl(url))),
		verifyPackages({ manifest, readme })
	]);

	return {
		...repo,
		pagesUrl,
		// null marks what GitHub did not let us read. The scorer skips it.
		readmeBytes: readmeText === null ? null : Buffer.byteLength(readme, 'utf8'),
		incomplete: [readmeText, manifest, entries, pagesUrl].includes(null),
		hasDocsDir: entries && entries.some((entry) => entry.type === 'dir' && DOC_DIRS.has(entry.name.toLowerCase())),
		packageName: manifest && short(manifest.name),
		packageVersion: manifest && short(manifest.version),
		deployments,
		links: linkResults,
		packages
	};
}

/**
 * Run one full fleet scan.
 * @returns {Promise<object>} the snapshot
 */
export async function runScan({ owner = config.owner, limit = config.maxRepos } = {}) {
	requireOwner(owner);
	requireUsableToken();
	if (progress.running) throw new Error('a scan is already running');
	clearPackageCache();
	// What the last scan ran into says nothing about this one.
	rateLimit.exhausted = false;

	const startedAt = Date.now();
	Object.assign(progress, {
		running: true,
		startedAt: new Date(startedAt).toISOString(),
		finishedAt: null,
		total: 0,
		done: 0,
		current: '',
		phase: 'enumerating',
		error: ''
	});

	try {
		const { repos: all, truncated } = await listRepos(owner);
		const selected = all.slice(0, limit);
		progress.total = selected.length;
		progress.phase = 'scanning';

		const scanned = await mapPool(selected, config.githubConcurrency, async (repo) => {
			progress.current = repo.name;
			try {
				const gathered = await gatherRepo(repo);
				const { score, grade, checks } = scoreRepo(gathered);
				return { ...gathered, score, grade, checks };
			} catch (error) {
				return { ...repo, score: null, grade: null, checks: [], scanError: String(error?.message || error).slice(0, 200) };
			} finally {
				progress.done += 1;
			}
		});

		// These look the same in the data and need different fixes, so record
		// which one happened.
		const rateLimited = Boolean(rateLimit.exhausted);
		const capped = selected.length < all.length;
		const incompleteRepos = scanned.filter((repo) => repo.incomplete || repo.scanError).length;

		const snapshot = {
			owner,
			generatedAt: new Date().toISOString(),
			durationMs: Date.now() - startedAt,
			partial: rateLimited || capped || truncated || incompleteRepos > 0,
			partialReason: rateLimited ? 'rate_limit' : capped ? 'repo_cap' : truncated ? 'list_cap' : incompleteRepos ? 'unreadable' : '',
			incompleteRepos,
			listTruncated: truncated,
			totalOwned: all.length,
			authenticated: Boolean(config.githubToken),
			rateLimit: { limit: rateLimit.limit, remaining: rateLimit.remaining, resetAt: rateLimit.resetAt },
			summary: summarise(scanned),
			repos: scanned
		};

		progress.lastDurationMs = snapshot.durationMs;
		progress.phase = 'idle';
		return snapshot;
	} catch (error) {
		progress.error = String(error?.message || error);
		progress.phase = 'failed';
		throw error;
	} finally {
		progress.running = false;
		progress.finishedAt = new Date().toISOString();
		progress.current = '';
	}
}
