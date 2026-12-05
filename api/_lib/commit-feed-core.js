// @ts-check
// The commit feed's selection, formatting and run loop, with no Node, database
// or Cloud Run dependency. Two hosts drive it:
//
//   api/_lib/commit-feed-push.js        the Cloud Run cron (/api/cron/commit-feed-push),
//                                       state in Postgres app_settings
//   cloudflare/telegram-feed/           the free Cloudflare Worker, state in a
//                                       Durable Object
//
// Everything a host differs on (where state lives, how a page of commits is
// read, how a message is sent, how long to wait between sends) is passed in, so
// both hosts post byte-identical messages and resume from the same state shape:
//   { lastSha: string|null, lastDate: string|null }
//
// Two properties keep the feed honest on a repo that commits in bursts of
// 20-30 at a time (which this one does, several times a day):
//
//   1. The commit list is PAGINATED until lastSha is found, not capped at a
//      single page. With one page, any gap wider than that page (a burst, or
//      a few missed ticks) put lastSha out of view, and the lane then reseeded
//      to HEAD and dropped every commit in between without a trace. On
//      2026-08-14 that stranded 117 commits: the feed went quiet at 06:45 UTC
//      and could not have recovered on its own.
//   2. The per-run cap posts the OLDEST pending commits, not the newest, and
//      advances state one commit at a time. A backlog bigger than one run
//      therefore drains in commit order over the following ticks instead of
//      being skipped.
//
// `lastDate` is the fallback ordering key for the case pagination still can't
// cover (state older than the whole lookback window): selection falls back to
// "committed after lastDate", so the lane resyncs without either duplicating
// or silently skipping. CUTOFF_DAYS bounds any catch-up, so a reset can never
// flood the channel with history.

import { classify, headline, parseCommit, summaryLine } from '../../packages/shipfeed/src/index.js';

export const REPO = 'nirholas/three.ws';
const BASE = 'https://three.ws';
export const TELEGRAM_LIMIT = 15; // per run; Bot API allows ~20 msg/min per chat
export const PER_PAGE = 100; // GitHub's maximum for /commits
// Five pages = 500 commits of catch-up. Comfortably covers a day of this
// repo's output, so a lane that stalls for a full day still resumes exactly
// where it left off. A normal tick finds lastSha on page 1 and stops there,
// so the steady-state cost stays one GitHub request per run.
export const MAX_LOOKBACK_PAGES = 5;
// Nothing older than this is ever posted, however far behind the state is.
// A catch-up drains a backlog; it must never replay history.
export const CUTOFF_DAYS = 3;
export const TELEGRAM_PACE_MS = 3500;
// Every outbound call is bounded. A host that guards a run with a lock must
// keep these well under the lock's lifetime, or a hung request outlives its
// own lock and the next tick re-posts commits the stalled tick is still on.
export const GITHUB_TIMEOUT_MS = 20_000;
export const TELEGRAM_TIMEOUT_MS = 20_000;
// Parts of the product a reader has actually seen. Naming them lifts a commit
// in one of them above the machinery around it when the lane scores what is
// worth posting; everything unnamed is still scored on its own merits.
export const PRODUCT_SCOPES = [
	'agent',
	'agents',
	'avatar',
	'avatars',
	'chat',
	'companion',
	'crews',
	'discover',
	'embed',
	'embeds',
	'forge',
	'launch',
	'marketplace',
	'oracle',
	'payments',
	'pump',
	'seeker',
	'studio',
	'viewer',
	'wallet',
	'x402',
];

// Tags a GitHub rate-limit exhaustion so callers can match on a stable flag
// instead of pattern-matching the message string. A shared egress IP (Cloud
// Run, Cloudflare) can burn through the unauthenticated 60/hour ceiling
// without this lane doing anything wrong, so this is an expected, no-fault
// condition: the lane skips the tick instead of failing it.
export function githubRateLimitError(resetMs) {
	const until = Number.isFinite(resetMs) ? new Date(resetMs).toISOString() : 'unknown';
	return Object.assign(
		new Error(`GitHub rate limit exhausted (resets ${until}); set GITHUB_TOKEN to raise it above 60/hour`),
		{ githubRateLimited: true, retryAfter: Number.isFinite(resetMs) ? until : null },
	);
}

export function isGithubRateLimitError(err) {
	return Boolean(err?.githubRateLimited);
}

/**
 * A reader for one page of `main`'s commit list, newest first.
 * @param {{ token?: string, fetchImpl?: typeof fetch, userAgent?: string }} [options]
 * @returns {(page: number) => Promise<any[]>}
 */
