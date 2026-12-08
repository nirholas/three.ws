#!/usr/bin/env node
// Snapshot which changelog entries went out on the community Telegram channel,
// so the X lane can backfill exactly those, in the same "Update:" format.
//
// Writes data/changelog-x-backfill.json, read by api/_lib/changelog-push.js
// (pushXLane, backfill share). Each Telegram-posted entry is stored under a
// short hash of its entry key (`date:title`), not the title itself, and carries
// the commits behind it ("shipped in N commits") worked out from the FULL git
// history with the same matcher the live Telegram footer uses. The live footer
// only sees the last 300 commits, so this is the only way an old entry gets one.
//
// Sources:
//   Telegram posted-set   app_settings.changelog_push_telegram in production
//                         (the Cloud Run lane's record, which ends when the
//                         free Cloudflare Worker took the channel over)
//   feed                  public/changelog.json (run `npm run build:pages` first)
//   commits               `git log main` in this checkout (fetch first)
//
// Entries dated on or after `through` are not listed: the Worker posts every
// non-launch entry from then on, so the lane treats them as Telegram-posted.
//
// Usage (DATABASE_URL from .env.local, or the production secret):
//   DATABASE_URL=$(gcloud secrets versions access latest --secret=DATABASE_URL \
//     --project aerial-vehicle-466722-p5) node scripts/changelog-x-backfill-snapshot.mjs
//   ... --check     print counts, write nothing

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { neon } from '@neondatabase/serverless';
import { provenanceFromCommits, entryKey } from '../api/_lib/changelog-telegram-core.js';
import { backfillHash } from '../api/_lib/changelog-push.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = resolve(root, 'data/changelog-x-backfill.json');
const check = process.argv.includes('--check');

if (!process.env.DATABASE_URL) {
	console.error('DATABASE_URL is required (the Telegram posted-set lives in production app_settings).');
	process.exit(1);
}

const sql = neon(process.env.DATABASE_URL);
const [row] = await sql`SELECT value FROM app_settings WHERE key = 'changelog_push_telegram'`;
const telegram = new Set(row?.value?.posted || []);
if (telegram.size === 0) {
	console.error('changelog_push_telegram has no posted entries; refusing to write an empty snapshot.');
	process.exit(1);
}
const through = [...telegram].map((k) => k.slice(0, 10)).sort().at(-1);

const feed = JSON.parse(readFileSync(resolve(root, 'public/changelog.json'), 'utf8')).entries;
const posted = [];
const seen = new Set();
for (const e of feed) {
	const key = entryKey(e);
	if (e.type === 'launch' || e.date >= through || !telegram.has(key) || seen.has(key)) continue;
	seen.add(key);
	posted.push(e);
}

// Every commit on main, in the GitHub REST shape parseCommit() accepts.
const SEP = '\x1e';
const FIELD = '\x1f';
const log = execFileSync('git', ['log', 'main', `--format=%H${FIELD}%cI${FIELD}%aI${FIELD}%an${FIELD}%P${FIELD}%B${SEP}`], {
	cwd: root,
	maxBuffer: 1 << 30,
	encoding: 'utf8',
});
const commits = log
	.split(SEP)
	.map((chunk) => chunk.replace(/^\n/, ''))
	.filter(Boolean)
	.map((chunk) => {
		const [sha, committed, authored, name, parents, message] = chunk.split(FIELD);
		return {
			sha,
			commit: { message, committer: { date: committed }, author: { date: authored, name } },
			parents: parents.trim() ? parents.trim().split(' ') : [],
		};
	});

// Match against the whole feed, not just the posted subset, so a commit is
// credited to the entry that best describes it rather than the best posted one.
const provenance = provenanceFromCommits(feed.filter((e) => e.type !== 'launch'), commits);

const entries = {};
let withCommits = 0;
for (const e of posted) {
	const p = provenance.get(entryKey(e));
	const m = p && p.compareUrl.match(/\/(?:compare\/([0-9a-f]+)\.\.\.([0-9a-f]+)|commit\/([0-9a-f]+))$/);
	if (m) withCommits++;
	entries[backfillHash(e)] = m ? `${p.count}:${(m[1] || m[3]).slice(0, 12)}${m[2] ? `:${m[2].slice(0, 12)}` : ''}` : 0;
}

console.log(`telegram posted-set ${telegram.size} keys (through ${through}); in the current feed ${posted.length}; with commits ${withCommits}; commits read ${commits.length}`);
if (Object.keys(entries).length !== posted.length) {
	console.error('Hash collision in the snapshot; widen backfillHash.');
	process.exit(1);
}
if (check) process.exit(0);

writeFileSync(
	outFile,
	JSON.stringify(
		{
			$comment:
				'Changelog entries that went out on the community Telegram channel before `through`, for the X lane backfill (api/_lib/changelog-push.js). Keys are backfillHash(entry), a short hash of "date:title". Value: 0, or "count:firstSha[:lastSha]", the commits behind the entry. Entries dated on or after `through` were posted by the Cloudflare Worker and count as Telegram-posted without a listing. Regenerate with scripts/changelog-x-backfill-snapshot.mjs.',
			generatedAt: new Date().toISOString(),
			through,
			entries,
		},
		null,
		'\t',
	) + '\n',
);
console.log(`wrote ${outFile}`);
