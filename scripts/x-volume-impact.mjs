#!/usr/bin/env node
/**
 * Which @trythreews posts moved $THREE trading volume, matched to the minute.
 *
 * Usage:
 *   node scripts/x-volume-impact.mjs            # write data/x-archive/analysis/<handle>-volume-impact.json
 *   node scripts/x-volume-impact.mjs --stdout   # print the summary, write nothing
 *
 * Volume, not price, is the measure: how much more trading followed a post. For
 * every own post this measures the USD traded on the pool in the 1h, 4h and 24h
 * after it against what the same window carried at the same time of day over
 * the previous week (api/_lib/x-content/volume-impact.js has the method and
 * why). Posts within an hour of each other count as one moment.
 *
 * Two groups are measured apart: timeline posts (originals and quotes), and
 * replies sent with no timeline post within the hour either side, so a reply's
 * number is never the head post's volume.
 *
 * Posts come from the X API catalog (data/x-research/<handle>.json, kept by
 * scripts/x-user-timeline.mjs) merged with every timeline scrape in
 * data/x-archive and data/archives (which still hold posts deleted since) and
 * the pipeline's stored outcomes in Postgres (app_settings.x_content_outcomes:
 * whether a person or the pipeline wrote the post) when DATABASE_URL is set.
 * api/_lib/x-content/volume-study.js does the merge. Candles come from the
 * archive npm run x:archive:price keeps, topped up from GeckoTerminal and merged
 * back.
 *
 * Writes two files. data/x-archive/analysis/<handle>-volume-impact.json carries
 * links, times, features and numbers, never the copy. public/data/<handle>-volume-impact.json
 * feeds the /oracle/x-impact page: hourly bars, every measured moment and a
 * short excerpt per post, withheld (null) for any post naming another coin's
 * ticker or a token address (publicExcerpt in volume-study.js).
 */

import { readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ARCHIVE_DIR, TOPICS, listArchiveFiles, mergeScrapes, readScrapeFile, topicsOf } from './x-archive-lib.mjs';
import { BAR_SECONDS, THREE_MINT, loadSeries, mergeCandles, packBars, unpackBars } from '../api/_lib/x-content/price-impact.js';
import { catalogRow, mergeRows, percentileAmong, publicExcerpt, replyOnlyRows, rollupBars, scrapeRow, spearman, storedRow, verdictOf } from '../api/_lib/x-content/volume-study.js';
import {
	BASELINE_DAYS,
	FLOOR_USD,
	MOMENT_GAP_SECONDS,
	featureLifts,
	groupMoments,
	placeboMoments,
	quietMoments,
	suggestedWeight,
	summarizeLifts,
	volumeAt,
	volumeSeries,
} from '../api/_lib/x-content/volume-impact.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');