export function createCommitPageReader({ token = '', fetchImpl = fetch, userAgent = 'three.ws-commit-feed' } = {}) {
	return async (page) => {
		/** @type {Record<string, string>} */
		const headers = { accept: 'application/vnd.github+json', 'user-agent': userAgent };
		if (token) headers.authorization = `Bearer ${token}`;
		const url = `https://api.github.com/repos/${REPO}/commits?sha=main&per_page=${PER_PAGE}&page=${page}`;
		const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS) });
		if (!res.ok) {
			// An exhausted rate limit and a broken request both surface as 403.
			// Name the difference so the lane can skip the first and report the second.
			if (res.headers.get('x-ratelimit-remaining') === '0') {
				const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
				throw githubRateLimitError(reset);
			}
			throw new Error(`GitHub commits fetch failed (${res.status})`);
		}
		return res.json();
	};
}

// The ordering key GitHub itself sorts /commits by. Author date survives a
// rebase unchanged and can therefore run backwards through the list, so it is
// only the fallback.
export function commitDate(commit) {
	return commit?.commit?.committer?.date || commit?.commit?.author?.date || '';
}

// Walks back through the commit list until `lastSha` is in hand, so a gap
// wider than one page still resolves to an exact resume point. Stops early on
// the first page that has fallen past the cutoff (nothing older is postable
// anyway) and on a short page (end of history).
export async function fetchCommitsSince(lastSha, { getPage, now = Date.now() }) {
	const oldestPostable = now - CUTOFF_DAYS * 86_400_000;
	const commits = [];
	for (let page = 1; page <= MAX_LOOKBACK_PAGES; page++) {
		const batch = await getPage(page);
		if (!Array.isArray(batch) || batch.length === 0) break;
		commits.push(...batch);
		if (!lastSha) break; // first run seeds from HEAD; one page is plenty
		if (batch.some((c) => c.sha === lastSha)) return { commits, found: true };
		if (batch.length < PER_PAGE) break;
		const oldest = Date.parse(commitDate(batch[batch.length - 1]));
		if (Number.isFinite(oldest) && oldest < oldestPostable) break;
	}
	return { commits, found: lastSha ? commits.some((c) => c.sha === lastSha) : false };
}

// Returns the commits to post, oldest-first, from a newest-first GitHub list.
//
// `found` selects by position, which is exact. Otherwise the state is older
// than the whole lookback window and `lastDate` selects by commit time, which
// resyncs without duplicating already-posted commits. With neither, the caller
// has nothing to anchor to and reseeds.
export function newCommitsSince(commits, { lastSha, lastDate } = {}, now = Date.now()) {
	if (!lastSha) return { commits: [], reseed: true };
	const oldestPostable = now - CUTOFF_DAYS * 86_400_000;
	const postable = (c) => {
		const t = Date.parse(commitDate(c));
		return Number.isFinite(t) && t >= oldestPostable;
	};

	const idx = commits.findIndex((c) => c.sha === lastSha);
	if (idx !== -1) {
		return { commits: commits.slice(0, idx).reverse().filter(postable), reseed: false };
	}
	if (!lastDate) return { commits: [], reseed: true };

	const after = Date.parse(lastDate);
	if (!Number.isFinite(after)) return { commits: [], reseed: true };
	const newer = commits.filter((c) => {
		const t = Date.parse(commitDate(c));
		return Number.isFinite(t) && t > after;
	});
	return { commits: newer.reverse().filter(postable), reseed: false, resynced: true };
}

export const escapeHtml = (s) =>
	String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);

// Headline and description come from @three-ws/shipfeed's conventional-commit
// parser, so `feat(resilience): ...` reads as "Feature · resilience" instead of
// the raw `feat(resilience)` this lane used to print, and a subject with no
// convention at all still falls back to the repo's older "Scope: text" habit.
// Only the subject line is ever posted: full commit bodies are hard-wrapped by
// git and written for engineers, not holders, so they stay on GitHub.
export function commitHeadline(commit) {
	return headline(parseCommit(commit));
}

export function commitSummary(commit) {
	return summaryLine(parseCommit(commit));
}

export function commitPreviewUrl(commit) {
	const author = commit.author?.login || commit.commit?.author?.name || 'unknown';
	const date = (commit.commit?.author?.date || '').slice(0, 10);
	const params = new URLSearchParams({
		sha: commit.sha,
		t: commitHeadline(commit),
		d: commitSummary(commit),
		date,
		author,
	});
	return `${BASE}/api/commit-og?${params.toString()}`;
}

