// The two audit tools behind docs/compliance/audits.md: the live tracking check
// (scripts/audit-privacy-signals.mjs) and the regulator feed reader
// (scripts/law-watch.mjs). Pure parts only; neither test touches the network.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { isTracker, isTrackerStorage, judge, CONSENT_KEY as AUDIT_KEY } from '../scripts/audit-privacy-signals.mjs';
import { CONSENT_KEY } from '../src/shared/cookie-consent.js';
import { feedProblem, matchTopics, parseFeed, toMarkdown, watch } from '../scripts/law-watch.mjs';

const ORIGIN = 'https://three.ws';

describe('audit-privacy-signals', () => {
	it('uses the same consent key as the site', () => expect(AUDIT_KEY).toBe(CONSENT_KEY));

	it('sees our own analytics path as tracking, and the rest of the site as not', () => {
		expect(isTracker('https://three.ws/ingest/e/?ip=1', ORIGIN)).toBe(true);
		expect(isTracker('https://three.ws/ingest', ORIGIN)).toBe(true);
		expect(isTracker('https://three.ws/ingestion-docs', ORIGIN)).toBe(false);
		expect(isTracker('https://three.ws/api/chat', ORIGIN)).toBe(false);
		expect(isTracker('https://us-assets.i.posthog.com/static/array.js', ORIGIN)).toBe(true);
		expect(isTracker('https://stats.g.doubleclick.net/x', ORIGIN)).toBe(true);
		expect(isTracker('https://cdn.jsdelivr.net/npm/three', ORIGIN)).toBe(false);
		expect(isTracker('https://notposthog.com/', ORIGIN)).toBe(false);
		expect(isTracker('https://bit.co/', ORIGIN)).toBe(false);
	});

	it('knows tracker storage from the site\'s own', () => {
		expect(isTrackerStorage('ph_phc_abc_posthog')).toBe(true);
		expect(isTrackerStorage('_ga')).toBe(true);
		expect(isTrackerStorage(CONSENT_KEY)).toBe(false);
		expect(isTrackerStorage('threews:risk-ack')).toBe(false);
	});

	const run = (over) => ({
		control: { hits: ['three.ws/ingest'], loader: true },
		none: { hits: [], loader: true },
		refused: { hits: [], loader: true },
		gpc: { hits: [], loader: true },
		'gpc-accepted': { hits: [], loader: true },
		...over,
	});

	it('passes only what the control proves', () => {
		expect(judge(run()).map((v) => v.verdict)).toEqual(['ok', 'ok', 'ok', 'ok']);
		expect(judge(run({ control: { hits: [], loader: true } })).every((v) => v.verdict === 'not proven')).toBe(true);
		expect(judge(run({ control: 'HTTP 500' })).every((v) => v.verdict === 'not proven')).toBe(true);
		expect(judge(run({ control: { hits: [], loader: false } })).every((v) => v.verdict === 'ok')).toBe(true);
	});

	it('reports tracking even when the control failed', () => {
		const out = judge(run({ control: 'timeout', gpc: { hits: ['three.ws/ingest'], loader: true } }));
		expect(out.find((v) => v.id === 'gpc').verdict).toBe('TRACKED');
	});
});

const RSS = (items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items}</channel></rss>`;
const now = Date.parse('2026-12-15T12:00:00Z');

describe('law-watch', () => {
	it('reads RSS and Atom, one item or many', () => {
		const rss = parseFeed(RSS('<item><title>Data &amp;amp; <![CDATA[<b>privacy</b>]]></title><link>https://a.gov/1</link><pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate></item>'));
		expect(rss).toHaveLength(1);
		expect(rss[0]).toMatchObject({ url: 'https://a.gov/1' });
		expect(rss[0].title).toContain('privacy');
		expect(rss[0].title).not.toContain('<');
		const atom = parseFeed('<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>One</title><link rel="self" href="https://b.gov/s"/><link href="https://b.gov/1"/><updated>2026-12-01T00:00:00Z</updated></entry><entry><title>Two</title><link href="https://b.gov/2"/><updated>2026-12-09T00:00:00Z</updated></entry></feed>');
		expect(atom.map((i) => i.url)).toEqual(['https://b.gov/2', 'https://b.gov/1']);
		expect(() => parseFeed('<html><body>Blocked</body></html>')).toThrow(/not an RSS/);
	});

	it('matches whole word starts, so "minors" is not found in "administrators"', () => {
		const topics = { Minors: ['minors'], Crypto: ['stablecoin'] };
		expect(matchTopics({ title: 'Rules for Stablecoins', summary: '' }, topics)).toEqual(['Crypto']);
		expect(matchTopics({ title: 'Uniminors', summary: 'x' }, topics)).toEqual([]);
	});

	it('calls out a feed that answers but stopped', () => {
		const at = (d) => [{ title: 't', date: new Date(d) }];
		expect(feedProblem(at('2025-11-20'), { silentDays: 60, now })).toMatch(/nothing new for 390 days/);
		expect(feedProblem(at('2026-12-01'), { silentDays: 60, now })).toBe(null);
		expect(feedProblem([], { silentDays: 60, now })).toMatch(/no items/);
	});

	it('keeps going when a feed is down, and says which', async () => {
		const config = {
			silentDays: 60,
			feeds: [{ name: 'Good', url: 'https://good.gov' }, { name: 'Down', url: 'https://down.gov' }],
			federalRegister: { name: 'FR', agencies: [] },
			topics: { Privacy: ['privacy'] },
		};
		const result = await watch(config, {
			days: 30,
			now,
			fetchText: async (url) => {
				if (url.includes('down')) throw new Error('HTTP 503');
				return RSS('<item><title>New privacy rule</title><link>https://good.gov/1</link><pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate></item><item><title>Picnic</title><link>https://good.gov/2</link><pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate></item>');
			},
			fetchRegister: async () => [{ title: 'Old privacy rule', url: 'u', summary: '', date: new Date('2026-01-01') }],
		});
		expect(result.items.map((i) => i.title)).toEqual(['New privacy rule']);
		expect(result.problems).toEqual([expect.stringMatching(/Down: could not be read, HTTP 503/)]);
		const md = toMarkdown(result);
		expect(md).toContain('## Feeds to check');
		expect(md).toContain('- 2026-12-14 [New privacy rule](https://good.gov/1). Good');
	});

	it('has a usable feed list', () => {
		const config = JSON.parse(readFileSync('data/law-feeds.json', 'utf8'));
		for (const f of config.feeds) expect(f.url).toMatch(/^https:\/\//);
		expect(JSON.stringify(config.feeds)).not.toContain('cppa.ca.gov');
		for (const words of Object.values(config.topics)) for (const w of words) expect(w).toBe(w.toLowerCase());
	});
});
