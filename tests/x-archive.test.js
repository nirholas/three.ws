// Cover for the X post archive: every case here was written against a defect
// measured in the first real @trythreews scrape (data/x-archive/, 359 posts,
// 2026-08-14), not an imagined one.

import { describe, it, expect } from 'vitest';
import {
	analyze,
	authorOf,
	engagementRate,
	engagements,
	isMetricsSuspect,
	lengthBucketOf,
	median,
	mergeScrapes,
	normalizeScrape,
	parseCount,
	partnerOf,
	percentile,
	topicsOf,
} from '../scripts/x-archive-lib.mjs';
import { baselineReturns, buildImpactDocument, downsample, impactForPosts, loadSeries, mergeCandles, priceAt, returnsAt, summarize } from '../api/_lib/x-content/price-impact.js';

const post = (over = {}) => ({
	tweetId: over.tweetId || '1',
	handle: 'trythreews',
	authorHandle: 'trythreews',
	isOwn: true,
	url: 'https://x.com/trythreews/status/1',
	text: 'a post',
	postedAt: '2026-06-01T12:00:00.000Z',
	isRetweet: false,
	isReply: false,
	isPinned: false,
	hasImage: false,
	hasVideo: false,
	hasCard: false,
	hashtags: [],
	mentions: [],
	urls: [],
	likes: 10,
	retweets: 2,
	replies: 1,
	views: 1000,
	viewsLabel: '1K',
	viewsExact: false,
	metricsSource: 'scrape',
	measuredAt: '2026-08-14T05:00:00.000Z',
	...over,
});

describe('parseCount', () => {
	it('reads X abbreviations and records whether the number is exact', () => {
		expect(parseCount('236')).toEqual({ value: 236, exact: true, label: '236' });
		expect(parseCount('6.3K')).toEqual({ value: 6300, exact: false, label: '6.3K' });
		expect(parseCount('18K')).toEqual({ value: 18000, exact: false, label: '18K' });
		expect(parseCount('1.2M')).toEqual({ value: 1200000, exact: false, label: '1.2M' });
		expect(parseCount('1,204')).toEqual({ value: 1204, exact: true, label: '1,204' });
	});

	it('returns null rather than 0 for an unmeasured counter', () => {
		// 0 is a real engagement value. Collapsing "not measured" into it would
		// silently score an unscraped post as a failure.
		expect(parseCount('').value).toBeNull();
		expect(parseCount(null).value).toBeNull();
		expect(parseCount(undefined).value).toBeNull();
		expect(parseCount('n/a').value).toBeNull();
	});
});

describe('authorOf', () => {
	it('reads the author from the permalink, not from the scrape flags', () => {
		// 145 of the 359 posts in the first archive are reposts of other
		// accounts, and every one arrived with type.isRetweet === false.
		expect(authorOf({ url: 'https://x.com/Pumpfun/status/2054619494480285818' }, 'trythreews')).toBe('pumpfun');
		expect(authorOf({ url: 'https://x.com/trythreews/status/2087646652056432688' }, 'trythreews')).toBe('trythreews');
		expect(authorOf({ url: 'https://twitter.com/nichxbt/status/1' }, 'trythreews')).toBe('nichxbt');
	});

	it('falls back to the archived handle when there is no permalink', () => {
		expect(authorOf({}, 'trythreews')).toBe('trythreews');
	});
});

describe('isMetricsSuspect', () => {
	it('rejects a scraped zero that reach contradicts', () => {
		expect(isMetricsSuspect(post({ likes: 0, retweets: 0, replies: 16, views: 6800 }))).toBe(true);
		expect(isMetricsSuspect(post({ likes: 0, retweets: 17, replies: 3, views: 1200 }))).toBe(true);
		expect(isMetricsSuspect(post({ likes: null }))).toBe(true);
	});

	it('accepts a plausible zero on a low-reach post', () => {
		expect(isMetricsSuspect(post({ likes: 0, retweets: 0, replies: 0, views: 120 }))).toBe(false);
	});

	it('trusts a zero that came from the X API', () => {
		const fromApi = post({ likes: 0, retweets: 0, replies: 5, views: 9000, metricsSource: 'x-api-v2' });
		expect(isMetricsSuspect(fromApi)).toBe(false);
	});
});

