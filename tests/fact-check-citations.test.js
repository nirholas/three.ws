// Citation validity for the fact-check benchmark (api/_lib/fact-check-citations.js).
//
// A citation is valid only when the cited page really contains the quoted
// evidence. The HTML fixtures below are trimmed from live en.wikipedia.org
// pages (Water and Tomato, captured 2026-12-08), because Wikipedia's inline
// markup is exactly what broke the first matcher: subscripts split "H2O" into
// "h 2 o", a link closing before a comma left "vegetable ,", footnote markers
// rendered as "[ c ]", and data-mw attributes carry ">" inside quoted values.
// The HTTP cases run against a real local server, not a stubbed fetch.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';

import {
	chainCitationsOf,
	excerptFragments,
	pageContainsExcerpt,
	pageContainsQuote,
	readableText,
	scoreCitations,
	verifyAuthorities,
	verifyAuthority,
	verifyCitations,
} from '../api/_lib/fact-check-citations.js';

const WATER_LEAD =
	'<p id="mwgw"><b id="mwhA">Water</b> is an <a rel="mw:WikiLink" href="https://en.wikipedia.org/wiki/Inorganic_compound" title="Inorganic compound" id="mwhQ">inorganic compound</a> with the <a rel="mw:WikiLink" href="https://en.wikipedia.org/wiki/Chemical_formula" title="Chemical formula" id="mwhg">chemical formula</a> <style data-mw-deduplicate="TemplateStyles:r1123817410" typeof="mw:Extension/templatestyles mw:Transclusion" about="#mwt123" id="mwhw" data-mw=\'{"name":"templatestyles","attrs":{"src":"Module:Chem2/styles.css"},"parts":[{"template":{"target":{"wt":"chem2","href":"./Template:Chem2"},"params":{"1":{"wt":"H2O"}},"i":0}}]}\'>.mw-parser-output .template-chem2-su{display:inline-block;font-size:80%}</style><span class="chemf nowrap" about="#mwt123" id="mwiA">H<sub class="template-chem2-sub">2</sub>O</span>. It is a transparent, tasteless, <a rel="mw:WikiLink" href="https://en.wikipedia.org/wiki/Odorless" title="Odorless" class="mw-redirect" id="mwiQ">odorless</a>,<sup about="#mwt125" class="mw-ref reference" id="cite_ref-21" rel="dc:references" typeof="mw:Transclusion mw:Extension/ref" data-mw=\'{"name":"ref","attrs":{"group":"lower-alpha"},"body":{"id":"mw-reference-text-cite_note-21"}}\'><a href="#cite_note-21" class="mw-selflink-fragment" data-mw-group="lower-alpha" id="mwig"><span class="mw-reflink-text" id="mwiw"><span class="cite-bracket" id="mwjA">[</span>c<span class="cite-bracket" id="mwjQ">]</span></span></a></sup> and <a rel="mw:WikiLink" href="https://en.wikipedia.org/wiki/Color_of_water" title="Color of water" id="mwjg">nearly colorless</a> <a rel="mw:WikiLink" href="https://en.wikipedia.org/wiki/Chemical_substance" title="Chemical substance" class="mw-redirect" id="mwjw">chemical substance</a>.</p>';

const TOMATO_PARAGRAPH =
	'<p id="mwBR8">Although the tomato is <a rel="mw:WikiLink" href="https://en.wikipedia.org/wiki/List_of_culinary_fruits" title="List of culinary fruits" id="mwBSA">cooked and eaten as a vegetable</a>, <a rel="mw:WikiLink" href="https://en.wikipedia.org/wiki/Fruit#Botanic_fruit_and_culinary_fruit" title="Fruit" id="mwBSE">botanically</a>, a tomato is a <a rel="mw:WikiLink" href="https://en.wikipedia.org/wiki/Fruit" title="Fruit" id="mwBSI">fruit</a>, specifically a <a rel="mw:WikiLink" href="https://en.wikipedia.org/wiki/Berry_(botany)" title="Berry (botany)" id="mwBSM">berry</a>.</p>';

// A math template: the data-mw attribute value holds a literal ">".
const ATTRIBUTE_WITH_GT =
	'<p>The speed of light in vacuum is a constant denoted <span class="mwe-math-element" data-mw=\'{"body":{"extsrc":"c_0&lt;/math>"}}\'>c</span>, exactly equal to 299&#8239;792&#8239;458&nbsp;m/s.</p>';

