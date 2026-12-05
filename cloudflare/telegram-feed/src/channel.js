// @ts-check
// Reads what the public Telegram channel already carries, from its t.me/s/
// preview page. Used only to seed a fresh Worker (scripts/seed-from-channel.mjs),
// never at run time.

import { entryKey } from '../../../api/_lib/changelog-telegram-core.js';
import { REPO } from '../../../api/_lib/commit-feed-core.js';

const decode = (s) =>
	s
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<[^>]+>/g, '')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#0?39;/g, "'")
		.replace(/&nbsp;/g, ' ')
		.replace(/&amp;/g, '&');

/**
 * One t.me/s/<channel> page → its posts, in page order (oldest first).
 * @param {string} html
 * @returns {{ id: number, time: string, text: string, html: string }[]}
 */
export function parseChannelPage(html) {
	const posts = [];
	for (const chunk of html.split('class="tgme_widget_message_wrap').slice(1)) {
		const id = chunk.match(/data-post="[^"/]+\/(\d+)"/);
		const time = chunk.match(/<time datetime="([^"]+)"/);
		if (!id || !time) continue;
		const body = chunk.match(/class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
		const inner = body ? body[1] : '';
		posts.push({ id: Number(id[1]), time: time[1], text: decode(inner).trim(), html: inner });
	}
	return posts;
}

const ANNOUNCEMENT = /^(?:Update|New on three\.ws): (.+)$/;
const COMMIT_LINK = new RegExp(`github\\.com/${REPO.replace('/', '\\/').replace('.', '\\.')}/commit/([0-9a-f]{7,40})`);

/**
 * Where each lane left off.
 * @param {{ id: number, text: string, html: string }[]} posts any order
 * @param {{ date: string, title: string }[]} entries the live changelog feed
 * @returns {{ lastCommitShort: string | null, changelogPosted: string[] }}
 */
export function seedFromPosts(posts, entries) {
	const byId = [...posts].sort((a, b) => b.id - a.id);
	let lastCommitShort = null;
	const titles = new Set();
	for (const post of byId) {
		const firstLine = post.text.split('\n')[0].trim();
		const announced = firstLine.match(ANNOUNCEMENT);
		if (announced) {
			titles.add(announced[1].trim());
			continue;
		}
		if (!lastCommitShort) {
			const link = (post.html + '\n' + post.text).match(COMMIT_LINK);
			if (link) lastCommitShort = link[1];
		}
	}
	const changelogPosted = [...new Set(entries.filter((e) => titles.has(e.title)).map(entryKey))].sort();
	return { lastCommitShort, changelogPosted };
}
