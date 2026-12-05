// The free Cloudflare Worker that carries the Telegram feed
// (cloudflare/telegram-feed/). Drives one real tick of both lanes through the
// shared cores with an in-memory Durable Object storage and a routed fetch, so
// what is asserted is exactly what the Worker would send to Telegram.

import { describe, it, expect } from 'vitest';
import { runFeed, healthView, STATE_KEYS } from '../cloudflare/telegram-feed/src/feed.js';
import { createTelegramSender } from '../cloudflare/telegram-feed/src/telegram.js';
import { parseChannelPage, seedFromPosts } from '../cloudflare/telegram-feed/src/channel.js';
import { prunePosted, entryKey } from '../api/_lib/changelog-telegram-core.js';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const noSleep = async () => {};

function memoryStorage(initial = {}) {
	const map = new Map(Object.entries(initial));
	return {
		map,
		get: async (key) => (map.has(key) ? structuredClone(map.get(key)) : undefined),
		put: async (key, value) => {
			map.set(key, structuredClone(value));
		},
	};
}

const sha = (n) => n.toString(16).padStart(40, 'a');
// Newest first, the order GitHub's /commits answers in.
const commits = [4, 3, 2, 1].map((n) => ({
	sha: sha(n),
	html_url: `https://github.com/nirholas/three.ws/commit/${sha(n)}`,
	commit: {
		message: `feat(forge): change number ${n}`,
		author: { name: 'nirholas', date: `2026-12-04T0${n}:00:00Z` },
		committer: { date: `2026-12-04T0${n}:00:00Z` },
	},
	author: { login: 'nirholas' },
}));

const feed = {
	entries: [
		{ date: '2026-12-04', type: 'feature', title: 'Already announced', summary: 'old news', tags: ['forge'] },
		{ date: '2026-12-05', type: 'feature', title: 'Fresh entry', summary: 'new <thing> & more', tags: ['forge'] },
	],
};

function routedFetch({ telegram = () => ({ status: 200, body: { ok: true } }) } = {}) {
	const sent = [];
	const fetchImpl = async (url, init = {}) => {
		const u = String(url);
		if (u.startsWith('https://api.github.com/repos/nirholas/three.ws/commits')) {
			const page = Number(new URL(u).searchParams.get('page'));
			return Response.json(page === 1 ? commits : []);
		}
		if (u === 'https://three.ws/changelog-recent.json') return Response.json(feed);
		if (u.startsWith('https://api.telegram.org/bot')) {
			const body = JSON.parse(init.body);
			const reply = telegram(body, sent.length);
			if (reply.status === 200 && reply.body.ok) sent.push(body);
			return Response.json(reply.body, { status: reply.status });
		}
		throw new Error(`unexpected fetch ${u}`);
	};
	return { fetchImpl, sent };
}

const env = { TELEGRAM_BOT_TOKEN: 'bot-token', TELEGRAM_CHAT_ID: '@three_ws' };
const seed = {
	commits: { lastSha: sha(2), lastDate: '2026-12-04T02:00:00Z' },
	changelog: { posted: ['2026-12-04:Already announced'] },
};

describe('runFeed', () => {
	it('resumes both lanes from the seed on a fresh Durable Object and posts only what is new', async () => {
		const storage = memoryStorage();
		const { fetchImpl, sent } = routedFetch();
		const result = await runFeed({ env, storage, seed, fetchImpl, sleep: noSleep, now: NOW });

		expect(result.ok).toBe(true);
		expect(result.commits).toMatchObject({ posted: 2, skipped: 0, backlog: 0 });
		expect(result.changelog).toMatchObject({ posted: 1 });

		// Commits oldest-first after the seeded sha, then the one unposted entry.
		expect(sent.map((m) => m.text.split('\n')[2])).toEqual(['change number 3', 'change number 4', 'new &lt;thing&gt; &amp; more']);
		expect(sent.every((m) => m.chat_id === '@three_ws' && m.parse_mode === 'HTML')).toBe(true);
		expect(sent[0].link_preview_options.url).toContain('https://three.ws/api/commit-og?sha=');
		expect(sent[2].text.startsWith('<b>Update: Fresh entry</b>')).toBe(true);

		expect(storage.map.get(STATE_KEYS.commits)).toEqual({ lastSha: sha(4), lastDate: '2026-12-04T04:00:00Z' });
		expect(storage.map.get(STATE_KEYS.changelog).posted.sort()).toEqual(['2026-12-04:Already announced', '2026-12-05:Fresh entry']);
	});

	it('posts nothing on the next tick: stored state wins over the seed', async () => {
		const storage = memoryStorage();
		await runFeed({ env, storage, seed, fetchImpl: routedFetch().fetchImpl, sleep: noSleep, now: NOW });
		const second = routedFetch();
		const result = await runFeed({ env, storage, seed, fetchImpl: second.fetchImpl, sleep: noSleep, now: NOW });
		expect(second.sent).toHaveLength(0);
		expect(result).toMatchObject({ ok: true, commits: { posted: 0 }, changelog: { posted: 0 } });
	});

	it('keeps the changelog lane running when the commit lane fails, and resumes the commit lane where it stopped', async () => {
		const storage = memoryStorage();
		// The second commit is refused; everything after it must still be tried.
		const { fetchImpl, sent } = routedFetch({
			telegram: (body) =>
				body.text.includes('change number 4')
					? { status: 400, body: { ok: false, description: 'Bad Request: chat not found' } }
					: { status: 200, body: { ok: true } },
		});
		const result = await runFeed({ env, storage, seed, fetchImpl, sleep: noSleep, now: NOW });

		expect(result.ok).toBe(false);
		expect(result.commits).toMatchObject({ posted: 1, error: expect.stringContaining('chat not found') });
		expect(result.changelog).toMatchObject({ posted: 1 });
		expect(sent).toHaveLength(2);
		// Only the delivered commit advanced state, so the refused one is retried next tick.
		expect(storage.map.get(STATE_KEYS.commits).lastSha).toBe(sha(3));
		expect((await storage.get(STATE_KEYS.lastRun)).ok).toBe(false);
	});

	it('records a clear not-configured result instead of posting without a token', async () => {
		const storage = memoryStorage();
		const { fetchImpl, sent } = routedFetch();
		const result = await runFeed({ env: { TELEGRAM_CHAT_ID: '@three_ws' }, storage, seed, fetchImpl, now: NOW });
		expect(result).toMatchObject({ ok: false, error: expect.stringContaining('TELEGRAM_BOT_TOKEN') });
		expect(sent).toHaveLength(0);
	});

	it('reports a GitHub rate limit as a skipped tick, not a failure', async () => {
		const storage = memoryStorage();
		const { fetchImpl: base } = routedFetch();
		const fetchImpl = async (url, init) =>
			String(url).startsWith('https://api.github.com/')
				? new Response('{}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1796500000' } })
				: base(url, init);
		const result = await runFeed({ env, storage, seed, fetchImpl, sleep: noSleep, now: NOW });
		expect(result.commits).toMatchObject({ posted: 0, skipped: 'github_rate_limited' });
		// The changelog still goes out, just without the commit-count footer.
		expect(result.changelog).toMatchObject({ posted: 1 });
		expect(result.ok).toBe(true);
	});
});