describe('normalizeScrape', () => {
	const scrape = {
		profile: 'trythreews',
		scrapedAt: '2026-08-14T05:52:33.134Z',
		tweets: [
			{
				id: '2087646652056432688',
				url: 'https://x.com/trythreews/status/2087646652056432688',
				text: 'three.ws is now verified',
				timestamp: '2026-08-12T21:05:23.000Z',
				metrics: { replies: '16', retweets: '63', likes: '187', views: '6.3K' },
				media: { hasImage: true, hasVideo: false, hasCard: false },
				type: { isRetweet: false, isReply: false, isPinned: false },
				extracted: { hashtags: [], mentions: ['@fomo'], urls: [] },
				scrapedAt: '2026-08-14T05:51:43.032Z',
			},
			{
				id: '2054619494480285818',
				url: 'https://x.com/Pumpfun/status/2054619494480285818',
				text: 'someone else wrote this',
				timestamp: '2026-05-13T00:00:00.000Z',
				metrics: { replies: '501', retweets: '273', likes: '1,700', views: '1.2M' },
				media: {},
				type: { isRetweet: false, isReply: false, isPinned: false },
				extracted: {},
				scrapedAt: '2026-08-14T05:51:43.032Z',
			},
		],
	};

	it('normalizes counters, authorship and media', () => {
		const out = normalizeScrape(scrape);
		expect(out.handle).toBe('trythreews');
		expect(out.metricsSource).toBe('scrape');
		expect(out.posts).toHaveLength(2);

		const [own, repost] = out.posts;
		expect(own.likes).toBe(187);
		expect(own.views).toBe(6300);
		expect(own.viewsExact).toBe(false);
		expect(own.isOwn).toBe(true);
		expect(own.mentions).toEqual(['@fomo']);

		expect(repost.isOwn).toBe(false);
		expect(repost.authorHandle).toBe('pumpfun');
		// The scrape claimed this was not a retweet. The permalink says otherwise.
		expect(repost.isRetweet).toBe(true);
	});

	it('marks a refresher file as exact', () => {
		const out = normalizeScrape({ ...scrape, source: 'x-api-v2' });
		expect(out.metricsSource).toBe('x-api-v2');
		expect(out.posts[0].metricsSource).toBe('x-api-v2');
	});

	it('drops a post the scraper saw twice while scrolling', () => {
		const dup = { ...scrape, tweets: [...scrape.tweets, scrape.tweets[0]] };
		expect(normalizeScrape(dup).posts).toHaveLength(2);
	});

	it('refuses a file it cannot attribute or date', () => {
		expect(() => normalizeScrape({ ...scrape, profile: '' })).toThrow(/handle/);
		expect(() => normalizeScrape({ ...scrape, scrapedAt: 'nonsense' })).toThrow(/scrapedAt/);
		expect(() => normalizeScrape({ profile: 'x', scrapedAt: scrape.scrapedAt })).toThrow(/tweets/);
	});
});

describe('mergeScrapes', () => {
	it('lets the newest measurement win and keeps the older one as history', () => {
		const at = (iso, likes) => ({
			handle: 'trythreews',
			scrapedAt: iso,
			posts: [{ ...post({ likes, measuredAt: iso }) }],
		});
		const { posts, history } = mergeScrapes([at('2026-08-14T00:00:00.000Z', 187), at('2026-08-01T00:00:00.000Z', 40)]);
		expect(posts).toHaveLength(1);
		expect(posts[0].likes).toBe(187);
		expect(history.get('1').map((h) => h.likes)).toEqual([40, 187]);
	});
});

