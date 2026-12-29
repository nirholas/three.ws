/**
 * Minimal GitHub REST client.
 *
 * Two things it does that a generic client does not:
 *   1. It caches by ETag, so a rescan of an unchanged repository costs a 304,
 *      which is free of rate-limit budget when a token is set.
 *   2. It tells "not there" apart from "could not be read", so a scan that ran
 *      out of budget never reports a repository as broken.
 */

import { config } from './config.js';
import { readText, requestTimeout } from './http.js';
import { sleep } from './pool.js';

const API = 'https://api.github.com';

const MAX_JSON_BYTES = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
/** Only this much of a README is read. */
const MAX_README_BYTES = 512 * 1024;

const etagCache = new Map();

export const rateLimit = {
	limit: null,
	remaining: null,
	resetAt: null,
	exhausted: false
};

const readRateLimit = (headers) => {
	const limit = Number.parseInt(headers.get('x-ratelimit-limit') ?? '', 10);
	const remaining = Number.parseInt(headers.get('x-ratelimit-remaining') ?? '', 10);
	const reset = Number.parseInt(headers.get('x-ratelimit-reset') ?? '', 10);
	if (Number.isFinite(limit)) rateLimit.limit = limit;
	if (Number.isFinite(remaining)) {
		rateLimit.remaining = remaining;
		rateLimit.exhausted = remaining <= 0;
	}
	if (Number.isFinite(reset)) rateLimit.resetAt = new Date(reset * 1000).toISOString();
};

const headers = (extra = {}) => {
	const base = {
		accept: 'application/vnd.github+json',
		'x-github-api-version': '2022-11-28',
		'user-agent': config.userAgent,
		...extra
	};
	if (config.githubToken) base.authorization = `Bearer ${config.githubToken}`;
	return base;
};

/**
 * GET a GitHub API path. Returns `{ status, data }`, with status 0 when GitHub
 * could not be reached. Never throws: a 404 is data, not an exception.
 * `raw` asks for a file as text instead of JSON.
 */
export async function ghGet(path, { raw = false, attempts = 3 } = {}) {
	const url = `${API}${path}`;
	const cached = etagCache.get(url);
	const extra = {};
	if (raw) extra.accept = 'application/vnd.github.raw';
	if (cached?.etag) extra['if-none-match'] = cached.etag;

	let lastError = null;
	for (let attempt = 1; attempt <= attempts; attempt++) {
		try {
			const res = await fetch(url, { headers: headers(extra), signal: requestTimeout() });
			readRateLimit(res.headers);

			if (res.status === 304 && cached) return { status: 200, data: cached.data };

			if (res.status >= 500 && attempt < attempts) {
				await sleep(400 * attempt);
				continue;
			}
			if (!res.ok) return { status: res.status, data: null };

			const data = raw ? await readText(res, MAX_README_BYTES, { truncate: true }) : JSON.parse(await readText(res, MAX_JSON_BYTES));
			const etag = res.headers.get('etag');
			if (etag) etagCache.set(url, { etag, data });
			return { status: res.status, data };
		} catch (error) {
			lastError = error;
			if (attempt < attempts) await sleep(400 * attempt);
		}
	}
	return { status: 0, data: null, error: String(lastError?.message || lastError) };
}

/** GitHub lists 100 repositories a page. */
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

/**
 * The public repositories of `owner`, highest star count first, without forks
 * and archived ones unless the settings include them. `truncated` is set when
 * GitHub may have more than were read.
 *
 * Failures are thrown. An empty list would read as "nothing is broken" when
 * the truth is that nothing could be seen.
 * @returns {Promise<{repos: object[], truncated: boolean}>}
 */
