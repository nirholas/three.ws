// The /marketplace hero poster is the page's largest paint, and it sat at the
// end of a waterfall: the page script loaded, then /api/marketplace/agents had
// to finish, and only then did the hero ask /api/explore for its slides and
// fetch a poster. On a Pixel 5 profile (slow 4G, 4x CPU) against production on
// 2026-12-08 that put LCP at 18,356 ms on `img.market-hero-poster`.
//
// The hero list now starts with the page itself (an inline fetch in <head>
// whose promise the script takes) and is requested beside the agents list, not
// after it. A <link rel="preload" as="fetch"> was tried first: Chrome did not
// reuse it for this uncached response and sent the request a second time.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const js = readFileSync(join(ROOT, 'src/marketplace.js'), 'utf8');
const html = readFileSync(join(ROOT, 'pages/marketplace.html'), 'utf8');

function body(name) {
	const start = js.indexOf(`async function ${name}(`);
	expect(start, `${name} exists`).toBeGreaterThan(-1);
	const next = js.indexOf('\nasync function ', start + 1);
	const nextFn = js.indexOf('\nfunction ', start + 1);
	const end = Math.min(...[next, nextFn].filter((i) => i > -1));
	return js.slice(start, end);
}

// The URL loadFeatured() requests, rebuilt from its own searchParams calls.
function featuredUrl() {
	const src = body('loadFeatured');
	const base = src.match(/new URL\(`\$\{API\}(\/[^`]+)`/)[1];
	const params = [...src.matchAll(/url\.searchParams\.set\('([^']+)', '([^']+)'\)/g)].map((m) => `${m[1]}=${m[2]}`);
	return `/api${base}?${params.join('&')}`;
}

describe('/marketplace starts the hero before the agents list finishes', () => {
	it('asks for the hero slides before awaiting the agents list', () => {
		const src = body('loadList');
		const hero = src.indexOf('loadFeatured()');
		const agents = src.indexOf('await fetch(url)');
		expect(hero).toBeGreaterThan(-1);
		expect(agents).toBeGreaterThan(-1);
		expect(hero).toBeLessThan(agents);
		expect(src.match(/loadFeatured\(\)/g)).toHaveLength(1);
	});

	it('starts exactly the request the hero makes from <head>, and the hero takes it', () => {
		const url = featuredUrl();
		expect(url).toBe('/api/explore?source=avatar&quality=high&limit=12');
		const head = html.slice(0, html.indexOf('</head>'));
		const inline = [...head.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((c) => c.includes('__marketHeroList'));
		expect(inline, 'inline starter in <head>').toBeTruthy();
		expect(inline).toContain(`fetch('${url}')`);
		// A rejected early request must not surface as an unhandled rejection.
		expect(inline).toMatch(/__marketHeroList\.catch\(/);
		const src = body('loadFeatured');
		expect(src).toMatch(/window\.__marketHeroList = null/);
		expect(src).toMatch(/early\.catch\(\(\) => null\)\)\s*\)\s*\|\|\s*\(await fetch\(url\)\)/);
	});
});
