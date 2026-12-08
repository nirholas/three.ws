#!/usr/bin/env node
/**
 * Which brand moments moved $THREE trading volume: a brand replying to,
 * quoting or naming @trythreews, and our own partnership announcements.
 *
 * The company earns creator rewards on every $THREE trade, so the measure is
 * volume. The general study (scripts/x-volume-impact.mjs) credited the biggest
 * day on record to our reply to IBM. Read at the second, the volume started
 * after IBM's own reply to us, once traders began quoting it, and before our
 * reply. This script measures that class of event on its own.
 *
 * Usage:
 *   npm run x:archive:brands                  # measure from stored files: free, offline
 *   npm run x:archive:brands -- --pull        # paid: refresh brand interactions and who quoted them first
 *   npm run x:archive:brands -- --pull --budget 500   # cap on paid post reads (default 1000)
 *   npm run x:archive:brands -- --stdout      # print only, write nothing
 *
 * Reads:
 *   data/x-brand-accounts.json                          the brand handles to search
 *   data/x-research/<handle>.json                       our timeline from the X API, exact to the second
 *                                                       (node scripts/x-user-timeline.mjs <handle> --replies)
 *   data/x-archive/analysis/<handle>-three-candles.json $THREE 15-minute candles (npm run x:archive:volume)
 *   data/x-archive/analysis/<handle>-volume-impact.json the creator-rewards rate
 * Writes:
 *   data/x-archive/analysis/<handle>-brand-interactions.json  (--pull) brand posts, and when each quote of them landed
 *   data/x-archive/analysis/<handle>-brand-moments.json       every measured event, no post text of ours
 *
 * X API prices (docs.x.com pricing, 2026-11-26): $0.005 per post read. The pull
 * counts matches first (counts are not billed per post) and stops before reading
 * past --budget.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
	BAR_SECONDS,
	featureLifts,
	groupMoments,
	placeboMoments,
	summarizeLifts,
	unionExcess,
	volumeAt,
	volumeSeries,
	windowSum,
} from '../api/_lib/x-content/volume-impact.js';
import { resolveBearer, xGet } from './x-api-read.mjs';
import { PARTNERS, RELATIONSHIP, partnerOf } from './x-archive-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : null;
};

const HANDLE = (value('handle') || 'trythreews').toLowerCase();
const PULL = flag('pull');
const TO_STDOUT = flag('stdout');
const BUDGET = Number(value('budget') || 1000);
const SINCE = '2026-04-25T00:00:00Z';
const PRICE_POST = 0.005;
const QUERY_MAX = 1024;

const ACCOUNTS_FILE = path.join(REPO_ROOT, 'data', 'x-brand-accounts.json');
const TIMELINE_FILE = path.join(REPO_ROOT, 'data', 'x-research', `${HANDLE}.json`);
const ANALYSIS_DIR = path.join(REPO_ROOT, 'data', 'x-archive', 'analysis');
const CANDLE_FILE = path.join(ANALYSIS_DIR, `${HANDLE}-three-candles.json`);
const STUDY_FILE = path.join(ANALYSIS_DIR, `${HANDLE}-volume-impact.json`);
const INTERACTIONS_FILE = path.join(ANALYSIS_DIR, `${HANDLE}-brand-interactions.json`);
const OUT_FILE = path.join(ANALYSIS_DIR, `${HANDLE}-brand-moments.json`);

const round = (v, places = 2) => (v === null || v === undefined ? null : Math.round(v * 10 ** places) / 10 ** places + 0);
const median = (nums) => {
	if (!nums.length) return null;
	const s = [...nums].sort((x, y) => x - y);
	const mid = s.length >> 1;
	return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

async function readJson(file, { required = true, hint = '' } = {}) {
	try {
		return JSON.parse(await readFile(file, 'utf8'));
	} catch (err) {
		if (err.code === 'ENOENT' && !required) return null;
		if (err.code === 'ENOENT') throw new Error(`${path.relative(REPO_ROOT, file)} is missing. ${hint}`.trim());
		throw new Error(`${path.relative(REPO_ROOT, file)} is unreadable: ${err.message}`);
	}
}

// ── Pull (paid) ──────────────────────────────────────────────────────────────

function brandQueries(handles) {
	const target = `(to:${HANDLE} OR @${HANDLE} OR url:"x.com/${HANDLE}" OR url:"three.ws" OR "three.ws" OR threews OR retweets_of:${HANDLE})`;
	const queries = [];
	let group = [];
	const build = (list) => `(${list.map((h) => `from:${h}`).join(' OR ')}) ${target}`;
	for (const h of handles) {
		if (group.length && build([...group, h]).length > QUERY_MAX) {
			queries.push(build(group));
			group = [];
		}
		group.push(h);
	}
	if (group.length) queries.push(build(group));
	return queries;
}

async function countMatches(query, bearer) {
	let total = 0;
	let token;
	do {
		const page = await xGet('/tweets/counts/all', { query, start_time: SINCE, granularity: 'day', next_token: token }, bearer);
		total += page.meta?.total_tweet_count || 0;
		token = page.meta?.next_token;
	} while (token);
	return total;
}

async function searchAll(query, bearer) {
	const posts = [];
	const users = new Map();
	let token;
	do {
		const page = await xGet(
			'/tweets/search/all',
			{
				query,
				start_time: SINCE,
				max_results: 500,
				next_token: token,
				'tweet.fields': 'created_at,public_metrics,referenced_tweets,author_id,conversation_id',
				expansions: 'author_id',
				'user.fields': 'username,public_metrics',
			},
			bearer,
		);
		posts.push(...(page.data || []));
		for (const u of page.includes?.users || []) users.set(u.id, u);
		token = page.meta?.next_token;
		// Full-archive search allows one request a second.
		if (token) await new Promise((r) => setTimeout(r, 1100));
	} while (token);
	return { posts, users };
}

// When each quote of a post landed, and each repost of those quotes (the X API
// returns both), with the size of the account. No handles or text: the quoters
// are private individuals and often name other coins.
async function quoteTimes(postId, bearer, ledger) {
	const out = [];
	let token;
	do {
		const page = await xGet(
			`/tweets/${postId}/quote_tweets`,
			{ max_results: 100, pagination_token: token, 'tweet.fields': 'created_at,author_id', expansions: 'author_id', 'user.fields': 'public_metrics' },
			bearer,
		);
		const followers = new Map((page.includes?.users || []).map((u) => [u.id, u.public_metrics?.followers_count ?? null]));
		for (const q of page.data || []) out.push({ at: q.created_at, followers: followers.get(q.author_id) ?? null });
		ledger.reads += (page.data || []).length;
		token = page.meta?.next_token;
	} while (token);
	return out.sort((a, b) => a.at.localeCompare(b.at));
}

async function pull(accounts) {
	const bearer = await resolveBearer();
	const groups = Object.entries(accounts).filter(([k, v]) => !k.startsWith('$') && Array.isArray(v));
	const groupOf = new Map(groups.flatMap(([g, list]) => list.map((h) => [h.toLowerCase(), g])));
	const handles = groups.flatMap(([, list]) => list);
	const queries = brandQueries(handles);
	const ledger = { reads: 0 };

	let expected = 0;
	for (const q of queries) expected += await countMatches(q, bearer);
	console.log(`brand posts matching @${HANDLE} since ${SINCE.slice(0, 10)}: ${expected} across ${handles.length} accounts`);
	if (expected > BUDGET) throw new Error(`${expected} matches exceed --budget ${BUDGET}. Raise --budget or trim data/x-brand-accounts.json.`);

	const prior = (await readJson(INTERACTIONS_FILE, { required: false })) || { interactions: [] };
	const byId = new Map(prior.interactions.map((i) => [i.id, i]));
	for (const q of queries) {
		const { posts, users } = await searchAll(q, bearer);
		ledger.reads += posts.length;
		for (const p of posts) {
			const u = users.get(p.author_id);
			const username = u?.username || '';
			const group = groupOf.get(username.toLowerCase());
			if (!group) continue;
			const ref = (p.referenced_tweets || [])[0] || null;
			byId.set(p.id, {
				id: p.id,
				url: `https://x.com/${username}/status/${p.id}`,
				account: username,
				group,
				followers: u?.public_metrics?.followers_count ?? null,
				at: p.created_at,
				kind: ref ? ref.type : 'original',
				inResponseTo: ref ? ref.id : null,
				text: p.text,
				metrics: p.public_metrics,
				quotes: byId.get(p.id)?.quotes || [],
			});
		}
	}
	const remaining = BUDGET - ledger.reads;
	for (const interaction of byId.values()) {
		const expectedQuotes = interaction.metrics?.quote_count || 0;
		if (expectedQuotes > remaining) {
			console.warn(`  skipping quotes of ${interaction.url}: ${expectedQuotes} would pass --budget`);
			continue;
		}
		interaction.quotes = await quoteTimes(interaction.id, bearer, ledger);
	}
	const doc = {
		$comment: `Posts by the accounts in data/x-brand-accounts.json that replied to, quoted, reposted, linked or named @${HANDLE}, from the X API full-archive search, and when each quote of them, or repost of such a quote, landed (time and the account's follower count only). Written by \`npm run x:archive:brands -- --pull\`.`,
		handle: HANDLE,
		since: SINCE,
		pulledAt: new Date().toISOString(),
		accountsSearched: handles.length,
		interactions: [...byId.values()].sort((a, b) => a.at.localeCompare(b.at)),
	};
	if (!TO_STDOUT) await writeFile(INTERACTIONS_FILE, JSON.stringify(doc, null, '\t') + '\n');
	console.log(`paid reads: ${ledger.reads} posts, about $${(ledger.reads * PRICE_POST).toFixed(3)}`);
	return doc;
}

// ── Measure ──────────────────────────────────────────────────────────────────

function volumeBrief(v) {
	const pick = (h) => (h ? { lift: h.lift, net: h.net, multiple: round(2 ** h.lift, 1), afterUsd: Math.round(h.after), usualUsd: Math.round(h.expected), excessUsd: Math.round(h.excess) } : null);
	return { h1: pick(v.h1), h4: pick(v.h4), h24: pick(v.h24) };
}

// 15-minute bars from an hour before to four hours after, with how many quotes
// (and reposts of them) landed in each: the shape of a quote cascade against the volume.
function cascade(series, atSec, quotes) {
	const start = Math.floor(atSec / BAR_SECONDS) * BAR_SECONDS - 3600;
	const bars = [];
	for (let t = start; t < start + 5 * 3600; t += BAR_SECONDS) {
		const usd = windowSum(series, t, t + BAR_SECONDS);
		const q = quotes.filter((x) => {
			const s = Date.parse(x.at) / 1000;
			return s >= t && s < t + BAR_SECONDS;
		}).length;
		bars.push({ at: new Date(t * 1000).toISOString().slice(0, 16) + 'Z', usd: usd === null ? null : Math.round(usd), quotes: q });
	}
	return bars;
}

async function measure(interactionsDoc) {
	const candleDoc = await readJson(CANDLE_FILE, { hint: 'Run `npm run x:archive:volume` first: it archives the candles.' });
	const candles = candleDoc.candles.map((c) => (Array.isArray(c) ? { t: c[0], v: c[5] } : c));
	const series = volumeSeries(candles, BAR_SECONDS);
	const study = await readJson(STUDY_FILE, { required: false });
	const solPerUsd = (study?.rewards?.solPerThousandUsd || 0) / 1000;
	const timeline = await readJson(TIMELINE_FILE, { hint: `Pull it with \`node scripts/x-user-timeline.mjs ${HANDLE} --replies --max 3200\`.` });

	// Head posts only: a reply sits under someone else's post and reaches far fewer people.
	const heads = timeline.posts
		.filter((p) => !String(p.kind).includes('replied_to'))
		.map((p) => ({
			id: p.id,
			url: p.url,
			atSec: Math.floor(Date.parse(p.createdAt) / 1000),
			partner: partnerOf(p.text),
			impressions: p.metrics?.impression_count ?? null,
			quotes: p.metrics?.quote_count ?? null,
			likes: p.metrics?.like_count ?? null,
		}))
		.filter((p) => p.atSec * 1 >= series.start);
	const allPostSecs = timeline.posts.map((p) => Math.floor(Date.parse(p.createdAt) / 1000));

	const moments = groupMoments(heads).map((m) => ({ ...m, partner: m.posts.find((p) => p.partner)?.partner || null, volume: volumeAt(series, m.atSec) }));
	const measured = moments.filter((m) => m.volume.h4);
	const partnerMoments = measured.filter((m) => m.partner);
	const otherMoments = measured.filter((m) => !m.partner);
	const isPartner = [{ key: 'partnership', label: 'Partnership announcement', test: (r) => Boolean(r.partner) }];
	const comparison = {};
	for (const key of ['h1', 'h4', 'h24']) {
		comparison[key] = {
			lift: featureLifts(measured, isPartner, { key, metric: 'lift' })[0],
			net: featureLifts(measured, isPartner, { key, metric: 'net' })[0],
		};
	}
	const placebo = placeboMoments(series, partnerMoments.map((m) => m.atSec), allPostSecs);

	const partnershipPosts = heads
		.filter((p) => p.partner)
		.map((p) => {
			const v = volumeAt(series, p.atSec);
			return {
				id: p.id,
				url: p.url,
				at: new Date(p.atSec * 1000).toISOString(),
				partner: p.partner,
				impressions: p.impressions,
				quotes: p.quotes,
				likes: p.likes,
				volume: volumeBrief(v),
				rewardsSol4h: v.h4 ? round(Math.max(0, v.h4.excess) * solPerUsd, 1) : null,
			};
		})
		.filter((p) => p.volume.h4);

	const brandEvents = (interactionsDoc?.interactions || []).map((i) => {
		const atSec = Math.floor(Date.parse(i.at) / 1000);
		const v = volumeAt(series, atSec);
		const quotes = i.quotes || [];
		const within = (s) => quotes.filter((q) => Date.parse(q.at) / 1000 - atSec <= s).length;
		return {
			id: i.id,
			url: i.url,
			account: i.account,
			group: i.group,
			at: i.at,
			kind: i.kind,
			text: i.text,
			impressions: i.metrics?.impression_count ?? null,
			quoteCount: i.metrics?.quote_count ?? null,
			cascadePosts: quotes.length,
			cascadeWithin1h: within(3600),
			cascadeWithin4h: within(4 * 3600),
			firstQuoteAt: quotes[0]?.at || null,
			volume: volumeBrief(v),
			rewardsSol4h: v.h4 ? round(Math.max(0, v.h4.excess) * solPerUsd, 1) : null,
			cascade: cascade(series, atSec, quotes),
		};
	});

	// Totals use the union of the 4-hour windows, so posts a few hours apart do not
	// claim the same trading twice.
	const totalExcess = (rows) => unionExcess(series, rows.map((r) => Math.floor(Date.parse(r.at) / 1000))).excess;
	const byPartner = {};
	for (const p of partnershipPosts) (byPartner[p.partner] ||= []).push(p);
	const partners = Object.entries(byPartner)
		.map(([partner, rows]) => {
			const excess = totalExcess(rows);
			return { partner, posts: rows.length, medianH4Multiple: round(2 ** median(rows.map((r) => r.volume.h4.lift)), 1), excessUsd4h: Math.round(excess), rewardsSol4h: round(Math.max(0, excess) * solPerUsd, 1) };
		})
		.sort((a, b) => b.excessUsd4h - a.excessUsd4h);

	return {
		generatedAt: new Date().toISOString(),
		handle: HANDLE,
		sources: {
			timeline: path.relative(REPO_ROOT, TIMELINE_FILE),
			timelinePosts: timeline.posts.length,
			interactions: interactionsDoc ? path.relative(REPO_ROOT, INTERACTIONS_FILE) : null,
			accountsSearched: interactionsDoc?.accountsSearched ?? null,
			candles: path.relative(REPO_ROOT, CANDLE_FILE),
			candlesThrough: new Date(series.end * 1000).toISOString(),
		},
		method: {
			event: 'A head post (original or quote; replies excluded) or a brand post, measured with volumeAt from api/_lib/x-content/volume-impact.js: volume in the bars after it against the median of the same window on the previous 7 days (lift, log2), and net of the same measure for the window before it.',
			partnership: `A head post that names a partner (${PARTNERS.map((p) => p.name).join(', ')}) and says what the relationship is (${RELATIONSHIP.source}).`,
			moments: 'Head posts within an hour of each other form one moment; a moment is a partnership moment when any post in it is one.',
			totals: 'Partner and overall totals take the union of the 4-hour windows after the posts (unionExcess), so trading in hours two posts share is counted once.',
			rewards: `Excess USD x ${study?.rewards?.solPerThousandUsd ?? '?'} SOL per $1,000, the creator fee wallet's last-30-day rate from ${path.relative(REPO_ROOT, STUDY_FILE)}.`,
		},
		rewardsSolPerThousandUsd: study?.rewards?.solPerThousandUsd ?? null,
		counts: { headPosts: heads.length, moments: measured.length, partnershipMoments: partnerMoments.length, partnershipPosts: partnershipPosts.length, brandEvents: brandEvents.length },
		summary: {
			partnershipMoments: summarizeLifts(partnerMoments, 'h4'),
			otherMoments: summarizeLifts(otherMoments, 'h4'),
			partnershipPlacebo: summarizeLifts(placebo, 'h4'),
			partnershipExcessUsd4h: Math.round(totalExcess(partnershipPosts)),
			brandExcessUsd4h: Math.round(totalExcess(brandEvents)),
		},
		comparison,
		partners,
		brandEvents,
		partnershipPosts,
	};
}

function print(doc) {
	const f = (x) => (x === null || x === undefined ? '    .' : `${x >= 0 ? '+' : ''}${x.toFixed(2)}`);
	const usd = (x) => (x === null || x === undefined ? '.' : `$${Math.round(x).toLocaleString('en-US')}`);
	console.log(`\n@${doc.handle}: ${doc.counts.headPosts} head posts, ${doc.counts.moments} measured moments, ${doc.counts.partnershipMoments} with a partnership announcement`);
	const s = doc.summary;
	console.log(`\n4h volume vs usual (median multiple, share that doubled):`);
	console.log(`  partnership moments  ${s.partnershipMoments.medianMultiple}x  ${Math.round(s.partnershipMoments.doubledShare * 100)}%  (n=${s.partnershipMoments.measured})`);
	console.log(`  other moments        ${s.otherMoments.medianMultiple}x  ${Math.round(s.otherMoments.doubledShare * 100)}%  (n=${s.otherMoments.measured})`);
	console.log(`  same hour, no post   ${s.partnershipPlacebo.medianMultiple}x  ${Math.round(s.partnershipPlacebo.doubledShare * 100)}%  (n=${s.partnershipPlacebo.measured})`);
	console.log(`\npartnership vs other moments, log2 difference [95% interval]:`);
	for (const [key, c] of Object.entries(doc.comparison)) {
		console.log(`  ${key.padEnd(4)} raw ${f(c.lift.liftDiff)} [${f(c.lift.ci95?.[0])}, ${f(c.lift.ci95?.[1])}]${c.lift.clear ? ' clear' : ''}   net ${f(c.net.liftDiff)} [${f(c.net.ci95?.[0])}, ${f(c.net.ci95?.[1])}]${c.net.clear ? ' clear' : ''}`);
	}
	console.log(`\nbrand posts about @${doc.handle} (${doc.sources.accountsSearched ?? '?'} accounts searched): ${doc.brandEvents.length}`);
	for (const b of doc.brandEvents) {
		console.log(`  ${b.at.slice(0, 16)} @${b.account} ${b.kind}: ${JSON.stringify(b.text.slice(0, 60))}`);
		console.log(`    4h ${b.volume.h4?.multiple ?? '.'}x usual, excess ${usd(b.volume.h4?.excessUsd)}, ~${b.rewardsSol4h ?? '.'} SOL; ${b.quoteCount} quotes; ${b.cascadePosts} quotes and reposts of them, ${b.cascadeWithin1h} in the first hour, ${b.cascadeWithin4h} in four, first at ${b.firstQuoteAt?.slice(11, 16) ?? '.'}`);
	}
	console.log(`\nby partner (our announcements, 4h excess):`);
	for (const p of doc.partners) console.log(`  ${p.partner.padEnd(14)} ${String(p.posts).padStart(3)} posts  median ${String(p.medianH4Multiple).padStart(5)}x  ${usd(p.excessUsd4h).padStart(11)}  ~${p.rewardsSol4h} SOL`);
	console.log(`\ntotal 4h excess: brand posts ${usd(s.brandExcessUsd4h)}, all our partnership posts ${usd(s.partnershipExcessUsd4h)}`);
}

const accounts = await readJson(ACCOUNTS_FILE);
const interactionsDoc = PULL ? await pull(accounts) : await readJson(INTERACTIONS_FILE, { required: false });
const doc = await measure(interactionsDoc);
print(doc);
if (!TO_STDOUT) {
	await writeFile(OUT_FILE, JSON.stringify(doc, null, '\t') + '\n');
	console.log(`\nwrote ${path.relative(REPO_ROOT, OUT_FILE)}`);
}