describe('readableText / pageContainsQuote on real Wikipedia markup', () => {
	it('keeps a subscripted formula whole (H<sub>2</sub>O reads as H2O)', () => {
		expect(pageContainsQuote(WATER_LEAD, 'Water is an inorganic compound with the chemical formula H2O.')).toBe(true);
	});

	it('does not put a space between a link and the comma after it', () => {
		expect(
			pageContainsQuote(TOMATO_PARAGRAPH, 'Although the tomato is cooked and eaten as a vegetable, botanically, a tomato is a fruit'),
		).toBe(true);
	});

	it('drops footnote markers, including lettered ones', () => {
		expect(pageContainsQuote(WATER_LEAD, 'It is a transparent, tasteless, odorless, and nearly colorless chemical substance.')).toBe(true);
	});

	it('does not leak attribute values that contain ">" into the text', () => {
		const text = readableText(ATTRIBUTE_WITH_GT);
		expect(text).not.toMatch(/extsrc|\}\}/);
		expect(pageContainsQuote(ATTRIBUTE_WITH_GT, 'a constant denoted c, exactly equal to 299 792 458 m/s')).toBe(true);
	});

	it('keeps words in separate block elements apart', () => {
		expect(readableText('<li>alpha</li><li>beta</li>')).toBe('alpha beta');
		expect(pageContainsQuote('<p>alpha</p><p>beta</p>', 'alphabeta')).toBe(false);
	});

	it('rejects a quote that is not on the page, and an empty quote', () => {
		expect(pageContainsQuote(TOMATO_PARAGRAPH, 'a tomato is a vegetable, botanically')).toBe(false);
		expect(pageContainsQuote(TOMATO_PARAGRAPH, '')).toBe(false);
	});
});

describe('excerptFragments / pageContainsExcerpt (the chain\'s own quoted evidence)', () => {
	it('splits an elided excerpt at the ellipsis and requires every fragment', () => {
		const excerpt = 'Although the tomato is cooked and eaten as a vegetable ... a tomato is a fruit, specifically a berry';
		expect(excerptFragments(excerpt)).toHaveLength(2);
		expect(pageContainsExcerpt(TOMATO_PARAGRAPH, excerpt)).toBe(true);
		expect(pageContainsExcerpt(TOMATO_PARAGRAPH, 'cooked and eaten as a vegetable … a tomato is a nut, specifically')).toBe(false);
	});

	it('drops the cut-off last word of an excerpt truncated at the 200-character cap', () => {
		const full = 'Although the tomato is cooked and eaten as a vegetable, botanically, a tomato is a fruit, specifically a berry';
		const padded = `${full} ${'x'.repeat(200)}`.slice(0, 200);
		const truncated = full.slice(0, full.length - 3);
		expect(pageContainsExcerpt(TOMATO_PARAGRAPH, truncated, { truncated: true })).toBe(true);
		expect(excerptFragments(padded, { truncated: true }).join(' ')).not.toMatch(/xxxx$/);
	});

	it('treats an excerpt with no fragment of four or more words as unverifiable', () => {
		expect(excerptFragments('Yes, a fruit.')).toEqual([]);
		expect(pageContainsExcerpt(TOMATO_PARAGRAPH, 'Yes, a fruit.')).toBe(false);
	});
});

describe('chainCitationsOf', () => {
	it('keeps stance-bearing web sources with an excerpt, heaviest first, capped per claim', () => {
		const result = {
			sources: [
				{ url: 'https://a.example/1', excerpt: 'one two three four', stance: 'neutral', weight: 0.9 },
				{ url: 'https://b.example/2', excerpt: 'one two three four', stance: 'supports', weight: 0.4 },
				{ url: 'https://c.example/3', excerpt: 'one two three four', stance: 'contradicts', weight: 0.8 },
				{ url: 'https://d.example/4', excerpt: '', stance: 'supports', weight: 0.95 },
				{ url: 'image:upload', excerpt: 'one two three four', stance: 'supports', weight: 0.99 },
				{ url: 'https://e.example/5', excerpt: 'one two three four', stance: 'partial', weight: 0.6 },
			],
		};
		const got = chainCitationsOf(result, { perClaim: 2 });
		expect(got.map((c) => c.url)).toEqual(['https://c.example/3', 'https://e.example/5']);
		expect(got[0]).toMatchObject({ quote: 'one two three four', stance: 'contradicts' });
	});

	it('returns nothing for a result with no sources', () => {
		expect(chainCitationsOf(null)).toEqual([]);
		expect(chainCitationsOf({ sources: [] })).toEqual([]);
	});
});

