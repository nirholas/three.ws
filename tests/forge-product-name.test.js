// The Forge product has one public name, and it is the name filed with NVIDIA
// for the Accelerated Apps Catalog (docs/nvidia-apps-catalog-listing.md):
//
//   Forge: AI 3D Model Generator
//
// NVIDIA's App Publishing team checks that the name in the portal record is the
// name the product page uses. On 2026-11-26 the English page was right, but a
// reviewer whose browser was set to any other language got a different name in
// the tab title and share titles ("Forge · Text & Bild → 3D"), because those
// strings had been translated from the previous English title. The page's
// build-injected structured data also still declared the WebApplication under
// the old registry title. A product name is a proper noun: it must read the
// same in every language and in every machine-readable copy.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readdirSync } from 'node:fs';

import { rewriteHead } from '../server/seo-head.mjs';
import { isAllowed } from '../api/_lib/portal/robots.js';
import { jsonLdNodes, SOFTWARE_APPLICATION_TYPES, ORGANIZATION_ID } from '../api/_lib/structured-data.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const readJSON = (rel) => JSON.parse(read(rel));

const NAME = 'Forge: AI 3D Model Generator';
const TITLE = `${NAME} · three.ws`;
const stripTags = (s) => String(s).replace(/<[^>]+>/g, '');

const APP_ID = 'https://three.ws/forge#app';
const FORGE_URL = 'https://three.ws/forge';
const registry = () => readJSON('data/pages.json').sections.flatMap((s) => s.pages || []);
const meta = (html, attr, key) =>
	html.match(new RegExp(`<meta[^>]*${attr}="${key}"[^>]*content="([^"]*)"`, 'i'))?.[1] ??
	html.match(new RegExp(`<meta[^>]*content="([^"]*)"[^>]*${attr}="${key}"`, 'i'))?.[1];
const appNodes = (html) => SOFTWARE_APPLICATION_TYPES.flatMap((t) => jsonLdNodes(html, t));
const htmlFiles = (dir) =>
	readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
		e.isDirectory() ? htmlFiles(path.join(dir, e.name)) : e.name.endsWith('.html') ? [path.join(dir, e.name)] : [],
	);

const i18nrc = readJSON('.i18nrc.json');
const locales = [i18nrc.entryLocale, ...i18nrc.outputLocales];

