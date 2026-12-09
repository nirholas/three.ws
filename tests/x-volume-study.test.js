import { describe, it, expect } from 'vitest';
import {
	catalogRow,
	mergeRows,
	percentileAmong,
	publicExcerpt,
	replyOnlyRows,
	rollupBars,
	scrapeRow,
	spearman,
	storedRow,
	verdictOf,
} from '../api/_lib/x-content/volume-study.js';

const at = (iso) => Math.floor(Date.parse(iso) / 1000);

describe('catalogRow', () => {
	it('reads an X API catalog post into a study row, telling posts, replies and thread continuations apart', () => {
		const original = catalogRow({
			id: '1',
			createdAt: '2026-11-01T15:00:00.000Z',
			text: 'Shipped the avatar studio https://t.co/abc',
			kind: 'original',
			metrics: { like_count: 12, retweet_count: 3, quote_count: 2, reply_count: 4, bookmark_count: 1, impression_count: 900 },
			media: [{ type: 'video' }],
			links: [],
		});
		expect(original).toMatchObject({ id: '1', atSec: at('2026-11-01T15:00:00Z'), kind: 'post', quote: false, video: true, image: false, link: true, likes: 12, reposts: 5, impressions: 900 });

		const reply = catalogRow({ id: '2', createdAt: '2026-11-01T16:00:00Z', text: '@someone thanks', kind: 'replied_to', metrics: {} });
		expect(reply).toMatchObject({ kind: 'reply', thread: false, likes: null, reposts: null });

		const thread = catalogRow({ id: '3', createdAt: '2026-11-01T16:05:00Z', text: 'Part two of the update', kind: 'quoted,replied_to' });
		expect(thread).toMatchObject({ kind: 'reply', thread: true, quote: true });
	});
});

describe('mergeRows', () => {
	const scraped = [
		scrapeRow({ tweetId: '10', postedAt: '2026-09-01T12:00:00Z', text: 'full copy of the post, long', hasImage: true, urls: [], likes: 1, retweets: 0, replies: 0, views: 50 }),
		scrapeRow({ tweetId: '11', postedAt: '2026-09-02T12:00:00Z', text: 'removed later', urls: [], likes: 0 }),
		scrapeRow({ tweetId: '9', postedAt: '2026-04-01T12:00:00Z', text: 'before the catalog window', urls: [] }),
	];
	const catalog = [catalogRow({ id: '10', createdAt: '2026-09-01T12:00:00Z', text: 'full copy', kind: 'original', metrics: { like_count: 40, impression_count: 4000 } })];
	const stored = [storedRow({ id: '10', at: '2026-09-01T12:00:00Z', text: 'full', link: 'head', source: 'hand', impressions: 3900 })];

	it('takes metrics from the catalog, the longest copy from any source and the author from the stored outcomes', () => {
		const rows = mergeRows({ catalog, scraped, stored }, at('2026-04-29T00:00:00Z'));
		const row = rows.find((r) => r.id === '10');
		expect(row).toMatchObject({ likes: 40, impressions: 4000, text: 'full copy of the post, long', source: 'hand', deleted: false });
	});

	it('flags a scraped post the catalog no longer has as deleted, but only inside the window the catalog covers', () => {
		const rows = mergeRows({ catalog, scraped, stored }, at('2026-04-29T00:00:00Z'));
		expect(rows.find((r) => r.id === '11').deleted).toBe(true);
		expect(rows.find((r) => r.id === '9').deleted).toBe(false);
		expect(rows.map((r) => r.id)).toEqual(['9', '10', '11']);
	});
});

describe('replyOnlyRows', () => {
	it('keeps only replies with no timeline post within the hour either side', () => {
		const rows = [
			{ id: 'p', kind: 'post', atSec: 10_000 },
			{ id: 'r-near', kind: 'reply', atSec: 10_000 + 3000 },
			{ id: 'r-before', kind: 'reply', atSec: 10_000 - 3600 },
			{ id: 'r-clear', kind: 'reply', atSec: 10_000 + 3601 },
		];
		expect(replyOnlyRows(rows).map((r) => r.id)).toEqual(['r-clear']);
	});
});

describe('rollupBars', () => {
	it('sums 15-minute volume into hourly bars and carries the close through an hour nothing traded', () => {
		const h = 3600;
		const candles = [
			{ t: 0, c: 1, v: 10 },
			{ t: 900, c: 2, v: 5 },
			{ t: 2 * h + 1800, c: 3, v: 7 },
		];
		expect(rollupBars(candles)).toEqual([
			[0, 2, 15],
			[h, 2, 0],
			[2 * h, 3, 7],
		]);
	});
});

describe('percentileAmong / verdictOf', () => {
	const control = [-1, -0.5, 0, 0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.5];
	it('places a lift among ordinary moments', () => {
		expect(percentileAmong(control, 2)).toBe(1);
		expect(percentileAmong(control, -2)).toBe(0);
		expect(percentileAmong(control, 0.5)).toBe(0.5);
		expect(percentileAmong([], 1)).toBeNull();
	});

	it('calls a post that beat 90% of ordinary moments "moved" only when volume was not already climbing into it', () => {
		expect(verdictOf({ lift: 2, net: 1.5 }, 0.95)).toBe('moved');
		expect(verdictOf({ lift: 2, net: -0.2 }, 0.95)).toBe('rode');
		expect(verdictOf({ lift: 2, net: null }, 0.95)).toBe('rode');
		expect(verdictOf({ lift: 0.3, net: 0 }, 0.7)).toBe('flat');
		expect(verdictOf({ lift: -1, net: 0 }, 0.2)).toBe('quiet');
		expect(verdictOf(null, 0.95)).toBeNull();
	});
});

describe('publicExcerpt', () => {
	it('flattens the copy, drops t.co links and replaces long dashes', () => {
		expect(publicExcerpt('New page \u2014 live\n\nhttps://t.co/xyz')).toBe('New page - live');
	});

	it('keeps $THREE and its mint but hides a post naming another ticker or another token address', () => {
		expect(publicExcerpt('$THREE is live: FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump')).toContain('$THREE');
		expect(publicExcerpt('now paying in $OTHER')).toBeNull();
		expect(publicExcerpt('CA: THREEsynthetic11111111111111111111111111')).toBeNull();
		expect(publicExcerpt('bridge at 0x1111111111111111111111111111111111111111')).toBeNull();
	});

	it('clips long copy with an ellipsis', () => {
		const out = publicExcerpt('a'.repeat(400), 50);
		expect(out.length).toBe(50);
		expect(out.endsWith('…')).toBe(true);
	});
});

describe('spearman', () => {
	it('reads rank agreement, handles ties, and refuses under 8 pairs', () => {
		const xs = [1, 2, 3, 4, 5, 6, 7, 8];
		expect(spearman(xs, xs.map((x) => x * x))).toBe(1);
		expect(spearman(xs, xs.map((x) => -x))).toBe(-1);
		expect(spearman(xs, [1, 1, 1, 1, 2, 2, 2, 2])).toBeCloseTo(0.873, 3);
		expect(spearman(xs, [5, 5, 5, 5, 5, 5, 5, 5])).toBeNull();
		expect(spearman([1, 2, 3], [1, 2, 3])).toBeNull();
	});
});