describe('statistics', () => {
	it('computes median and percentiles over a mixed list', () => {
		expect(median([1, 2, 3])).toBe(2);
		expect(median([1, 2, 3, 4])).toBe(2.5);
		expect(median([])).toBeNull();
		expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
	});

	it('counts engagements without views and leaves the rate null when reach is unknown', () => {
		expect(engagements(post({ likes: 10, retweets: 2, replies: 1 }))).toBe(13);
		expect(engagementRate(post({ likes: 10, retweets: 2, replies: 1, views: 1000 }))).toBeCloseTo(1.3);
		expect(engagementRate(post({ views: null }))).toBeNull();
	});
});

describe('classification', () => {
	it('buckets by length', () => {
		expect(lengthBucketOf(post({ text: 'short' }))).toBe('xs');
		expect(lengthBucketOf(post({ text: 'x'.repeat(200) }))).toBe('m');
		expect(lengthBucketOf(post({ text: 'x'.repeat(600) }))).toBe('xl');
	});

	it('tags subjects, and falls back to other', () => {
		expect(topicsOf(post({ text: 'x402 payments settle in USDC' }))).toContain('payments');
		expect(topicsOf(post({ text: 'gm' }))).toEqual(['other']);
	});
});

describe('analyze', () => {
	const corpus = [
		...Array.from({ length: 6 }, (_, i) => post({ tweetId: `img${i}`, hasImage: true, likes: 40, retweets: 5, replies: 5 })),
		...Array.from({ length: 6 }, (_, i) => post({ tweetId: `txt${i}`, likes: 4, retweets: 1, replies: 0 })),
		post({ tweetId: 'repost', isOwn: false, authorHandle: 'pumpfun', isRetweet: true, likes: 5000 }),
		post({ tweetId: 'broken', likes: 0, retweets: 0, replies: 9, views: 20000 }),
	];

	it('excludes reposts and unbelievable counters from every measurement', () => {
		const report = analyze(corpus, { handle: 'trythreews' });
		expect(report.generatedFrom.analyzed).toBe(12);
		expect(report.generatedFrom.retweetsExcluded).toBe(1);
		expect(report.generatedFrom.suspectExcluded).toBe(1);
		// The 5000-like repost belongs to another account and must not inflate us.
		expect(report.totals.likes).toBe(6 * 40 + 6 * 4);
		expect(report.amplified.byAuthor[0]).toEqual({ author: 'pumpfun', count: 1 });
	});

	it('reports lift against the corpus median, both ways', () => {
		const report = analyze(corpus, { handle: 'trythreews' });
		const image = report.formats.find((f) => f.key === 'image');
		expect(image.significant).toBe(true);
		expect(image.with.count).toBe(6);
		expect(image.with.lift).toBeGreaterThan(1);
		expect(image.without.lift).toBeLessThan(1);
	});

	it('leaves a dimension unmarked when one side is too small to compare', () => {
		const report = analyze([...corpus, post({ tweetId: 'vid', hasVideo: true, likes: 90 })], { handle: 'trythreews' });
		expect(report.formats.find((f) => f.key === 'video').significant).toBe(false);
	});
});

// The $THREE candles a post is measured against: one 15-minute bar per entry,
// `t` at the bar open, priced from `price(index)`.
const bars = (count, price, { start = 1_800_000_000, skip = [] } = {}) =>
	Array.from({ length: count }, (_, i) => ({ t: start + i * 900, o: price(i), h: price(i), l: price(i), c: price(i), v: 1 }))
		.filter((_, i) => !skip.includes(i));