for (const envFile of ['.env.local', '.env']) {
	try {
		for (const line of readFileSync(path.resolve(REPO_ROOT, envFile), 'utf8').split('\n')) {
			const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
			if (!m || process.env[m[1]]) continue;
			process.env[m[1]] = m[2].trim().replace(/^(["'])(.*)\1$/, '$2');
		}
	} catch {
		// Absent env files are normal outside a configured checkout.
	}
}

const args = process.argv.slice(2);
const HANDLE = 'trythreews';
const TO_STDOUT = args.includes('--stdout');
const CANDLE_FILE = path.resolve(REPO_ROOT, ARCHIVE_DIR, 'analysis', `${HANDLE}-three-candles.json`);
const OUT_FILE = path.resolve(REPO_ROOT, ARCHIVE_DIR, 'analysis', `${HANDLE}-volume-impact.json`);
const PAGE_FILE = path.resolve(REPO_ROOT, 'public', 'data', `${HANDLE}-volume-impact.json`);
const CATALOG_FILE = path.resolve(REPO_ROOT, 'data', 'x-research', `${HANDLE}.json`);
const SCRAPE_DIRS = [ARCHIVE_DIR, path.join(ARCHIVE_DIR, 'analysis'), 'data/archives'];
const DAY = 86_400;
// The account sends several times a day, so ordinary moments are those with
// nothing sent for 3 hours either side. Six hours gave the same conclusions on
// half the placebo rows (227 against 414 on 2026-12-09).
const QUIET_CLEAR_SECONDS = 3 * 3600;

async function readJson(file) {
	try {
		return JSON.parse(await readFile(file, 'utf8'));
	} catch (err) {
		if (err.code === 'ENOENT') return null;
		throw new Error(`${path.relative(REPO_ROOT, file)} is unreadable: ${err.message}`);
	}
}

// ── Posts ────────────────────────────────────────────────────────────────────

// Own posts and replies from every scrape; reposts are someone else's copy.
async function loadScrapedPosts() {
	const scrapes = [];
	for (const dir of SCRAPE_DIRS) {
		for (const file of await listArchiveFiles(path.resolve(REPO_ROOT, dir))) {
			const name = path.basename(file);
			if (!name.startsWith(`${HANDLE}-`) && !name.startsWith(`${HANDLE}_tweets_`)) continue;
			if (/-articles-|-engagement|-candles|-volume-impact|-brand-/.test(name)) continue;
			scrapes.push(await readScrapeFile(file));
		}
	}
	return mergeScrapes(scrapes)
		.posts.filter((p) => p.isOwn && !p.isRetweet)
		.map(scrapeRow);
}

async function loadCatalog() {
	const catalog = await readJson(CATALOG_FILE);
	if (!catalog?.posts?.length) throw new Error(`${path.relative(REPO_ROOT, CATALOG_FILE)} has no posts: run node scripts/x-user-timeline.mjs ${HANDLE} --replies`);
	const rows = catalog.posts.map(catalogRow);
	return { rows, fromSec: Math.min(...rows.map((r) => r.atSec)), updatedAt: catalog.updatedAt };
}

// The pipeline's own read of the timeline: who wrote each post, hand or pipeline.
async function loadStoredOutcomes() {
	if (!process.env.DATABASE_URL) return [];
	const { neon } = await import('@neondatabase/serverless');
	const sql = neon(process.env.DATABASE_URL);
	const [row] = await sql`SELECT value FROM app_settings WHERE key = 'x_content_outcomes'`;
	return (row?.value?.posts || []).filter((p) => p.link === 'head').map(storedRow);
}

// ── Candles ──────────────────────────────────────────────────────────────────

async function loadCandles() {
	const archived = await readJson(CANDLE_FILE);
	const archivedBars = archived?.mint === THREE_MINT ? unpackBars(archived.candles) : [];
	const fromSec = archivedBars.length ? archivedBars[archivedBars.length - 1].t - DAY : Math.floor(Date.now() / 1000) - 180 * DAY;
	const fresh = await loadSeries({ mint: THREE_MINT, fromSec, rateLimitRetries: 5 });
	const samePool = archived?.pool === fresh.pool;
	const candles = mergeCandles(samePool ? archivedBars : [], fresh.candles);
	if (candles.length < 2) throw new Error('GeckoTerminal returned no $THREE candles');
	return { pool: fresh.pool, candles, freshBars: fresh.candles.length, archivedBars: samePool ? archivedBars.length : 0 };
}

// ── Features ─────────────────────────────────────────────────────────────────

const OTHER_CASHTAG = /\$(?!THREE\b)[A-Za-z][A-Za-z0-9]{1,9}\b/;
const hourUtc = (sec) => new Date(sec * 1000).getUTCHours();
const dayUtc = (sec) => new Date(sec * 1000).getUTCDay();

function describeMoment(m, group) {
	const text = m.posts.map((p) => p.text).join('\n\n');
	const topics = new Set(m.posts.flatMap((p) => topicsOf({ text: p.text })));
	const sum = (k) => (m.posts.some((p) => Number.isFinite(p[k])) ? m.posts.reduce((a, p) => a + (Number.isFinite(p[k]) ? p[k] : 0), 0) : null);
	return {
		atSec: m.atSec,
		at: new Date(m.atSec * 1000).toISOString(),
		group,
		posts: m.posts.map((p) => ({
			id: p.id,
			url: `https://x.com/${HANDLE}/status/${p.id}`,
			at: new Date(p.atSec * 1000).toISOString(),
			kind: p.kind,
			quote: p.quote,
			thread: p.thread,
			deleted: p.deleted,
			likes: p.likes,
			reposts: p.reposts,
			replies: p.replies,
			impressions: p.impressions,
			text: p.text,
		})),
		excerpt: m.posts[0].text.replace(/\s+/g, ' ').trim().slice(0, 160),
		text,
		topics: [...topics],
		video: m.posts.some((p) => p.video),
		image: m.posts.some((p) => p.image),
		link: m.posts.some((p) => p.link),
		threeCashtag: /\$THREE\b/.test(text),
		otherCashtag: OTHER_CASHTAG.test(text),
		mentionsAccount: /(^|\s)@\w{2,}/.test(text),
		long: m.posts.some((p) => p.text.length > 280),
		burst: m.posts.length > 1,
		thread: m.posts.some((p) => p.thread),
		quote: m.posts.some((p) => p.quote),
		deleted: m.posts.every((p) => p.deleted),
		source: m.posts.some((p) => p.source === 'hand') ? 'hand' : m.posts.some((p) => p.source === 'pipeline') ? 'pipeline' : null,
		hourUtc: hourUtc(m.atSec),
		weekend: [0, 6].includes(dayUtc(m.atSec)),
		likes: sum('likes'),
		reposts: sum('reposts'),
		impressions: sum('impressions'),
	};
}

const quartileAbove = (rows, key) => {
	const vals = rows.map((r) => r[key]).filter(Number.isFinite).sort((a, b) => a - b);
	return vals.length >= 8 ? vals[Math.floor(vals.length * 0.75)] : Infinity;
};

function featureSet(rows) {
	const topLikes = quartileAbove(rows, 'likes');
	const topImpressions = quartileAbove(rows, 'impressions');
	const known = (key) => (r) => r[key] !== null;
	return [
		...TOPICS.map((t) => ({ key: `topic:${t.key}`, label: `Topic: ${t.label}`, test: (r) => r.topics.includes(t.key) })),
		{ key: 'video', label: 'Has a video', test: (r) => r.video },
		{ key: 'image', label: 'Has an image (no video)', test: (r) => r.image && !r.video },
		{ key: 'no_media', label: 'No media at all', test: (r) => !r.video && !r.image },
		{ key: 'link', label: 'Carries a link', test: (r) => r.link },
		{ key: 'three_cashtag', label: 'Names $THREE', test: (r) => r.threeCashtag },
		{ key: 'other_cashtag', label: "Names another coin's ticker (a partner or integration)", test: (r) => r.otherCashtag },
		{ key: 'mentions', label: 'Tags another account', test: (r) => r.mentionsAccount },
		{ key: 'long', label: 'Over 280 characters', test: (r) => r.long },
		{ key: 'burst', label: 'Two or more posts within the hour', test: (r) => r.burst },
		{ key: 'hand', label: 'Written by hand (not the pipeline)', test: (r) => r.source === 'hand', only: known('source') },
		{ key: 'us_hours', label: 'Sent 13:00 to 22:59 UTC (US day)', test: (r) => r.hourUtc >= 13 && r.hourUtc <= 22 },
		{ key: 'asia_hours', label: 'Sent 00:00 to 07:59 UTC (Asia day)', test: (r) => r.hourUtc <= 7 },
		{ key: 'weekend', label: 'Sent on a weekend (UTC)', test: (r) => r.weekend },
		...[0, 3, 6, 9, 12, 15, 18, 21].map((h) => ({
			key: `utc_${String(h).padStart(2, '0')}`,
			label: `Sent ${String(h).padStart(2, '0')}:00 to ${String(h + 2).padStart(2, '0')}:59 UTC`,
			test: (r) => r.hourUtc >= h && r.hourUtc < h + 3,
		})),
		{ key: 'top_likes', label: 'Top quarter by likes', test: (r) => Number.isFinite(r.likes) && r.likes >= topLikes, only: known('likes') },
		{ key: 'top_impressions', label: 'Top quarter by impressions', test: (r) => Number.isFinite(r.impressions) && r.impressions >= topImpressions, only: known('impressions') },
	];
}

// What can set one reply apart from another: whether it continues the
// account's own thread or answers someone else, what it carries, its reach.
function replyFeatureSet(rows) {
	const topLikes = quartileAbove(rows, 'likes');
	const topImpressions = quartileAbove(rows, 'impressions');
	return [
		{ key: 'thread', label: "Continues the account's own thread", test: (r) => r.thread },
		{ key: 'to_others', label: 'Answers another account', test: (r) => !r.thread },
		{ key: 'video', label: 'Has a video', test: (r) => r.video },
		{ key: 'image', label: 'Has an image (no video)', test: (r) => r.image && !r.video },
		{ key: 'link', label: 'Carries a link', test: (r) => r.link },
		{ key: 'three_cashtag', label: 'Names $THREE', test: (r) => r.threeCashtag },
		{ key: 'burst', label: 'Two or more replies within the hour', test: (r) => r.burst },
		{ key: 'us_hours', label: 'Sent 13:00 to 22:59 UTC (US day)', test: (r) => r.hourUtc >= 13 && r.hourUtc <= 22 },
		{ key: 'top_likes', label: 'Top quarter by likes', test: (r) => Number.isFinite(r.likes) && r.likes >= topLikes, only: (r) => r.likes !== null },
		{ key: 'top_impressions', label: 'Top quarter by impressions', test: (r) => Number.isFinite(r.impressions) && r.impressions >= topImpressions, only: (r) => r.impressions !== null },
	];
}

// A feature is only compared among rows where it can be known: "written by
// hand" means nothing for a scraped post the pipeline never recorded.
function featureLiftsAll(rows, features, key, metric) {
	return features
		.flatMap((f) => featureLifts(f.only ? rows.filter(f.only) : rows, [f], { key, metric }))
		.sort((x, y) => (y.liftDiff ?? -Infinity) - (x.liftDiff ?? -Infinity));
}

// ── Run ──────────────────────────────────────────────────────────────────────

const [scraped, stored, catalog, series0] = await Promise.all([loadScrapedPosts(), loadStoredOutcomes(), loadCatalog(), loadCandles()]);
const everything = mergeRows({ catalog: catalog.rows, scraped, stored }, catalog.fromSec);
const posts = everything.filter((r) => r.kind === 'post');
const replyOnly = replyOnlyRows(everything);
const { pool, candles } = series0;
const series = volumeSeries(candles, BAR_SECONDS);
const day = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
console.log(`candles: ${series0.freshBars} fresh from GeckoTerminal, ${series0.archivedBars} from the archive, ${candles.length} merged`);
console.log(`series ${new Date(series.start * 1000).toISOString()} to ${new Date(series.end * 1000).toISOString()}`);
console.log(
	`sends: ${everything.length} (${catalog.rows.length} in the API catalog, ${scraped.length} scraped, ${stored.length} stored), ${day(everything[0].atSec)} to ${day(everything.at(-1).atSec)}; ` +
		`${posts.length} timeline posts (${posts.filter((p) => p.deleted).length} deleted since), ${everything.length - posts.length} replies, ${replyOnly.length} of them clear of any timeline post`,
);

const moments = groupMoments(posts, MOMENT_GAP_SECONDS).map((m) => ({ ...describeMoment(m, 'post'), volume: volumeAt(series, m.atSec) }));
const replyMoments = groupMoments(replyOnly, MOMENT_GAP_SECONDS).map((m) => ({ ...describeMoment(m, 'reply'), volume: volumeAt(series, m.atSec) }));
const measured = moments.filter((m) => m.volume.h4);
const replyMeasured = replyMoments.filter((m) => m.volume.h4);
// Ordinary moments are clear of everything the account sent, replies
// included: a control that held replies would hide whatever replies do.
const sendSecs = everything.map((p) => p.atSec);
const quiet = quietMoments(series, sendSecs, { clearSeconds: QUIET_CLEAR_SECONDS });
const placebo = placeboMoments(
	series,
	moments.map((m) => m.atSec),
	sendSecs,
	{ clearSeconds: QUIET_CLEAR_SECONDS },
);
const replyPlacebo = placeboMoments(
	series,
	replyMoments.map((m) => m.atSec),
	sendSecs,
	{ clearSeconds: QUIET_CLEAR_SECONDS },
);

// Each moment placed among the ordinary moments of the same horizon: the share
// of ordinary moments whose lift it beat, and the one-word verdict that follows.
const quietSorted = {};
for (const key of ['h1', 'h4', 'h24']) {
	quietSorted[key] = quiet
		.map((q) => q.volume[key]?.lift)
		.filter(Number.isFinite)
		.sort((a, b) => a - b);
}
for (const m of [...moments, ...replyMoments]) {
	m.rank = {};
	for (const key of ['h1', 'h4', 'h24']) {
		const percentile = m.volume[key] ? percentileAmong(quietSorted[key], m.volume[key].lift) : null;
		m.rank[key] = { percentile, verdict: verdictOf(m.volume[key], percentile) };
	}
}

const versus = (subject, control, key, metric) =>
	featureLifts(
		[...subject.map((m) => ({ ...m, isPost: true })), ...control.map((q) => ({ ...q, isPost: false }))],
		[{ key: 'post', label: 'A post went out', test: (r) => r.isPost }],
		{ key, metric },
	)[0];
const horizonsOf = (subject, subjectPlacebo) => {
	const out = {};
	for (const key of ['h1', 'h4', 'h24']) {
		out[key] = {
			posts: summarizeLifts(subject, key),
			placebo: summarizeLifts(subjectPlacebo, key),
			quiet: summarizeLifts(quiet, key),
			postVsPlacebo: versus(subject, subjectPlacebo, key, 'lift'),
			postVsPlaceboNet: versus(subject, subjectPlacebo, key, 'net'),
			postVsQuiet: versus(subject, quiet, key, 'lift'),
		};
	}
	return out;
};
const horizons = horizonsOf(moments, placebo);
const replyHorizons = horizonsOf(replyMoments, replyPlacebo);

// Does reach buy volume? Rank correlation between a moment's impressions (and
// likes) and its lift, over the moments where X reported the metric.
const reachOf = (rows) => {
	const out = {};
	for (const metric of ['impressions', 'likes']) {
		for (const key of ['h4', 'h24']) {
			const pairs = rows.filter((m) => Number.isFinite(m[metric]) && m.volume[key]);
			out[`${metric}_${key}`] = {
				n: pairs.length,
				rho: spearman(
					pairs.map((m) => m[metric]),
					pairs.map((m) => m.volume[key].lift),
				),
			};
		}
	}
	return out;
};
const reach = { posts: reachOf(measured), replies: reachOf(replyMeasured) };

const features = featureSet(measured);
const featuresBy = {};
for (const key of ['h4', 'h24']) for (const metric of ['lift', 'net']) featuresBy[`${key}_${metric}`] = featureLiftsAll(measured, features, key, metric);
const replyFeatures = replyFeatureSet(replyMeasured);
const replyFeaturesBy = {};
for (const key of ['h4', 'h24']) for (const metric of ['lift', 'net']) replyFeaturesBy[`${key}_${metric}`] = featureLiftsAll(replyMeasured, replyFeatures, key, metric);

// The changelog X lane's ranking patterns (data/changelog-x-priority.json),
// measured on the same moments: every rule and every pattern listed as having
// no effect, so a weight there is always a rerun of this script, not a guess.
const priorityFile = JSON.parse(readFileSync(path.resolve(REPO_ROOT, 'data', 'changelog-x-priority.json'), 'utf8'));
const withText = measured.filter((m) => m.text.trim());
const priorityRules = [...(priorityFile.rules || []), ...(priorityFile.measuredNoEffect || [])]
	.filter((r) => r.pattern)
	.map((r) => {
		const feature = [{ key: r.pattern, label: r.pattern, test: (m) => new RegExp(r.pattern, 'i').test(m.text) }];
		const at = (key, metric) => featureLifts(withText, feature, { key, metric })[0];
		const h4Lift = at('h4', 'lift');
		const h4Net = at('h4', 'net');
		const h24Lift = at('h24', 'lift');
		const brief = (f) => ({ with: f.with, diff: f.liftDiff, ci95: f.ci95, clear: f.clear });
		return { pattern: r.pattern, weightNow: r.weight ?? 0, suggestedWeight: suggestedWeight(h4Lift, h4Net), h4Lift: brief(h4Lift), h4Net: brief(h4Net), h24Lift: brief(h24Lift) };
	});

// Hour of day: median 4h lift of posts sent in each 3-hour UTC block, beside
// what an ordinary moment in that block does.
const hourBlocks = [];
for (let h = 0; h < 24; h += 3) {
	const inBlock = (sec) => hourUtc(sec) >= h && hourUtc(sec) < h + 3;
	hourBlocks.push({
		utc: `${String(h).padStart(2, '0')}:00-${String(h + 2).padStart(2, '0')}:59`,
		posts: summarizeLifts(
			measured.filter((m) => inBlock(m.atSec)),
			'h4',
		),
		quiet: summarizeLifts(
			quiet.filter((q) => inBlock(q.atSec)),
			'h4',
		),
	});
}

// The analysis file never carries copy (see the header): post rows without text.
const linksOnly = (list) => list.map(({ text, ...p }) => p);
const top = (key, n = 15, from = moments) =>
	[...from]
		.filter((m) => m.volume[key])
		.sort((a, b) => b.volume[key].excess - a.volume[key].excess)
		.slice(0, n)
		.map((m) => ({
			at: m.at,
			posts: linksOnly(m.posts),
			topics: m.topics,
			video: m.video,
			source: m.source,
			impressions: m.impressions,
			likes: m.likes,
			...m.volume[key],
			multiple: Math.round(((m.volume[key].after + FLOOR_USD) / (m.volume[key].expected + FLOOR_USD)) * 100) / 100,
		}));

const doc = {
	generatedAt: new Date().toISOString(),
	handle: HANDLE,
	mint: THREE_MINT,
	pool,
	method: {
		barSeconds: BAR_SECONDS,
		momentGapSeconds: MOMENT_GAP_SECONDS,
		baselineDays: BASELINE_DAYS,
		floorUsd: FLOOR_USD,
		lift: 'log2((after + floor) / (median same-window volume on the previous days + floor)); 1.0 = twice the usual volume',
		module: 'api/_lib/x-content/volume-impact.js',
	},
	series: { from: new Date(series.start * 1000).toISOString(), to: new Date(series.end * 1000).toISOString(), bars: candles.length },
	counts: {
		sends: everything.length,
		catalog: catalog.rows.length,
		posts: posts.length,
		deleted: posts.filter((p) => p.deleted).length,
		replies: everything.length - posts.length,
		replyOnly: replyOnly.length,
		moments: moments.length,
		measured: measured.length,
		replyMoments: replyMoments.length,
		replyMeasured: replyMeasured.length,
		placebo: placebo.length,
		replyPlacebo: replyPlacebo.length,
		quiet: quiet.length,
		quietClearSeconds: QUIET_CLEAR_SECONDS,
	},
	horizons,
	features: featuresBy,
	reach,
	priorityRules: { moments: withText.length, rules: priorityRules },
	hourBlocks,
	verdicts: verdictCounts(moments),
	top: { h4: top('h4'), h24: top('h24') },
	replies: {
		horizons: replyHorizons,
		features: replyFeaturesBy,
		verdicts: verdictCounts(replyMoments),
		top: { h4: top('h4', 15, replyMoments), h24: top('h24', 15, replyMoments) },
	},
	moments: moments.map(({ atSec, excerpt, text, posts: list, ...m }) => ({ ...m, posts: linksOnly(list) })),
	replyMoments: replyMoments.map(({ atSec, excerpt, text, posts: list, ...m }) => ({ ...m, posts: linksOnly(list) })),
};

function verdictCounts(rows) {
	const out = {};
	for (const key of ['h1', 'h4', 'h24']) {
		out[key] = { moved: 0, rode: 0, flat: 0, quiet: 0, unmeasured: 0 };
		for (const m of rows) out[key][m.rank[key].verdict || 'unmeasured'] += 1;
	}
	return out;
}

// What the /oracle/x-impact page draws: hourly bars, every measured moment with
// its posts (a gated excerpt, never the full copy), and the summaries.
const brief = (f) => ({ key: f.key, label: f.label, with: f.with, without: f.without, diff: f.liftDiff, ci95: f.ci95, clear: f.clear, medianWith: f.medianLiftWith, medianWithout: f.medianLiftWithout });
const pageMoment = (m) => ({
	at: m.at,
	group: m.group,
	hourUtc: m.hourUtc,
	topics: m.topics,
	video: m.video,
	image: m.image,
	link: m.link,
	thread: m.thread,
	source: m.source,
	likes: m.likes,
	reposts: m.reposts,
	impressions: m.impressions,
	volume: Object.fromEntries(
		Object.entries(m.volume).map(([key, v]) => [key, v && { after: Math.round(v.after), expected: Math.round(v.expected), excess: Math.round(v.excess), lift: v.lift, pre: v.pre, net: v.net }]),
	),
	rank: m.rank,
	posts: m.posts.map((p) => ({
		id: p.id,
		at: p.at,
		kind: p.kind,
		quote: p.quote,
		thread: p.thread,
		deleted: p.deleted,
		likes: p.likes,
		reposts: p.reposts,
		replies: p.replies,
		impressions: p.impressions,
		excerpt: publicExcerpt(p.text),
	})),
});
const pageDoc = {
	generatedAt: doc.generatedAt,
	handle: HANDLE,
	mint: THREE_MINT,
	pool,
	catalogUpdatedAt: catalog.updatedAt || null,
	method: {
		...doc.method,
		quietClearSeconds: QUIET_CLEAR_SECONDS,
		verdicts: 'moved: beat 90% of ordinary moments with volume not already climbing in; rode: beat 90% but the climb began before the post; flat: 50 to 90%; quiet: under the median ordinary moment',
	},
	counts: doc.counts,
	bars: { bucketSeconds: 3600, fields: ['t', 'close', 'volumeUsd'], rows: rollupBars(candles, 3600) },
	horizons: { posts: horizons, replies: replyHorizons },
	verdicts: { posts: doc.verdicts, replies: doc.replies.verdicts },
	reach,
	features: { posts: featuresBy.h4_net.map(brief), postsH24: featuresBy.h24_net.map(brief), replies: replyFeaturesBy.h4_net.map(brief) },
	hourBlocks,
	moments: [...moments, ...replyMoments].sort((a, b) => a.atSec - b.atSec).map(pageMoment),
};

const pct = (lift) => (lift === null || lift === undefined ? 'n/a' : `${lift >= 0 ? '+' : ''}${Math.round((2 ** lift - 1) * 100)}%`);
for (const key of ['h1', 'h4', 'h24']) {
	const h = horizons[key];
	console.log(
		`${key}: posts ${pct(h.posts.medianLift)} vs usual (pre ${pct(h.posts.medianPre)}, net ${pct(h.posts.medianNet)}, n=${h.posts.measured}); ` +
			`placebo ${pct(h.placebo.medianLift)} (net ${pct(h.placebo.medianNet)}, n=${h.placebo.measured}); quiet ${pct(h.quiet.medianLift)}; ` +
			`post-placebo ${h.postVsPlacebo.liftDiff} ${JSON.stringify(h.postVsPlacebo.ci95)}, net ${h.postVsPlaceboNet.liftDiff} ${JSON.stringify(h.postVsPlaceboNet.ci95)}`,
	);
}
for (const [name, list] of Object.entries(featuresBy)) {
	console.log(`\nfeatures ${name} (median with vs without, 95% CI on the difference):`);
	for (const f of list) {
		console.log(`  ${f.clear ? '*' : ' '} ${f.label.padEnd(58)} n=${String(f.with).padStart(3)}/${String(f.without).padStart(3)}  ${String(f.liftDiff).padStart(7)}  ${JSON.stringify(f.ci95)}  excess $${f.meanExcessWith} vs $${f.meanExcessWithout}`);
	}
}
console.log(`\nchangelog X lane patterns (h4 lift / net / h24 lift over ${withText.length} moments with text; weight now -> suggested):`);
for (const r of priorityRules) {
	const f = (x) => `${String(x.diff).padStart(6)}${x.clear ? '*' : ' '}`;
	console.log(`  ${String(r.weightNow).padStart(4)} -> ${String(r.suggestedWeight).padStart(4)}  n=${String(r.h4Lift.with).padStart(3)}  ${f(r.h4Lift)} ${f(r.h4Net)} ${f(r.h24Lift)}  ${r.pattern.slice(0, 70)}`);
}
console.log('\nhour blocks (UTC), median 4h lift and net: posts vs quiet');
for (const b of hourBlocks) console.log(`  ${b.utc}  ${pct(b.posts.medianLift).padStart(6)} net ${pct(b.posts.medianNet).padStart(6)} (n=${b.posts.measured})  ${pct(b.quiet.medianLift).padStart(6)} (n=${b.quiet.measured})`);
const excerptAt = new Map(moments.map((m) => [m.at, m.excerpt]));
for (const key of ['h4', 'h24']) {
	console.log(`\ntop moments by +${key.slice(1)} excess volume:`);
	for (const t of doc.top[key]) {
		console.log(`  ${t.at.slice(0, 16)}  +$${Math.round(t.excess)} (${t.multiple}x)  ${t.source || '?'}  ${t.video ? 'video ' : ''}${t.topics.join(',')}  ${(excerptAt.get(t.at) || '').slice(0, 90)}`);
	}
}

console.log(`\nreplies clear of any timeline post: ${replyMoments.length} moments, ${replyMeasured.length} measured`);
for (const key of ['h1', 'h4', 'h24']) {
	const h = replyHorizons[key];
	console.log(
		`  ${key}: replies ${pct(h.posts.medianLift)} (net ${pct(h.posts.medianNet)}, n=${h.posts.measured}); placebo ${pct(h.placebo.medianLift)} (n=${h.placebo.measured}); ` +
			`reply-placebo ${h.postVsPlacebo.liftDiff} ${JSON.stringify(h.postVsPlacebo.ci95)}, net ${h.postVsPlaceboNet.liftDiff} ${JSON.stringify(h.postVsPlaceboNet.ci95)}`,
	);
}
for (const f of replyFeaturesBy.h4_net) console.log(`  ${f.clear ? '*' : ' '} ${f.label.padEnd(44)} n=${String(f.with).padStart(3)}/${String(f.without).padStart(3)}  ${String(f.liftDiff).padStart(7)}  ${JSON.stringify(f.ci95)}`);
console.log(`\nreach vs lift (Spearman): ${JSON.stringify(reach)}`);
console.log(`verdicts (posts): ${JSON.stringify(doc.verdicts)}`);
console.log(`verdicts (replies): ${JSON.stringify(doc.replies.verdicts)}`);
const replyExcerptAt = new Map(replyMoments.map((m) => [m.at, m.excerpt]));
console.log('\ntop reply moments by +4h excess volume:');
for (const t of doc.replies.top.h4) console.log(`  ${t.at.slice(0, 16)}  +$${Math.round(t.excess)} (${t.multiple}x)  ${(replyExcerptAt.get(t.at) || '').slice(0, 90)}`);

if (!TO_STDOUT) {
	await mkdir(path.dirname(OUT_FILE), { recursive: true });
	await writeFile(
		CANDLE_FILE,
		`${JSON.stringify({ mint: THREE_MINT, pool, barSeconds: BAR_SECONDS, updatedAt: doc.generatedAt, fields: ['t', 'o', 'h', 'l', 'c', 'v'], candles: packBars(candles) })}\n`,
	);
	console.log(`\nwrote ${path.relative(REPO_ROOT, CANDLE_FILE)} (${candles.length} bars)`);
	await writeFile(OUT_FILE, `${JSON.stringify(doc, null, '\t')}\n`);
	console.log(`wrote ${path.relative(REPO_ROOT, OUT_FILE)}`);
	await mkdir(path.dirname(PAGE_FILE), { recursive: true });
	await writeFile(PAGE_FILE, `${JSON.stringify(pageDoc)}\n`);
	console.log(`wrote ${path.relative(REPO_ROOT, PAGE_FILE)} (${pageDoc.moments.length} moments, ${pageDoc.bars.rows.length} hourly bars)`);
}
