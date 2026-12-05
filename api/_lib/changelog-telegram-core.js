// @ts-check
// The changelog's Telegram lane (selection, formatting, provenance footer and
// run loop) with no Node, database or Cloud Run dependency. Two hosts drive it:
//
//   api/_lib/changelog-push.js     the Cloud Run cron (/api/cron/changelog-push),
//                                  feed read from the image, state in Postgres
//   cloudflare/telegram-feed/      the free Cloudflare Worker, feed read from
//                                  https://three.ws/changelog-recent.json, state
//                                  in a Durable Object
//
// Both read a feed that only a deploy can change, so an entry is announced only
// after the deploy that ships it is live. State shape, shared by both hosts:
//   { posted: [ "date:title", … ] }

import { linkCommits } from '../../packages/shipfeed/src/index.js';

export const CUTOFF_DAYS = 3;
export const TELEGRAM_LIMIT = 8; // per run; Bot API allows ~20 msg/min per chat
export const TELEGRAM_PACE_MS = 3500;
const REPO = 'nirholas/three.ws';

export const entryKey = (e) => `${e.date}:${e.title}`;

export function slugify(title, date) {
	const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
	return date + '-' + slug;
}

function cutoffDate(now) {
	return new Date(now - CUTOFF_DAYS * 86400000).toISOString().slice(0, 10);
}

export function pendingEntries(feed, posted, limit, { newestWin = false, accept = () => true, now = Date.now() } = {}) {
	const cutoff = cutoffDate(now);
	// The posted-set is keyed by entryKey, so it can only suppress an entry that
	// went out on an EARLIER tick. Two feed entries sharing one key are both
	// unposted when the batch is built, and the send loop posts each of them:
	// the community channel gets the identical announcement twice. That is not
	// hypothetical, `data/changelog.json` has carried six such pairs, one of
	// them added the day this guard was written. Collapse them here, keeping the
	// first, so a duplicated feed entry costs a wasted line in the data file
	// rather than a repeated message to every subscriber.
	const seen = new Set();
	const unposted = feed.entries
		.filter((e) => !posted.has(entryKey(e)) && e.date >= cutoff && e.type !== 'launch' && accept(e))
		.filter((e) => {
			const key = entryKey(e);
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		})
		.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
	// Both lanes pass newestWin, keeping the NEWEST entries when over the limit;
	// without it the OLDEST win. Either way the batch posts in chronological order.
	const pending = newestWin ? unposted.slice(-limit) : unposted.slice(0, limit);
	return { pending, backlog: unposted.length };
}

const escapeHtml = (s) =>
	String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]);

/**
 * @param {object} e changelog entry
 * @param {{count: number, compareUrl: string}|null} [provenance] the commits
 *   behind this entry. Optional on purpose: an announcement must still go out
 *   when GitHub cannot be read, so the footer line simply does not appear
 *   rather than the message failing to send.
 */
export function formatTelegramMessage(e, provenance = null) {
	const detailUrl = `https://three.ws/changelog/${slugify(e.title, e.date)}`;
	const label = e.type === 'launch' ? 'New on three.ws' : 'Update';
	const hashtags = (e.type === 'launch' ? ['launch'] : e.tags || []).map((t) => `#${t}`).join(' ');
	const shipped =
		provenance && provenance.count > 0
			? [
					'',
					`shipped in <a href="${provenance.compareUrl}">${provenance.count} commit${provenance.count === 1 ? '' : 's'}</a>`,
				]
			: [];
	return [
		`<b>${escapeHtml(label)}: ${escapeHtml(e.title)}</b>`,
		'',
		escapeHtml(e.summary),
		...shipped,
		'',
		`<a href="${detailUrl}">${escapeHtml(detailUrl.replace('https://', ''))}</a> · ${escapeHtml(e.date)} · ${escapeHtml(hashtags)}`,
	].join('\n');
}

