// The post side of the $THREE volume study: every post the account sent, from
// the X API catalog (data/x-research/<handle>.json) and the timeline scrapes in
// data/x-archive, shaped into the rows volume-impact.js measures, plus the
// pieces the public /oracle/x-impact page reads.
//
// Pure functions, so scripts/x-volume-impact.mjs, the tests and the page data
// agree on every number. volume-impact.js holds the measurement itself.

import { MOMENT_GAP_SECONDS } from './volume-impact.js';

const URL_IN_TEXT = /https?:\/\/|t\.co\//;
const LEADING_MENTION = /^\s*@\w{1,15}\b/;

/**
 * A catalog post (scripts/x-user-timeline.mjs) as a study row. `kind` is
 * 'post' for anything the account published on its own timeline (originals and
 * quotes) and 'reply' for anything sent in reply. A reply whose text opens on
 * no @mention answers the account itself: a thread continuation, flagged so it
 * can be told apart from a reply to someone else.
 */
export function catalogRow(post) {
	const kinds = String(post.kind || '').split(',');
	const reply = kinds.includes('replied_to');
	const m = post.metrics || {};
	const media = post.media || [];
	const text = String(post.text || '');
	return {
		id: String(post.id),
		atSec: Math.floor(Date.parse(post.createdAt) / 1000),
		text,
		kind: reply ? 'reply' : 'post',
		quote: kinds.includes('quoted'),
		thread: reply && !LEADING_MENTION.test(text),
		video: media.some((x) => x.type === 'video' || x.type === 'animated_gif'),
		image: media.some((x) => x.type === 'photo'),
		link: (post.links || []).length > 0 || URL_IN_TEXT.test(text),
		likes: num(m.like_count),
		reposts: num(m.retweet_count) === null && num(m.quote_count) === null ? null : (num(m.retweet_count) || 0) + (num(m.quote_count) || 0),
		replies: num(m.reply_count),
		bookmarks: num(m.bookmark_count),
		impressions: num(m.impression_count),
		source: null,
		deleted: false,
	};
}

/** A timeline-scrape post (x-archive-lib normalizeScrape) as a study row. */
export function scrapeRow(post) {
	const text = String(post.text || '');
	return {
		id: String(post.tweetId),
		atSec: Math.floor(Date.parse(post.postedAt) / 1000),
		text,
		kind: post.isReply ? 'reply' : 'post',
		quote: Boolean(post.isQuote),
		thread: Boolean(post.isReply) && !LEADING_MENTION.test(text),
		video: Boolean(post.hasVideo),
		image: Boolean(post.hasImage),
		link: (post.urls || []).length > 0 || URL_IN_TEXT.test(text),
		likes: num(post.likes),
		reposts: num(post.retweets),
		replies: num(post.replies),
		bookmarks: num(post.bookmarks),
		impressions: num(post.views),
		source: null,
		deleted: false,
	};
}

/**
 * One row per post id across every source. The catalog is the authority on
 * what exists now and on its metrics; a scraped post missing from a catalog
 * that covers its date was deleted after the scrape and is kept, flagged, since
 * the market saw it. The pipeline's stored outcomes add who wrote a post (hand
 * or pipeline). The longest copy wins, as stored rows clip text at 400.
 *
 * @param {{catalog?: object[], scraped?: object[], stored?: object[]}} sources rows from catalogRow, scrapeRow and storedRow
 * @param {number|null} catalogFromSec the oldest instant the catalog covers; scraped posts before it are not called deleted
 */
export function mergeRows({ catalog = [], scraped = [], stored = [] }, catalogFromSec = null) {
	const byId = new Map();
	const longer = (a, b) => ((a || '').length >= (b || '').length ? a || '' : b || '');
	for (const row of scraped) byId.set(row.id, { ...row });
	const inCatalog = new Set();
	for (const row of catalog) {
		inCatalog.add(row.id);
		const prior = byId.get(row.id);
		byId.set(row.id, prior ? { ...row, text: longer(row.text, prior.text), link: row.link || prior.link } : { ...row });
	}
	if (catalog.length && catalogFromSec !== null) {
		for (const row of byId.values()) if (!inCatalog.has(row.id) && row.atSec >= catalogFromSec) row.deleted = true;
	}
	for (const s of stored) {
		const prior = byId.get(s.id);
		if (prior) {
			prior.source = s.source || prior.source;
			prior.text = longer(prior.text, s.text);
			if (prior.impressions === null && s.impressions !== null) prior.impressions = s.impressions;
		} else byId.set(s.id, { ...s });
	}
	return [...byId.values()].filter((r) => Number.isFinite(r.atSec)).sort((a, b) => a.atSec - b.atSec);
}

/** A row of app_settings.x_content_outcomes (the content pipeline's own record). */
export function storedRow(s) {
	const text = String(s.text || '');
	return {
		id: String(s.id),
		atSec: Math.floor(Date.parse(s.at) / 1000),
		text,
		kind: s.link === 'head' ? 'post' : 'reply',
		quote: false,
		thread: false,
		video: s.media === 'video',
		image: s.media === 'photo',
		link: URL_IN_TEXT.test(text),
		likes: num(s.likes),
		reposts: num(s.reposts),
		replies: num(s.replies),
		bookmarks: null,
		impressions: num(s.impressions),
		source: s.source || null,
		deleted: false,
	};
}

