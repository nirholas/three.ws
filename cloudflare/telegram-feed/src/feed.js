// @ts-check
// One tick of the Telegram feed: the commit lane, then the changelog lane.
// Host-neutral on purpose. The Durable Object in worker.js supplies storage and
// fetch; tests supply fakes. The lanes themselves are the shared cores the Cloud
// Run crons also run (api/_lib/commit-feed-core.js and
// api/_lib/changelog-telegram-core.js), so messages are byte-identical.

import { createCommitPageReader, runCommitLane } from '../../../api/_lib/commit-feed-core.js';
import { provenanceFromCommits, runChangelogTelegramLane } from '../../../api/_lib/changelog-telegram-core.js';
import { createTelegramSender } from './telegram.js';

export const DEFAULT_FEED_URL = 'https://three.ws/changelog-recent.json';
const FEED_TIMEOUT_MS = 20_000;
// The provenance footer needs recent history to match entries against; three
// pages (300 commits) is what the Cloud Run host reads too.
const PROVENANCE_PAGES = 3;

export const STATE_KEYS = Object.freeze({
	commits: 'commits',
	changelog: 'changelog',
	lastRun: 'last_run',
});

/**
 * @typedef {{ get: (key: string) => Promise<any>, put: (key: string, value: any) => Promise<void> }} Storage
 * @typedef {{ commits?: { lastSha: string, lastDate: string } | null, changelog?: { posted: string[] } | null }} Seed
 */

async function readFeed(url, fetchImpl) {
	const res = await fetchImpl(url, {
		headers: { accept: 'application/json', 'user-agent': 'three.ws-telegram-feed' },
		signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
	});
	if (!res.ok) throw new Error(`changelog feed fetch failed (${res.status}) for ${url}`);
	const feed = await res.json();
	if (!feed || !Array.isArray(feed.entries)) throw new Error(`changelog feed at ${url} has no entries array`);
	return feed;
}

/**
 * Run both lanes once. A failure in one lane is reported, never thrown, so it
 * cannot stop the other lane.
 *
 * @param {{
 *   env: Record<string, string | undefined>,
 *   storage: Storage,
 *   seed?: Seed,
 *   fetchImpl?: typeof fetch,
 *   sleep?: (ms: number) => Promise<void>,
 *   now?: number,
 *   log?: (message: string) => void,
 * }} options
 */
export async function runFeed({ env, storage, seed = {}, fetchImpl = fetch, sleep, now = Date.now(), log = () => {} }) {
	const startedAt = new Date(now).toISOString();
	const botToken = env.TELEGRAM_BOT_TOKEN;
	const chatId = env.TELEGRAM_CHAT_ID;
	if (!botToken || !chatId) {
		const result = { ok: false, startedAt, error: 'not_configured: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are required' };
		await storage.put(STATE_KEYS.lastRun, result);
		return result;
	}

	const send = createTelegramSender({ botToken, chatId, fetchImpl, sleep });
	const getPage = createCommitPageReader({ token: env.GITHUB_TOKEN || '', fetchImpl, userAgent: 'three.ws-telegram-feed' });
	const lane = (run) => run().catch((err) => ({ error: String(err?.message || err) }));

	const commits = await lane(() =>
		runCommitLane({
			// An empty Durable Object starts from the seed (where the previous
			// host left off), not from HEAD, so the backlog since then still posts.
			getState: async () => (await storage.get(STATE_KEYS.commits)) ?? seed.commits ?? null,
			setState: (state) => storage.put(STATE_KEYS.commits, state),
			getPage,
			send,
			sleep,
			now,
			log,
		}),
	);

	const changelog = await lane(async () => {
		const feed = await readFeed(env.CHANGELOG_FEED_URL || DEFAULT_FEED_URL, fetchImpl);
		return runChangelogTelegramLane({
			feed,
			getState: async () => (await storage.get(STATE_KEYS.changelog)) ?? null,
			setState: (state) => storage.put(STATE_KEYS.changelog, state),
			initialPosted: () => seed.changelog?.posted || [],
			provenance: async (pending) => {
				const history = [];
				for (let page = 1; page <= PROVENANCE_PAGES; page++) {
					const batch = await getPage(page);
					if (!Array.isArray(batch) || batch.length === 0) break;
					history.push(...batch);
				}
				return provenanceFromCommits(pending, history);
			},
			send,
			sleep,
			now,
		});
	});

	const ok = !commits.error && !changelog.error;
	const result = { ok, startedAt, finishedAt: new Date().toISOString(), commits, changelog };
	await storage.put(STATE_KEYS.lastRun, result);
	if (!ok) log(`[telegram-feed] lane error ${JSON.stringify({ commits, changelog })}`);
	return result;
}

/** The public view of the feed's state: progress markers, never secrets. */
export async function healthView(storage) {
	const [commits, changelog, lastRun] = await Promise.all([
		storage.get(STATE_KEYS.commits),
		storage.get(STATE_KEYS.changelog),
		storage.get(STATE_KEYS.lastRun),
	]);
	return {
		commits: commits ? { lastSha: commits.lastSha, lastDate: commits.lastDate } : null,
		changelog: changelog ? { tracked: changelog.posted.length } : null,
		lastRun: lastRun ?? null,
	};
}