/** Telegram link-preview settings for a changelog announcement. */
export const CHANGELOG_LINK_PREVIEW = Object.freeze({ is_disabled: false, prefer_small_media: true });

/**
 * Map each entry key to the work behind it, from commits the caller already has.
 * @param {{date: string, title: string}[]} entries
 * @param {object[]|null} commits raw GitHub commit objects, newest first
 * @returns {Map<string, {count: number, range: string, compareUrl: string}>}
 *   empty when commits are unavailable, so callers need no special case
 */
export function provenanceFromCommits(entries, commits) {
	const out = new Map();
	if (!Array.isArray(entries) || entries.length === 0) return out;
	if (!commits || commits.length === 0) return out;

	const { byEntry } = linkCommits(entries, commits);
	for (const entry of entries) {
		const bucket = byEntry.get(entryKey(entry));
		if (!bucket || bucket.commits.length === 0) continue;
		const first = bucket.commits[0];
		const last = bucket.commits[bucket.commits.length - 1];
		out.set(entryKey(entry), {
			count: bucket.commits.length,
			range: `${first.shortSha}..${last.shortSha}`,
			// A one-commit range has nothing to compare against, so link the commit.
			compareUrl:
				bucket.commits.length === 1
					? `https://github.com/${REPO}/commit/${first.sha}`
					: `https://github.com/${REPO}/compare/${first.sha}...${last.sha}`,
		});
	}
	return out;
}

// Keys older than this can never be posted again (pendingEntries drops entries
// past CUTOFF_DAYS), so they are dropped from stored state. Without this the
// posted-set grows by every entry ever announced, past what a Durable Object
// value or a sane jsonb row should hold. The margin covers clock skew.
const KEEP_DAYS = CUTOFF_DAYS + 4;

/** The posted-set as stored: only keys young enough to still matter. */
export function prunePosted(posted, now = Date.now()) {
	const keepFrom = new Date(now - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
	return [...posted].filter((key) => String(key).slice(0, 10) >= keepFrom);
}

/**
 * One pass of the changelog Telegram lane.
 *
 * @param {{
 *   feed: { entries: object[] },
 *   getState: () => Promise<{posted: string[]} | null>,
 *   setState: (state: {posted: string[]}) => Promise<void>,
 *   initialPosted?: () => string[],
 *   provenance?: (pending: object[]) => Promise<Map<string, any>>,
 *   send: (text: string, linkPreview: object) => Promise<void>,
 *   sleep?: (ms: number) => Promise<void>,
 *   now?: number,
 * }} deps
 */
export async function runChangelogTelegramLane({ feed, getState, setState, initialPosted, provenance, send, sleep, now = Date.now() }) {
	const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
	let state = await getState();
	if (!state) {
		// First run on this host: adopt the posted-set the host was seeded with,
		// so nothing already announced is announced twice.
		state = { posted: prunePosted(initialPosted ? initialPosted() : [], now) };
		await setState(state);
	}
	const posted = new Set(state.posted);
	const { pending, backlog } = pendingEntries(feed, posted, TELEGRAM_LIMIT, { newestWin: true, now });
	if (pending.length === 0) return { posted: 0, backlog };

	// One GitHub read covers the whole batch, and an unreachable GitHub simply
	// means no footer: the announcement itself never waits on it.
	const footers = provenance ? await provenance(pending).catch(() => new Map()) : new Map();

	let sent = 0;
	try {
		for (const e of pending) {
			await send(formatTelegramMessage(e, footers.get(entryKey(e))), CHANGELOG_LINK_PREVIEW);
			posted.add(entryKey(e));
			sent++;
			await setState({ posted: prunePosted(posted, now) });
			await wait(TELEGRAM_PACE_MS);
		}
	} catch (err) {
		// State was persisted after every send, so the next tick resumes cleanly.
		return { posted: sent, backlog, error: String(err?.message || err) };
	}
	return { posted: sent, backlog };
}