export function formatTelegramMessage(commit) {
	const shortSha = commit.sha.slice(0, 7);
	const author = commit.author?.login || commit.commit?.author?.name || 'unknown';
	const date = (commit.commit?.author?.date || '').slice(0, 10);
	const url = commit.html_url || `https://github.com/${REPO}/commit/${commit.sha}`;
	const linkText = `github.com/${REPO}/commit/${shortSha}`;
	return [
		`<b>${escapeHtml(commitHeadline(commit))}</b>`,
		'',
		escapeHtml(commitSummary(commit)),
		'',
		`<a href="${url}">${escapeHtml(linkText)}</a> · ${escapeHtml(date)} · ${escapeHtml(author)}`,
	].join('\n');
}

/** Telegram link-preview settings for one commit: the branded poster, below the text. */
export function commitLinkPreview(commit) {
	return { is_disabled: false, url: commitPreviewUrl(commit), show_above_text: false };
}

/**
 * One pass of the commit lane: read what is new on `main` since the stored
 * state and post it, oldest first, at most TELEGRAM_LIMIT per run.
 *
 * @param {{
 *   getState: () => Promise<{lastSha: string|null, lastDate: string|null} | null>,
 *   setState: (state: {lastSha: string, lastDate: string}) => Promise<void>,
 *   getPage: (page: number) => Promise<any[]>,
 *   send: (text: string, linkPreview: object) => Promise<void>,
 *   sleep?: (ms: number) => Promise<void>,
 *   now?: number,
 *   log?: (message: string) => void,
 * }} deps
 */
export async function runCommitLane({ getState, setState, getPage, send, sleep, now = Date.now(), log = () => {} }) {
	const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
	const state = (await getState()) || { lastSha: null, lastDate: null };
	let commits, found;
	try {
		({ commits, found } = await fetchCommitsSince(state.lastSha, { getPage, now }));
	} catch (err) {
		if (isGithubRateLimitError(err)) {
			log(`[commit-feed] ${err.message}`);
			return { posted: 0, skipped: 'github_rate_limited', retryAfter: err.retryAfter };
		}
		throw err;
	}
	if (commits.length === 0) return { posted: 0 };

	if (state.lastSha && !found) {
		log(`[commit-feed] lastSha ${state.lastSha} is outside the last ${MAX_LOOKBACK_PAGES * PER_PAGE} commits; resyncing by commit date`);
	}

	const { commits: pending, reseed, resynced } = newCommitsSince(commits, state, now);
	if (reseed) {
		await setState({ lastSha: commits[0].sha, lastDate: commitDate(commits[0]) });
		return { posted: 0, seeded: true };
	}
	if (pending.length === 0) {
		// Caught up, or everything still pending has aged past the cutoff.
		// Either way, pin state to HEAD so the next tick starts from a sha that
		// is inside the lookback window.
		if (!found) {
			await setState({ lastSha: commits[0].sha, lastDate: commitDate(commits[0]) });
		}
		return { posted: 0, resynced: Boolean(resynced) };
	}

	// Oldest-first: a backlog larger than one run drains across the following
	// ticks in commit order. Taking the newest instead would advance state past
	// everything older and lose it.
	const batch = pending.slice(0, TELEGRAM_LIMIT);
	const backlog = pending.length - batch.length;
	if (backlog > 0) log(`[commit-feed] ${backlog} commits still queued after this run; draining ${TELEGRAM_LIMIT}/tick`);

	let sent = 0;
	let skipped = 0;
	try {
		for (const commit of batch) {
			// A merge commit, a lockfile bump or a `chore(deps):` bump carries no
			// content a reader can act on: the merged commits already said what
			// changed, and nobody follows this channel to learn that `ws` moved a
			// patch version. Skipping them still advances state, so the lane never
			// re-reads a commit it decided not to post.
			if (classify(commit, { productScopes: PRODUCT_SCOPES }).noise) {
				skipped++;
				await setState({ lastSha: commit.sha, lastDate: commitDate(commit) });
				continue;
			}
			await send(formatTelegramMessage(commit), commitLinkPreview(commit));
			sent++;
			// Written per commit, not per run: a run killed mid-batch resumes at
			// the next commit rather than repeating the ones already delivered.
			await setState({ lastSha: commit.sha, lastDate: commitDate(commit) });
			await wait(TELEGRAM_PACE_MS);
		}
	} catch (err) {
		return { posted: sent, skipped, backlog, error: String(err?.message || err) };
	}
	return { posted: sent, skipped, backlog, resynced: Boolean(resynced) };
}
