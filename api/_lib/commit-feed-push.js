// @ts-check
// Automatic commit-feed delivery to Telegram: every commit that lands on
// `main` gets its own message, independent of (and much noisier than) the
// curated holder changelog in changelog-push.js. Driven by
// /api/cron/commit-feed-push on Cloud Scheduler.
//
// This file is the Cloud Run host only: state in Postgres, sends through
// fetchUpstream. Selection, formatting and the run loop live in
// commit-feed-core.js, which the free Cloudflare Worker in
// cloudflare/telegram-feed/ drives too, so both hosts post identical messages.
// Run one host at a time: they keep separate state, and two live hosts would
// post every commit twice. While the Worker is deployed, keep this cron out of
// CRON_EXTRA so the essentials cron profile (api/_lib/cron-profile.js) holds it off.
//
// State (app_settings key `commit_feed_push_telegram`):
//   { lastSha: string|null, lastDate: string|null }
// On first run (no state yet) it seeds lastSha from the newest commit
// without posting anything, so deploying this feature never dumps repo
// history into the channel.

import { sql } from './db.js';

import { fetchUpstream } from './upstream-fetch.js';
import {
	createCommitPageReader,
	fetchCommitsSince as fetchCommitsSinceCore,
	runCommitLane,
} from './commit-feed-core.js';

export {
	commitDate,
	commitHeadline,
	commitPreviewUrl,
	commitSummary,
	formatTelegramMessage,
	githubRateLimitError,
	isGithubRateLimitError,
	newCommitsSince,
} from './commit-feed-core.js';

const LOCK_KEY = 'commit_feed_push_lock';
// The core bounds every GitHub and Telegram call at 20s, well under this, so a
// hung request can never outlive the lock that stops a second tick re-posting.
const LOCK_TTL_S = 240;
const STATE_KEY = 'commit_feed_push_telegram';
const TELEGRAM_TIMEOUT_MS = 20_000;

async function ensureTable() {
	await sql`
		CREATE TABLE IF NOT EXISTS app_settings (
			key text PRIMARY KEY,
			value jsonb NOT NULL,
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`;
}

async function getState(key) {
	const [row] = await sql`SELECT value FROM app_settings WHERE key = ${key}`;
	return row?.value ?? null;
}

async function setState(key, value) {
	await sql`
		INSERT INTO app_settings (key, value) VALUES (${key}, ${JSON.stringify(value)}::jsonb)
		ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
	`;
}

export async function acquireLock() {
	await ensureTable();
	const rows = await sql`
		INSERT INTO app_settings (key, value)
		VALUES (${LOCK_KEY}, jsonb_build_object('until', extract(epoch from now()) + ${LOCK_TTL_S}))
		ON CONFLICT (key) DO UPDATE
			SET value = excluded.value, updated_at = now()
			WHERE (app_settings.value->>'until')::numeric < extract(epoch from now())
		RETURNING key
	`;
	return rows.length > 0;
}

export async function releaseLock() {
	await setState(LOCK_KEY, { until: 0 });
}

const fetchCommitPage = (page) =>
	createCommitPageReader({ token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '' })(page);

export function fetchCommitsSince(lastSha, { getPage = fetchCommitPage, now = Date.now() } = {}) {
	return fetchCommitsSinceCore(lastSha, { getPage, now });
}

async function sendTelegram(botToken, chatId, text, linkPreview) {
	const res = await fetchUpstream(`https://api.telegram.org/bot${botToken}/sendMessage`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			chat_id: chatId,
			text,
			parse_mode: 'HTML',
			// The branded three.ws poster (not the GitHub link that also sits in
			// the text), rendered below the message like the changelog feed.
			link_preview_options: linkPreview,
		}),
		signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
	}, { name: 'telegram', timeoutMs: 10_000, attempts: 2, okWhen: () => true });
	const body = await res.json().catch(() => ({}));
	if (!res.ok || !body.ok) {
		throw new Error(`Telegram sendMessage failed (${res.status}): ${body.description || 'unknown error'}`);
	}
}

export async function pushTelegramLane({ getPage = fetchCommitPage } = {}) {
	const botToken = process.env.TELEGRAM_BOT_TOKEN;
	const chatId = process.env.TELEGRAM_COMMITS_CHAT_ID || process.env.TELEGRAM_CHANGELOG_CHAT_ID;
	if (!botToken || !chatId) return { skipped: 'not_configured' };
	return runCommitLane({
		getState: () => getState(STATE_KEY),
		setState: (state) => setState(STATE_KEY, state),
		getPage,
		send: (text, linkPreview) => sendTelegram(botToken, chatId, text, linkPreview),
		log: (message) => console.warn(message),
	});
}