/**
 * Replies sent clear of every timeline post: with no head post within
 * `clearSeconds` either side, whatever volume followed cannot be the head
 * post's, so these are what measures whether replying on its own moves trading.
 */
export function replyOnlyRows(rows, clearSeconds = MOMENT_GAP_SECONDS) {
	const heads = rows.filter((r) => r.kind === 'post').map((r) => r.atSec).sort((a, b) => a - b);
	const near = (t) => {
		let lo = 0;
		let hi = heads.length - 1;
		while (lo <= hi) {
			const mid = (lo + hi) >> 1;
			if (Math.abs(heads[mid] - t) <= clearSeconds) return true;
			if (heads[mid] < t) lo = mid + 1;
			else hi = mid - 1;
		}
		return false;
	};
	return rows.filter((r) => r.kind === 'reply' && !near(r.atSec));
}

/**
 * 15-minute candles rolled up to `bucketSeconds` bars for the chart:
 * [openSec, close, usdVolume]. A bucket with no trade carries the last close
 * forward at zero volume, so the price line has no holes and the volume bars
 * show the quiet truthfully.
 * @param {{t:number, c:number, v:number}[]} candles ascending by t
 */
export function rollupBars(candles, bucketSeconds = 3600) {
	if (!candles.length) return [];
	const out = [];
	const first = Math.floor(candles[0].t / bucketSeconds) * bucketSeconds;
	const last = Math.floor(candles[candles.length - 1].t / bucketSeconds) * bucketSeconds;
	let i = 0;
	let close = Number(candles[0].c);
	for (let t = first; t <= last; t += bucketSeconds) {
		let volume = 0;
		while (i < candles.length && candles[i].t < t + bucketSeconds) {
			volume += Number(candles[i].v) || 0;
			if (Number.isFinite(Number(candles[i].c)) && Number(candles[i].c) > 0) close = Number(candles[i].c);
			i++;
		}
		out.push([t, sig(close, 6), Math.round(volume * 100) / 100]);
	}
	return out;
}

/**
 * Where `value` falls among `sortedControl` (ascending): the share of control
 * values strictly below it, 0 to 1. A moment at 0.95 drew more volume, against
 * its own usual, than 95% of ordinary moments did against theirs.
 */
export function percentileAmong(sortedControl, value) {
	if (!sortedControl.length || value === null || value === undefined) return null;
	let lo = 0;
	let hi = sortedControl.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (sortedControl[mid] < value) lo = mid + 1;
		else hi = mid;
	}
	return Math.round((lo / sortedControl.length) * 1000) / 1000;
}

/**
 * How a measured moment reads, in one word, at one horizon:
 *   moved    beat 90% of ordinary moments AND volume was not already climbing
 *            into it (net of the pre-post trend stays positive): the market
 *            answered this post.
 *   rode     beat 90% of ordinary moments, but the climb started before the
 *            post: it went out into a move that was already happening.
 *   flat     anything in between.
 *   quiet    under the median ordinary moment: less trading than usual followed.
 */
export function verdictOf(volume, percentile) {
	if (!volume || percentile === null || percentile === undefined) return null;
	if (percentile >= 0.9) return volume.net !== null && volume.net > 0 ? 'moved' : 'rode';
	if (percentile < 0.5) return 'quiet';
	return 'flat';
}

const CASHTAG_OTHER = /\$(?!THREE\b)[A-Za-z][A-Za-z0-9]{1,9}\b/;
const BASE58_ADDRESS = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/;
const EVM_ADDRESS = /\b0x[0-9a-fA-F]{40}\b/;
const THREE_MINT = 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump';

/**
 * The short label the public page shows for a post, or null when the copy
 * names another coin's ticker or carries a token address other than $THREE's:
 * those posts are shown by link only, so the page never displays another
 * project's ticker or contract as if three.ws promoted it.
 */
export function publicExcerpt(text, max = 180) {
	const flat = String(text || '')
		.replace(/[\u2013\u2014]/g, '-')
		.replace(/https?:\/\/t\.co\/\w+/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	if (!flat) return '';
	if (CASHTAG_OTHER.test(flat) || EVM_ADDRESS.test(flat)) return null;
	if (BASE58_ADDRESS.test(flat.replaceAll(THREE_MINT, ''))) return null;
	return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/**
 * Spearman rank correlation, -1 to 1, ties given their average rank. Null
 * under 8 pairs, where a rank correlation says nothing.
 */
export function spearman(xs, ys) {
	if (xs.length !== ys.length || xs.length < 8) return null;
	const rank = (vals) => {
		const order = vals.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
		const ranks = new Array(vals.length);
		for (let i = 0; i < order.length; ) {
			let j = i;
			while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
			for (let k = i; k <= j; k++) ranks[order[k][1]] = (i + j) / 2;
			i = j + 1;
		}
		return ranks;
	};
	const a = rank(xs);
	const b = rank(ys);
	const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;
	const ma = mean(a);
	const mb = mean(b);
	let num = 0;
	let da = 0;
	let db = 0;
	for (let i = 0; i < a.length; i++) {
		num += (a[i] - ma) * (b[i] - mb);
		da += (a[i] - ma) ** 2;
		db += (b[i] - mb) ** 2;
	}
	return da && db ? Math.round((num / Math.sqrt(da * db)) * 1000) / 1000 : null;
}

function num(v) {
	const n = Number(v);
	return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : n;
}

function sig(value, digits) {
	if (!Number.isFinite(value) || value === 0) return 0;
	return Number(value.toPrecision(digits));
}