describe('price impact of a post', () => {
	const start = 1_800_000_000;
	const rising = bars(400, (i) => 100 + i);
	const iso = (sec) => new Date(sec * 1000).toISOString();

	it('prices an instant at the last bar that had finished, never the one forming', () => {
		// Bar 10 spans [start+9000, start+9900); at start+9899 it is still forming.
		expect(priceAt(rising, start + 9899)).toBe(109);
		expect(priceAt(rising, start + 9900)).toBe(110);
	});

	it('has no price before the series begins or past a gap in trading', () => {
		expect(priceAt(rising, start + 100)).toBeNull();
		const gap = bars(40, (i) => 100 + i, { skip: [10, 11, 12, 13, 14, 15] });
		expect(priceAt(gap, start + 13 * 900)).toBe(109);
		expect(priceAt(gap, start + 16 * 900 - 1)).toBeNull();
	});

	it('computes percent returns at +1h, +4h and +24h and leaves a horizon past the series unavailable', () => {
		const at = start + 10 * 900;
		const out = returnsAt(rising, at);
		expect(out.priceAtPost).toBe(109);
		expect(out.r1h).toBeCloseTo(((113 / 109) - 1) * 100, 1);
		expect(out.r4h).toBeCloseTo(((125 / 109) - 1) * 100, 1);
		expect(out.r24h).toBeCloseTo(((205 / 109) - 1) * 100, 1);
		const late = returnsAt(rising, start + 390 * 900);
		expect(late.r1h).not.toBeNull();
		expect(late.r24h).toBeNull();
	});

	it('does not interpolate a return whose far end sits in a gap', () => {
		const gap = bars(200, (i) => 100 + i, { skip: Array.from({ length: 12 }, (_, i) => 20 + i) });
		const out = returnsAt(gap, start + 10 * 900);
		expect(out.priceAtPost).toBe(109);
		expect(out.r1h).not.toBeNull();
		expect(out.r4h).toBeNull();
	});

	it('measures own head posts only, oldest first, with their engagement', () => {
		const posts = [
			post({ tweetId: 'late', postedAt: iso(start + 30 * 900), likes: 30, retweets: 3, replies: 2 }),
			post({ tweetId: 'early', postedAt: iso(start + 10 * 900), likes: 10, retweets: 0, replies: 0, hasVideo: true }),
			post({ tweetId: 'rt', postedAt: iso(start + 12 * 900), isRetweet: true, isOwn: false, authorHandle: 'someone' }),
			post({ tweetId: 'reply', postedAt: iso(start + 14 * 900), isReply: true }),
			post({ tweetId: 'old', postedAt: iso(start - 86_400) }),
		];
		const rows = impactForPosts(posts, rising);
		expect(rows.map((r) => r.id)).toEqual(['old', 'early', 'late']);
		expect(rows[0].priceAtPost).toBeNull();
		expect(rows[0].r24h).toBeNull();
		expect(rows[1]).toMatchObject({ engagement: 10, hasMedia: true, priceAtPost: 109 });
		expect(rows[2].engagement).toBe(35);
	});

	it('writes the excerpt with plain hyphens in place of the long dash glyphs', () => {
		const dashes = String.fromCharCode(0x2014) + ' and ' + String.fromCharCode(0x2013);
		const [row] = impactForPosts([post({ tweetId: 'd', postedAt: iso(start + 10 * 900), text: `ship ${dashes} done` })], rising);
		expect(row.text).toBe('ship - and - done');
	});

	it('thins the series to one point per bucket without losing the open, close or volume', () => {
		const thin = downsample(rising.slice(0, 32), 4 * 3600);
		expect(thin).toHaveLength(2);
		expect(thin[0].o).toBe(100);
		expect(thin[0].c).toBe(115);
		expect(thin[0].v).toBe(16);
	});

	it('builds the chart document with only the posts that have a price', () => {
		const doc = buildImpactDocument({
			handle: 'trythreews',
			posts: [post({ tweetId: 'a', postedAt: iso(start + 10 * 900) }), post({ tweetId: 'b', postedAt: iso(start - 86_400) })],
			pool: 'pool1',
			candles: rising,
			now: Date.parse('2026-10-01T00:00:00Z'),
		});
		expect(doc.posts.map((p) => p.id)).toEqual(['a']);
		expect(doc.summary.posts).toBe(2);
		expect(doc.series.bars).toBe(400);
		expect(doc.generatedAt).toBe('2026-10-01T00:00:00.000Z');
		expect(doc.points.length).toBeGreaterThan(1);
	});

	it('keeps returns a previous run measured for posts that predate the series now served', () => {
		const posts = [
			post({ tweetId: 'gone', postedAt: iso(start - 86_400) }),
			post({ tweetId: 'a', postedAt: iso(start + 10 * 900) }),
			post({ tweetId: 'recent', postedAt: iso(start + 380 * 900) }),
		];
		const previous = {
			mint: 'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump',
			pool: 'pool1',
			points: [{ t: start - 8 * 3600, o: 90, c: 95, v: 5 }],
			posts: [
				{ id: 'gone', priceAtPost: 80, r1h: 1.5, r4h: 2, r24h: -3 },
				{ id: 'a', priceAtPost: 1, r1h: 99, r4h: 99, r24h: 99 },
				{ id: 'recent', priceAtPost: 1, r1h: 7, r4h: 7, r24h: 7 },
			],
		};
		const doc = buildImpactDocument({ handle: 'trythreews', posts, pool: 'pool1', candles: rising, previous });
		const byId = Object.fromEntries(doc.posts.map((p) => [p.id, p]));
		expect(doc.carried).toBe(1);
		expect(byId.gone).toMatchObject({ priceAtPost: 80, r1h: 1.5, r4h: 2, r24h: -3 });
		// A post the fresh series measured keeps the fresh numbers.
		expect(byId.a.priceAtPost).toBe(109);
		// A post too recent for +24h is never filled from an older run.
		expect(byId.recent.r24h).toBeNull();
		expect(doc.summary.horizons.r24h.measured).toBe(2);
		expect(doc.points[0].t).toBe(start - 8 * 3600);
		expect(doc.series.from).toBe(iso(start - 8 * 3600));
		// A different pool is a different price series: nothing carries.
		const other = buildImpactDocument({ handle: 'trythreews', posts, pool: 'pool2', candles: rising, previous });
		expect(other.carried).toBe(0);
		expect(other.posts.map((p) => p.id)).not.toContain('gone');
	});

	it('merges candle lists by bar time with the later list winning', () => {
		const merged = mergeCandles([{ t: 2, c: 1 }, { t: 1, c: 1 }], [{ t: 2, c: 5 }, { t: 3, c: 6 }]);
		expect(merged).toEqual([{ t: 1, c: 1 }, { t: 2, c: 5 }, { t: 3, c: 6 }]);
	});

	it('summarizes against the baseline and counts what could not be measured', () => {
		const rows = impactForPosts(
			[post({ tweetId: 'a', postedAt: iso(start + 10 * 900) }), post({ tweetId: 'b', postedAt: iso(start - 86_400) })],
			rising,
		);
		const summary = summarize(rows, baselineReturns(rising));
		expect(summary.posts).toBe(2);
		expect(summary.horizons.r24h.measured).toBe(1);
		expect(summary.horizons.r24h.unavailable).toBe(1);
		expect(summary.horizons.r1h.positiveShare).toBe(1);
		expect(summary.horizons.r24h.baselineSamples).toBeGreaterThan(0);
		expect(summarize([], []).horizons.r1h.median).toBeNull();
	});
});

