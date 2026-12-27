import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	LANDING_PAGES,
	headMetadata,
	findBanned,
	checkLandingMeta,
} from '../scripts/check-landing-meta.mjs';

const page = (head, body = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

function fixture({ pages = {}, locales = {} }) {
	const root = mkdtempSync(join(tmpdir(), 'landing-meta-'));
	mkdirSync(join(root, 'pages'), { recursive: true });
	mkdirSync(join(root, 'public/locales'), { recursive: true });
	for (const file of Object.values(LANDING_PAGES)) {
		writeFileSync(join(root, file), pages[file] ?? page('<title>three.ws</title>'));
	}
	for (const [name, data] of Object.entries(locales)) {
		writeFileSync(join(root, 'public/locales', name), JSON.stringify(data));
	}
	return root;
}

describe('check-landing-meta', () => {
	it('covers the homepage and the key landing routes', () => {
		expect(Object.keys(LANDING_PAGES)).toEqual(['/', '/forge', '/create', '/anatomy', '/grok']);
	});

	it('matches watsonx in any case and Granite only as the model name', () => {
		expect(findBanned('an IBM watsonx.ai brain')).toEqual(['watsonx']);
		expect(findBanned('WATSONX')).toEqual(['watsonx']);
		expect(findBanned('thinks on Granite 3.3')).toEqual(['Granite']);
		expect(findBanned('a granite statue on a plinth')).toEqual([]);
	});

	it('reads the title, every meta content and the catalog keys they name', () => {
		const { strings, keys } = headMetadata(
			page(
				'<title data-i18n="home.meta_title">Home</title>' +
					'<meta name="description" data-i18n-attr="content:home.meta_desc" content="A &amp; B" />' +
					'<meta property="og:title" content="OG" data-i18n-attr="content:home.meta_og_title"/>',
				'<meta name="description" content="watsonx in the body is not head metadata">',
			),
		);
		expect(strings.map((s) => s.where)).toEqual(['<title>', '<meta description>', '<meta og:title>']);
		expect(strings[1].text).toBe('A & B');
		expect(keys).toEqual(['home.meta_title', 'home.meta_desc', 'home.meta_og_title']);
	});

	it('passes clean pages and catalogs', () => {
		const root = fixture({
			pages: { 'pages/home.html': page('<meta name="description" data-i18n-attr="content:home.meta_desc" content="Text to 3D." />') },
			locales: { 'en.json': { home: { meta_desc: 'Text to 3D.' } } },
		});
		expect(checkLandingMeta(root)).toEqual([]);
	});

	it('fails on a stale tag in the page', () => {
		const root = fixture({
			pages: { 'pages/forge.html': page('<meta property="og:description" content="Powered by IBM watsonx.ai (Granite)" />') },
		});
		const problems = checkLandingMeta(root);
		expect(problems).toHaveLength(2);
		expect(problems[0]).toMatch(/^\/forge \(pages\/forge\.html\) <meta og:description> contains "watsonx"/);
	});

	it('fails on a stale translation of a key the page names, and ignores unrelated keys', () => {
		const root = fixture({
			pages: { 'pages/home.html': page('<meta name="twitter:description" data-i18n-attr="content:home.meta_twitter_description" content="Text to 3D." />') },
			locales: {
				'en.json': { home: { meta_twitter_description: 'Text to 3D.' }, galaxy: { meta_title: 'Agent Galaxy · IBM Granite' } },
				'fr.json': { home: { meta_twitter_description: 'Un cerveau IBM watsonx.ai intégré.' } },
			},
		});
		expect(checkLandingMeta(root)).toEqual([
			'/ public/locales/fr.json home.meta_twitter_description contains "watsonx": Un cerveau IBM watsonx.ai intégré.',
		]);
	});

	it('fails when a landing page file is missing', () => {
		const root = mkdtempSync(join(tmpdir(), 'landing-meta-empty-'));
		expect(checkLandingMeta(root)).toHaveLength(Object.keys(LANDING_PAGES).length);
	});
});
