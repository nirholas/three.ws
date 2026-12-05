#!/usr/bin/env node
// Writes cloudflare/telegram-feed/seed.json: where each lane left off, read from
// the public Telegram channel itself, so a fresh Worker resumes exactly there.
//
//   commits:   the newest commit the channel already carries (from its
//              github.com/nirholas/three.ws/commit/<sha> link), resolved to the
//              full sha and commit date through the GitHub API.
//   changelog: every "Update: <title>" / "New on three.ws: <title>" post within
//              the lookback window, matched to its changelog entry key.
//
// The Worker reads the seed only while its Durable Object holds no state of its
// own, so re-running this after the Worker is live changes nothing.
//
// Usage: node cloudflare/telegram-feed/scripts/seed-from-channel.mjs [--channel three_ws] [--print]

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseChannelPage, seedFromPosts } from '../src/channel.js';
import { DEFAULT_FEED_URL } from '../src/feed.js';
import { CUTOFF_DAYS as COMMIT_CUTOFF_DAYS, REPO } from '../../../api/_lib/commit-feed-core.js';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
	const i = args.indexOf(name);
	return i === -1 ? fallback : args[i + 1];
};
const CHANNEL = flag('--channel', 'three_ws');
const PRINT = args.includes('--print');
const MAX_PAGES = 80;
// Older posts cannot matter: neither lane ever posts anything past 3 days.
const LOOKBACK_MS = (COMMIT_CUTOFF_DAYS + 1) * 86_400_000;

async function getText(url) {
	const res = await fetch(url, { headers: { 'user-agent': 'three.ws-telegram-feed-seed' }, signal: AbortSignal.timeout(20_000) });
	if (!res.ok) throw new Error(`${url} answered ${res.status}`);
	return res.text();
}

async function readChannel() {
	const posts = [];
	const oldestWanted = Date.now() - LOOKBACK_MS;
	let before = null;
	for (let page = 0; page < MAX_PAGES; page++) {
		const html = await getText(`https://t.me/s/${CHANNEL}${before ? `?before=${before}` : ''}`);
		const batch = parseChannelPage(html);
		if (batch.length === 0) break;
		posts.push(...batch);
		before = Math.min(...batch.map((p) => p.id));
		const oldest = Math.min(...batch.map((p) => Date.parse(p.time)).filter(Number.isFinite));
		if (oldest < oldestWanted) break;
	}
	return posts;
}

async function resolveCommit(shortSha) {
	const headers = { accept: 'application/vnd.github+json', 'user-agent': 'three.ws-telegram-feed-seed' };
	const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
	if (token) headers.authorization = `Bearer ${token}`;
	const res = await fetch(`https://api.github.com/repos/${REPO}/commits/${shortSha}`, { headers, signal: AbortSignal.timeout(20_000) });
	if (!res.ok) throw new Error(`GitHub could not resolve commit ${shortSha} (${res.status})`);
	const c = await res.json();
	return { lastSha: c.sha, lastDate: c.commit?.committer?.date || c.commit?.author?.date };
}

const posts = await readChannel();
const feed = JSON.parse(await getText(DEFAULT_FEED_URL));
const { lastCommitShort, changelogPosted } = seedFromPosts(posts, feed.entries);
if (!lastCommitShort) throw new Error(`no commit post found in t.me/s/${CHANNEL} within the lookback window`);

const seed = {
	generatedAt: new Date().toISOString(),
	channel: CHANNEL,
	commits: await resolveCommit(lastCommitShort),
	changelog: { posted: changelogPosted },
};

if (PRINT) {
	console.log(JSON.stringify(seed, null, '\t'));
} else {
	const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'seed.json');
	writeFileSync(out, JSON.stringify(seed, null, '\t') + '\n');
	console.log(
		`seed.json: read ${posts.length} posts; commits resume after ${seed.commits.lastSha.slice(0, 7)} (${seed.commits.lastDate}); ${changelogPosted.length} changelog entries already posted`,
	);
}
