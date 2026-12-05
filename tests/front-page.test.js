// The model archive at /archive: pages/front.html, src/front/logic.js and the
// inline theme boot, run in a vm. The forwards that send old /?category= and
// desktop links on are on the homepage now: tests/homepage-route.test.js.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
	CATEGORIES,
	ARCHIVE_PATH,
	parseState,
	stateToSearch,
	archiveHref,
	feedUrl,
	columnCount,
	placeCards,
	cardRatio,
	cardTitle,
	cardAlt,
	remixHref,
	emptyCopy,
	formatCount,
} from '../src/front/logic.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');
const html = read('pages/front.html');
const vercel = JSON.parse(read('vercel.json'));

function inlineScript(marker) {
	const m = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find((x) => x[1].includes(marker));
	if (!m) throw new Error(`no inline script containing ${marker}`);
	return m[1];
}

function runTheme(saved, prefersDark = false) {
	const attrs = {};
	const ctx = {
		localStorage: { getItem: () => saved },
		document: { documentElement: { setAttribute: (k, v) => (attrs[k] = v) } },
		window: { matchMedia: (q) => ({ matches: q.includes('dark') ? prefersDark : !prefersDark }) },
	};
	vm.runInNewContext(inlineScript('Archive theme boot'), ctx);
	return attrs['data-theme'];
}

describe('archive theme boot', () => {
	it('is light unless the visitor picked dark, or auto on a dark system', () => {
		expect(runTheme(null)).toBe('light');
		expect(runTheme('light')).toBe('light');
		expect(runTheme('dark')).toBe('dark');
		expect(runTheme('auto', true)).toBe('dark');
		expect(runTheme('auto', false)).toBe('light');
	});
});

describe('front page markup', () => {
	it('carries every element src/front/main.js looks up', () => {
		const main = read('src/front/main.js');
		const ids = [...main.matchAll(/\$\('#([\w-]+)'\)/g)].map((m) => m[1]);
		expect(ids.length).toBeGreaterThan(8);
		for (const id of ids) expect(html, id).toContain(`id="${id}"`);
		expect(html).toContain('<script type="module" src="/src/front/main.js"></script>');
	});

	it('renders one crawlable chip per category, in order', () => {
		const chips = [...html.matchAll(/data-category="([^"]*)" href="([^"]*)"/g)].map((m) => [m[1], m[2]]);
		expect(chips).toEqual(CATEGORIES.map((c) => [c.id, archiveHref({ category: c.id, sort: 'fresh' })]));
	});

	it('posts the prompt to the Forge and keeps the homepage and desktop reachable', () => {
		expect(html).toMatch(/<form[^>]*id="fr-make"[^>]*action="\/forge"[^>]*method="get"/);
		expect(html).toContain('name="prompt"');
		for (const href of ['/', '/desktop', '/desktop?world=1', '/create', '/forge', '/discover', '/gallery']) {
			expect(html, href).toContain(`href="${href}"`);
		}
	});

	it('is canonical at /archive and is the route /archive serves', () => {
		expect(ARCHIVE_PATH).toBe('/archive');
		expect(html).toContain('<link rel="canonical" href="https://three.ws/archive" />');
		expect(html).toContain('<meta property="og:url" content="https://three.ws/archive" />');
		expect(vercel.routes.find((r) => r.src === '/archive/?').dest).toBe('/front.html');
	});

	it('leaves the Organization and WebSite nodes to the homepage and points at them', () => {
		const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
		expect(ld['@type']).toBe('CollectionPage');
		expect(ld.url).toBe('https://three.ws/archive');
		expect(ld.isPartOf['@id']).toBe('https://three.ws/#website');
		expect(ld.publisher['@id']).toBe('https://three.ws/#organization');
	});
});