// GeckoTerminal's keyless tier answers 429 after a burst of pages, which is what
// stopped `npm run x:archive:price` before it wrote anything on 2026-10-23,
// 2026-10-25 and 2026-11-04. The paged loader waits out a throttled page and
// asks again instead of discarding every page already read.
describe('loading the price series', () => {
	const throttled = () => Object.assign(new Error('GeckoTerminal 429: rate limited'), { status: 429 });
	const page = (n, endSec) => ({ candles: Array.from({ length: n }, (_, i) => ({ t: endSec - (n - i) * 900, o: 1, h: 1, l: 1, c: 1, v: 1 })) });

	it('retries a throttled page after a backoff and keeps the pages already read', async () => {
		const answers = [page(1000, 2_000_000_000), throttled(), page(10, 2_000_000_000 - 1000 * 900)];
		const waits = [];
		const out = await loadSeries({
			resolvePool: async () => 'pool1',
			fetchBars: async () => {
				const next = answers.shift();
				if (next instanceof Error) throw next;
				return next;
			},
			rateLimitRetries: 3,
			sleep: async (ms) => waits.push(ms),
		});
		expect(out.pool).toBe('pool1');
		expect(out.candles).toHaveLength(1010);
		expect(waits).toHaveLength(1);
		expect(waits[0]).toBeGreaterThan(0);
	});

	it('gives up after the allowed retries and fails fast when none are allowed', async () => {
		const always = async () => {
			throw throttled();
		};
		const waits = [];
		await expect(
			loadSeries({ resolvePool: async () => 'p', fetchBars: always, rateLimitRetries: 2, sleep: async (ms) => waits.push(ms) }),
		).rejects.toThrow(/429/);
		expect(waits).toHaveLength(2);
		expect(waits[1]).toBeGreaterThan(waits[0]);
		await expect(loadSeries({ resolvePool: async () => 'p', fetchBars: always })).rejects.toThrow(/429/);
	});

	it('does not retry an error that is not a throttle', async () => {
		const waits = [];
		await expect(
			loadSeries({
				resolvePool: async () => 'p',
				fetchBars: async () => {
					throw Object.assign(new Error('GeckoTerminal 404'), { status: 404 });
				},
				rateLimitRetries: 3,
				sleep: async (ms) => waits.push(ms),
			}),
		).rejects.toThrow(/404/);
		expect(waits).toHaveLength(0);
	});

	// The keyless GeckoTerminal tier refuses candles older than its history
	// window (a 401 that ohlcv.js tags as a 502). Paging back into that wall is
	// the end of what can be read, not a failure of the pages already read.
	const historyWall = () =>
		Object.assign(
			new Error('GeckoTerminal 401: {"errors":[{"status":"401","title":"You can only access data from the past 180 days with Public API"}]}'),
			{ status: 502 },
		);

	it('keeps the pages already read when paging back hits the history window', async () => {
		const answers = [page(1000, 2_000_000_000), historyWall()];
		const out = await loadSeries({
			resolvePool: async () => 'p',
			fetchBars: async () => {
				const next = answers.shift();
				if (next instanceof Error) throw next;
				return next;
			},
		});
		expect(out.candles).toHaveLength(1000);
		expect(out.historyLimited).toBe(true);
	});

	it('still fails when the very first page is refused', async () => {
		await expect(
			loadSeries({
				resolvePool: async () => 'p',
				fetchBars: async () => {
					throw historyWall();
				},
			}),
		).rejects.toThrow(/180 days/);
	});
});