describe('verifyAuthority / verifyCitations over real HTTP', () => {
	let server;
	let base;

	beforeAll(async () => {
		server = createServer((req, res) => {
			if (req.url === '/tomato') {
				res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
				res.end(`<html><body>${TOMATO_PARAGRAPH}</body></html>`);
			} else if (req.url === '/moved') {
				res.writeHead(302, { location: '/tomato' });
				res.end();
			} else if (req.url === '/busy') {
				res.writeHead(503);
				res.end('try later');
			} else if (req.url === '/pdf') {
				res.writeHead(200, { 'content-type': 'application/pdf' });
				res.end('%PDF-1.7');
			} else if (req.url === '/slow') {
				setTimeout(() => {
					res.writeHead(200, { 'content-type': 'text/html' });
					res.end(TOMATO_PARAGRAPH);
				}, 400);
			} else {
				res.writeHead(404);
				res.end('missing');
			}
		});
		await new Promise((r) => server.listen(0, '127.0.0.1', r));
		base = `http://127.0.0.1:${server.address().port}`;
	});

	afterAll(() => new Promise((r) => server.close(r)));

	const quote = 'a tomato is a fruit, specifically a berry';

	it('is valid when the page contains the quote, following redirects', async () => {
		expect(await verifyAuthority({ url: `${base}/tomato`, quote })).toEqual({ status: 'valid' });
		expect(await verifyAuthority({ url: `${base}/moved`, quote })).toEqual({ status: 'valid' });
	});

	it('is invalid when the page answers without the quote, or 404s', async () => {
		expect((await verifyAuthority({ url: `${base}/tomato`, quote: 'a tomato is a vegetable' })).status).toBe('invalid');
		expect((await verifyAuthority({ url: `${base}/gone`, quote })).status).toBe('invalid');
	});

	it('is unreachable (a degradation, not a verdict) on 5xx, timeout, refused connection or a non-text body', async () => {
		expect((await verifyAuthority({ url: `${base}/busy`, quote })).status).toBe('unreachable');
		expect((await verifyAuthority({ url: `${base}/slow`, quote }, { timeoutMs: 50 })).status).toBe('unreachable');
		expect((await verifyAuthority({ url: 'http://127.0.0.1:1/x', quote })).status).toBe('unreachable');
		expect((await verifyAuthority({ url: `${base}/pdf`, quote })).status).toBe('unreachable');
	});

	it('verifies a fixture\'s authorities and the chain\'s excerpts with the right matcher each', async () => {
		const claims = [
			{ claim: 'A tomato is a vegetable.', authority: { url: `${base}/tomato`, quote } },
			{ claim: 'Broken.', authority: { url: `${base}/tomato`, quote: 'not on the page at all' } },
		];
		const labels = await verifyAuthorities(claims, { concurrency: 2 });
		expect(labels.map((c) => c.status)).toEqual(['valid', 'invalid']);

		const chain = await verifyCitations(
			[{ claim: 'A tomato is a vegetable.', url: `${base}/tomato`, quote: 'cooked and eaten as a vegetable ... specifically a berry', excerpt: true }],
			{ concurrency: 1 },
		);
		expect(chain[0].status).toBe('valid');
	});

	it('records citations the deadline cut off as unreachable instead of dropping them', async () => {
		const items = [
			{ claim: 'a', url: `${base}/slow`, quote },
			{ claim: 'b', url: `${base}/slow`, quote },
		];
		const out = await verifyCitations(items, { concurrency: 1, deadlineMs: 100 });
		expect(out).toHaveLength(2);
		expect(out[1]).toMatchObject({ status: 'unreachable', detail: expect.stringMatching(/deadline/) });
	});
});

describe('scoreCitations', () => {
	it('excludes unreachable pages from the validity ratio but lists them as failures', () => {
		const s = scoreCitations([
			{ claim: 'a', url: 'u1', status: 'valid' },
			{ claim: 'b', url: 'u2', status: 'valid' },
			{ claim: 'c', url: 'u3', status: 'invalid', detail: 'page does not contain the quoted evidence' },
			{ claim: 'd', url: 'u4', status: 'unreachable', detail: 'HTTP 503' },
		]);
		expect(s).toMatchObject({ checked: 4, valid: 2, invalid: 1, unreachable: 1, validity_pct: 66.7 });
		expect(s.failures.map((f) => f.status)).toEqual(['invalid', 'unreachable']);
	});

	it('has no validity figure when nothing was reachable', () => {
		expect(scoreCitations([{ claim: 'a', url: 'u', status: 'unreachable' }]).validity_pct).toBeNull();
		expect(scoreCitations([]).validity_pct).toBeNull();
	});
});