describe('Forge product name', () => {
	it('is the page heading and title in the page source', () => {
		const html = read('pages/forge.html');
		const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
		expect(stripTags(h1)).toBe(NAME);
		expect(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]).toBe(TITLE);
	});

	it.each(locales)('reads the same in the %s catalog', (code) => {
		const forge = readJSON(`${i18nrc.output}/${code}.json`).forge || {};
		expect(forge.meta_title).toBe(TITLE);
		expect(forge.meta_og_title).toBe(NAME);
		expect(forge.meta_twitter_title).toBe(NAME);
		// A locale without the heading key falls back to English at runtime, and
		// the next translation run would fill it in with a translated name.
		expect(stripTags(forge.product_name)).toBe(NAME);
	});

	it('is protected from translation by the glossary', () => {
		// "Forge" is already a glossary term; the descriptor has to be one too, so
		// the translator masks the whole name and `i18n:lint` reports a drop.
		expect(i18nrc.doNotTranslate).toContain('Forge');
		expect(i18nrc.doNotTranslate).toContain('AI 3D Model Generator');
	});

	it('is the registry title that drives structured data, sitemap and llms.txt', () => {
		const page = readJSON('data/pages.json')
			.sections.flatMap((s) => s.pages || [])
			.find((p) => p.path === '/forge');
		expect(page.title).toBe(NAME);
	});

	it('is the only name the served page declares in its structured data', () => {
		const out = rewriteHead('/forge', read('pages/forge.html'));
		const names = ['WebPage', 'WebApplication']
			.flatMap((type) => jsonLdNodes(out, type))
			.map((n) => n.name);
		expect(names.length).toBeGreaterThan(0);
		expect([...new Set(names)]).toEqual([NAME]);
	});

	it('is the social preview title, and the description says what Forge does', () => {
		const html = read('pages/forge.html');
		expect(meta(html, 'property', 'og:title')).toBe(NAME);
		expect(meta(html, 'name', 'twitter:title')).toBe(NAME);
		expect(meta(html, 'property', 'og:image:alt')).toBe(NAME);
		for (const desc of [meta(html, 'name', 'description'), meta(html, 'name', 'twitter:description')]) {
			expect(desc).toMatch(/^Forge is a free AI 3D model generator/);
			expect(desc).toMatch(/3D model \(GLB\)/);
		}
		// The share card renders the name, and its description is a whole sentence
		// that fits the card without being cut.
		for (const key of ['og:image', 'twitter:image']) {
			const card = new URL(
				(meta(html, key === 'og:image' ? 'property' : 'name', key) || '').replace(/&amp;/g, '&'),
			);
			expect(card.pathname).toBe('/api/page-og');
			expect(card.searchParams.get('t')).toBe(NAME);
			expect(card.searchParams.get('p')).toBe('/forge');
			const d = card.searchParams.get('d');
			expect(d.length).toBeLessThanOrEqual(140);
			expect(d).toMatch(/\.$/);
		}
	});

	it('is described as one free software application with a category and publisher', () => {
		const out = rewriteHead('/forge', read('pages/forge.html')) || read('pages/forge.html');
		const apps = appNodes(out);
		expect(apps).toHaveLength(1);
		const [app] = apps;
		expect(app['@type']).toBe('WebApplication');
		expect(app['@id']).toBe(APP_ID);
		expect(app.name).toBe(NAME);
		expect(app.url).toBe(FORGE_URL);
		expect(app.description).toMatch(/3D model/);
		expect(app.applicationCategory).toBe('DesignApplication');
		expect(app.operatingSystem).toBeTruthy();
		expect(app.isAccessibleForFree).toBe(true);
		expect(app.offers).toMatchObject({ '@type': 'Offer', price: '0', priceCurrency: 'USD' });
		expect(app.publisher).toMatchObject({ '@type': 'Organization', '@id': ORGANIZATION_ID, name: 'three.ws' });
	});

	it('is the name every other page uses when its structured data points at /forge', () => {
		const offenders = [];
		for (const file of htmlFiles('pages')) {
			for (const node of appNodes(read(file))) {
				if (node.url !== FORGE_URL && node['@id'] !== APP_ID) continue;
				if (node.name !== NAME || node['@id'] !== APP_ID) offenders.push(`${file}: ${node['@id']} ${node.name}`);
			}
		}
		expect(offenders).toEqual([]);
	});

	it('is a title no other catalogued page competes for', () => {
		const rivals = registry().filter((p) => p.path !== '/forge' && /^Forge:/.test(p.title || ''));
		expect(rivals.map((p) => `${p.path}: ${p.title}`)).toEqual([]);
		// The Forge docs page carries the same name behind the Docs prefix.
		expect(registry().find((p) => p.path === '/docs/forge').title).toBe(`Docs · ${NAME}`);
	});

	it('has one canonical address, an indexable robots policy and a sitemap entry', () => {
		const html = read('pages/forge.html');
		const canon = [...html.matchAll(/<link[^>]*rel="canonical"[^>]*href="([^"]+)"/gi)].map((m) => m[1]);
		expect(canon).toEqual([FORGE_URL]);
		expect(meta(html, 'name', 'robots')).toMatch(/^index, follow/);
		const page = registry().find((p) => p.path === '/forge');
		expect(page.indexable).not.toBe(false);
		expect(page.auth).not.toBe('required');
	});

	it('lets the social card crawlers fetch its share image', () => {
		// X's card crawler and Grok's fetcher have no group of their own, so they
		// are judged by "User-agent: *", which disallows /api/. The /forge card is
		// /api/page-og, so it needs its own Allow or X shows a bare link.
		const robots = read('public/robots.txt');
		const html = read('pages/forge.html');
		const card = new URL((meta(html, 'property', 'og:image') || '').replace(/&amp;/g, '&'));
		for (const ua of ['Twitterbot/1.0', 'facebookexternalhit/1.1', 'LinkedInBot/1.0', 'Slackbot-LinkExpanding 1.0']) {
			expect(isAllowed(robots, card.pathname + card.search, ua), ua).toBe(true);
		}
		// The rest of the API stays out of the default group.
		expect(isAllowed(robots, '/api/agents', 'Twitterbot/1.0')).toBe(false);
	});
});