describe('partnerOf', () => {
	it('names the partner of an announcement that says what the relationship is', () => {
		expect(partnerOf('three.ws is now live on the @Microsoft Marketplace. Turn any AI into a living 3D agent.')).toBe('Microsoft');
		expect(partnerOf('three.ws has been named an OpenAI Partner. As part of the OpenAI Partner Network...')).toBe('OpenAI');
		expect(partnerOf('Today: The third in-world meetup of the three.ws User Group hosted by @IBM')).toBe('IBM');
		expect(partnerOf('We are thrilled to announce three.ws has been accepted into the NVIDIA Developer Program')).toBe('NVIDIA');
	});

	it('credits the partner named first, not one mentioned later in the post', () => {
		expect(partnerOf("We're partnering with the University of Southern California (USC) to build the agent economy, with IBM tooling")).toBe('USC');
		expect(partnerOf("three.ws is listed on @AnthropicAI's official MCP Registry, and our OpenAI connector is next")).toBe('Anthropic');
	});

	it('ignores a partner named without a relationship, or only after the opening', () => {
		expect(partnerOf('We tried the new IBM model on our avatars today and it is fast.')).toBeNull();
		const late = `${'A long post about avatar animation and the pose studio. '.repeat(4)}We are an official IBM partner.`;
		expect(partnerOf(late)).toBeNull();
		expect(partnerOf('')).toBeNull();
		expect(partnerOf(undefined)).toBeNull();
	});

	it("does not count a post addressed to someone or congratulating someone else's news", () => {
		expect(partnerOf('@someone We are building 3D on-chain. Yes, we are partnered with IBM.')).toBeNull();
		expect(partnerOf('Congrats to @friend on becoming an OpenAI Select Partner.')).toBeNull();
		expect(partnerOf('.@trythreews officially listed on Anthropic MCP Registry')).toBe('Anthropic');
	});
});