export async function listRepos(owner) {
	const out = [];
	let truncated = true;
	for (let page = 1; page <= MAX_PAGES; page++) {
		const { status, data, error } = await ghGet(`/users/${encodeURIComponent(owner)}/repos?per_page=${PAGE_SIZE}&page=${page}&sort=updated`);
		if (status === 401) throw new Error('GitHub rejected the credentials (401). GITHUB_TOKEN is wrong, expired or revoked.');
		if (status === 404) throw new Error(`GitHub has no user or organisation called "${owner}" (404). Check FLEET_OWNER.`);
		if (status === 403 || status === 429) {
			const resets = rateLimit.resetAt ? `, resets at ${rateLimit.resetAt}` : '';
			const raise = config.githubToken ? '' : ' Set GITHUB_TOKEN to raise the budget from 60 to 5000 requests an hour.';
			throw new Error(rateLimit.exhausted || status === 429 ? `GitHub rate limit reached${resets}.${raise}` : `GitHub refused to list repositories for "${owner}" (403).`);
		}
		if (status === 0) throw new Error(`Could not reach the GitHub API: ${error || 'network failure'}`);
		if (status !== 200) throw new Error(`GitHub responded ${status} while listing repositories for "${owner}".`);
		if (Array.isArray(data)) out.push(...data);
		if (!Array.isArray(data) || data.length < PAGE_SIZE) {
			truncated = false;
			break;
		}
	}
	if (out.length === 0) throw new Error(`"${owner}" has no public repositories the console can see.`);
	const wanted = out.filter((repo) => (config.includeForks || !repo.fork) && (config.includeArchived || !repo.archived));
	if (wanted.length === 0) throw new Error(`"${owner}" only has forks or archived repositories. Set FLEET_INCLUDE_FORKS or FLEET_INCLUDE_ARCHIVED to scan them.`);
	const repos = wanted
		.map((repo) => ({
			name: repo.name,
			fullName: repo.full_name,
			description: repo.description || '',
			homepage: (repo.homepage || '').trim(),
			stars: repo.stargazers_count || 0,
			forks: repo.forks_count || 0,
			openIssues: repo.open_issues_count || 0,
			language: repo.language || '',
			topics: Array.isArray(repo.topics) ? repo.topics : [],
			license: repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' ? repo.license.spdx_id : '',
			private: Boolean(repo.private),
			hasPages: Boolean(repo.has_pages),
			defaultBranch: repo.default_branch || 'main',
			pushedAt: repo.pushed_at || null,
			createdAt: repo.created_at || null,
			sizeKb: repo.size || 0,
			htmlUrl: repo.html_url
		}))
		.sort((a, b) => b.stars - a.stars || a.name.localeCompare(b.name));
	return { repos, truncated };
}

/** README text, '' when the repository has none, or null when it could not be read. */
export async function fetchReadme(fullName) {
	const { status, data } = await ghGet(`/repos/${fullName}/readme`, { raw: true });
	if (status === 404) return '';
	return status === 200 ? data : null;
}

const parseManifest = (text) => {
	try {
		const value = JSON.parse(text);
		return value && typeof value === 'object' ? value : {};
	} catch {
		return {};
	}
};

/** Parsed root package.json, {} when there is no usable one, or null when it could not be read. */
export async function fetchPackageJson(fullName, branch) {
	const ref = branch.split('/').map(encodeURIComponent).join('/');
	try {
		const res = await fetch(`https://raw.githubusercontent.com/${fullName}/${ref}/package.json`, {
			headers: { 'user-agent': config.userAgent },
			signal: requestTimeout()
		});
		if (res.status === 404) return {};
		if (!res.ok) return null;
		return parseManifest(await readText(res, MAX_MANIFEST_BYTES));
	} catch {
		return null;
	}
}

/** The published GitHub Pages URL, '' when GitHub shows none, or null when it could not be read. */
export async function fetchPagesUrl(fullName) {
	const { status, data } = await ghGet(`/repos/${fullName}/pages`);
	if (status === 404) return '';
	return status === 200 ? data?.html_url || '' : null;
}

/** Top-level files and folders, or null when they could not be read. */
export async function fetchRootEntries(fullName, branch) {
	const { status, data } = await ghGet(`/repos/${fullName}/contents/?ref=${encodeURIComponent(branch)}`);
	if (status === 404) return [];
	if (status !== 200 || !Array.isArray(data)) return null;
	return data.map((entry) => ({ name: entry.name, type: entry.type }));
}