describe('healthView', () => {
	it('exposes progress markers and never the bot token', async () => {
		const storage = memoryStorage();
		await runFeed({ env, storage, seed, fetchImpl: routedFetch().fetchImpl, sleep: noSleep, now: NOW });
		const view = await healthView(storage);
		expect(view.commits.lastSha).toBe(sha(4));
		expect(view.changelog.tracked).toBe(2);
		expect(JSON.stringify(view)).not.toContain('bot-token');
	});
});

describe('createTelegramSender', () => {
	it('waits out one short 429 and retries', async () => {
		const waits = [];
		let calls = 0;
		const fetchImpl = async () =>
			++calls === 1
				? Response.json({ ok: false, description: 'Too Many Requests', parameters: { retry_after: 3 } }, { status: 429 })
				: Response.json({ ok: true });
		const send = createTelegramSender({ botToken: 't', chatId: 'c', fetchImpl, sleep: async (ms) => waits.push(ms) });
		await send('hello', { is_disabled: true });
		expect(calls).toBe(2);
		expect(waits).toEqual([3000]);
	});

	it('leaves a long 429 to the next tick instead of holding the run', async () => {
		const fetchImpl = async () =>
			Response.json({ ok: false, description: 'Too Many Requests', parameters: { retry_after: 600 } }, { status: 429 });
		const send = createTelegramSender({ botToken: 't', chatId: 'c', fetchImpl, sleep: noSleep });
		await expect(send('hello', {})).rejects.toThrow('Telegram sendMessage failed (429)');
	});
});

describe('channel seed', () => {
	const page = [
		'<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="three_ws/100">',
		'<div class="tgme_widget_message_text js-message_text" dir="auto"><b>Update: Fresh entry</b><br/><br/>new thing</div>',
		'<time datetime="2026-12-05T08:00:00+00:00" class="time">08:00</time></div></div>',
		'<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="three_ws/101">',
		'<div class="tgme_widget_message_text js-message_text" dir="auto"><b>Fix · gallery</b><br/><br/>load avatars again<br/><br/>',
		'<a href="https://github.com/nirholas/three.ws/commit/8dbac9b236a5">github.com/nirholas/three.ws/commit/8dbac9b</a> · 2026-12-03</div>',
		'<time datetime="2026-12-05T09:00:00+00:00" class="time">09:00</time></div></div>',
		'<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="three_ws/99">',
		'<div class="tgme_widget_message_text js-message_text" dir="auto"><b>Fix · older</b><br/>',
		'<a href="https://github.com/nirholas/three.ws/commit/1111111">github.com/nirholas/three.ws/commit/1111111</a></div>',
		'<time datetime="2026-12-05T07:00:00+00:00" class="time">07:00</time></div></div>',
	].join('');

	it('reads the newest commit post and every announced changelog title', () => {
		const posts = parseChannelPage(page);
		expect(posts.map((p) => p.id)).toEqual([100, 101, 99]);
		expect(posts[0].text.split('\n')[0]).toBe('Update: Fresh entry');
		const { lastCommitShort, changelogPosted } = seedFromPosts(posts, feed.entries);
		expect(lastCommitShort).toBe('8dbac9b236a5');
		expect(changelogPosted).toEqual(['2026-12-05:Fresh entry']);
	});
});

describe('prunePosted', () => {
	it('drops keys too old to ever be posted again and keeps recent ones', () => {
		const keep = entryKey({ date: '2026-12-01', title: 'recent' });
		const drop = entryKey({ date: '2026-11-20', title: 'ancient' });
		expect(prunePosted([keep, drop], NOW)).toEqual([keep]);
	});
});