describe('URL state', () => {
	it('parses known values and falls back on anything else', () => {
		expect(parseState('')).toEqual({ category: '', sort: 'fresh' });
		expect(parseState('?category=creature&sort=top')).toEqual({ category: 'creature', sort: 'top' });
		expect(parseState('?category=weapons&sort=random')).toEqual({ category: '', sort: 'fresh' });
	});

	it('omits defaults so the plain homepage stays /', () => {
		expect(stateToSearch({ category: '', sort: 'fresh' })).toBe('');
		expect(stateToSearch({ category: 'scene', sort: 'top' })).toBe('?category=scene&sort=top');
		expect(stateToSearch({ category: 'nope', sort: 'fresh' })).toBe('');
		for (const s of ['', '?category=item', '?sort=top', '?category=vehicle&sort=top']) {
			expect(stateToSearch(parseState(s))).toBe(s);
		}
	});

	it('builds archive links under /archive', () => {
		expect(archiveHref({ category: '', sort: 'fresh' })).toBe('/archive');
		expect(archiveHref({ category: 'scene', sort: 'top' })).toBe('/archive?category=scene&sort=top');
	});

	it('builds the archive request', () => {
		expect(feedUrl({ category: '', sort: 'fresh' })).toBe('/api/forge-gallery?scope=archive&limit=24');
		expect(feedUrl({ category: 'avatar', sort: 'top' }, 'abc', 12)).toBe(
			'/api/forge-gallery?scope=archive&limit=12&sort=top&category=avatar&cursor=abc',
		);
	});
});

describe('masonry', () => {
	it('picks 1 to 4 columns by feed width', () => {
		expect([320, 459, 460, 759, 760, 1119, 1120, 2400].map(columnCount)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
	});

	it('drops each card in the shortest column, leftmost on ties', () => {
		expect(placeCards([1, 1, 1, 1], 2)).toEqual([0, 1, 0, 1]);
		expect(placeCards([2, 1, 1, 1], 2)).toEqual([0, 1, 1, 0]);
		expect(placeCards([1, 1, 1], 1)).toEqual([0, 0, 0]);
		expect(placeCards([1, NaN, -3, 1], 2)).toEqual([0, 1, 0, 1]);
	});

	it('keeps columns balanced within one card height', () => {
		const ratios = Array.from({ length: 200 }, (_, i) => 0.5 + ((i * 37) % 17) / 10);
		const cols = placeCards(ratios, 4, 0.05);
		const heights = [0, 0, 0, 0];
		cols.forEach((c, i) => (heights[c] += ratios[i] + 0.05));
		expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(Math.max(...ratios) + 0.05);
	});

	it('clamps freak aspect ratios', () => {
		expect(cardRatio(1000, 1000)).toBe(1);
		expect(cardRatio(4000, 100)).toBe(0.4);
		expect(cardRatio(100, 4000)).toBe(2.2);
		expect(cardRatio(0, 10)).toBe(1);
	});
});

describe('card text', () => {
	it('tidies and caps the prompt', () => {
		expect(cardTitle({ prompt: '  a   brass\nowl ' })).toBe('a brass owl');
		expect(cardTitle({})).toBe('Untitled model');
		const long = cardTitle({ prompt: 'x '.repeat(200) });
		expect(long.length).toBeLessThanOrEqual(140);
		expect(long.endsWith('...')).toBe(true);
	});

	it('prefers the vision caption for alt text', () => {
		expect(cardAlt({ prompt: 'owl', caption: 'A brass owl on a perch' })).toBe('A brass owl on a perch');
		expect(cardAlt({ prompt: 'owl', caption: '  ' })).toBe('owl');
	});

	it('pre-fills the Forge for "make one like it"', () => {
		expect(remixHref({ prompt: 'a red car & a dog' })).toBe('/forge?prompt=a+red+car+%26+a+dog');
		expect(remixHref({ prompt: '' })).toBe('/forge');
	});

	it('writes a helpful empty state per category', () => {
		expect(emptyCopy('vehicle').title).toBe('No vehicles yet');
		expect(emptyCopy('vehicle').body).toContain('3D vehicle');
		expect(emptyCopy('').title).toBe('Nothing here yet');
	});

	it('formats the archive count', () => {
		expect(formatCount(57667)).toBe('57,667');
		expect(formatCount(0)).toBe('');
		expect(formatCount(NaN)).toBe('');
	});
});
