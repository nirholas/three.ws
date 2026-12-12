import { describe, it, expect } from 'vitest';
import {
	prefersMarkdown,
	varyOnAccept,
	htmlToMarkdown,
	notFoundMarkdown,
	createMarkdownCache,
} from '../server/markdown-negotiation.mjs';

// Pages answer `Accept: text/markdown` with Markdown (server/markdown-negotiation.mjs).
// These pin the negotiation rule, so a browser can never be handed Markdown,
// and the conversion, so an agent gets the page's content and not its chrome.

const ORIGIN = 'https://three.ws';

describe('prefersMarkdown', () => {
	it('serves Markdown to a client that names it', () => {
		expect(prefersMarkdown('text/markdown')).toBe(true);
		expect(prefersMarkdown('text/x-markdown')).toBe(true);
		expect(prefersMarkdown('text/markdown, text/html;q=0.9')).toBe(true);
		expect(prefersMarkdown('text/markdown, */*;q=0.1')).toBe(true);
		expect(prefersMarkdown('TEXT/MARKDOWN')).toBe(true);
	});

	it('serves HTML to every browser Accept header', () => {
		expect(prefersMarkdown('text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8')).toBe(false);
		expect(prefersMarkdown('*/*')).toBe(false);
		expect(prefersMarkdown('')).toBe(false);
		expect(prefersMarkdown(undefined)).toBe(false);
	});

	it('follows quality values between Markdown and HTML', () => {
		expect(prefersMarkdown('text/html, text/markdown;q=0.5')).toBe(false);
		expect(prefersMarkdown('text/markdown;q=0.5, text/html;q=0.4')).toBe(true);
		expect(prefersMarkdown('text/markdown;q=0, text/html')).toBe(false);
		expect(prefersMarkdown('text/markdown;q=0.5, */*')).toBe(false);
	});
});

describe('varyOnAccept', () => {
	it('adds Accept when no Vary was set', () => {
		expect(varyOnAccept({})).toEqual({ Vary: 'Accept' });
	});

	it('appends to a Vary a route already set, whatever its casing', () => {
		expect(varyOnAccept({ vary: 'Origin' })).toEqual({ vary: 'Origin, Accept' });
	});

	it('never duplicates Accept or widens a wildcard', () => {
		expect(varyOnAccept({ Vary: 'accept' })).toEqual({ Vary: 'accept' });
		expect(varyOnAccept({ Vary: '*' })).toEqual({ Vary: '*' });
	});
});

const PAGE = `<!doctype html><html><head>
<title>Pricing · three.ws</title>
<meta name="description" content="Free during open beta.">
<link rel="canonical" href="https://three.ws/pricing">
<script>window.boot = 1</script>
</head><body>
<header class="site"><a href="/">three.ws</a><nav><a href="/docs">Docs</a></nav></header>
<main>
	<h1>Free to start.<br>Scale when ready.</h1>
	<p>Every feature is <strong>free</strong> during the beta. <a href="/create">Build an agent</a>.</p>
	<a class="card" href="/forge"><h3>Forge</h3><p>Text to 3D.</p></a>
	<img src="/hero.png" alt="A 3D avatar">
	<img src="data:image/png;base64,AAAA" alt="inline">
	<img src="/divider.png" alt="">
	<button>Subscribe</button>
	<script>track()</script>
</main>
<footer>© three.ws</footer>
</body></html>`;

describe('htmlToMarkdown', () => {
	const md = htmlToMarkdown(PAGE, { url: `${ORIGIN}/pricing`, origin: ORIGIN });

	it('opens with front matter naming the title, description and canonical URL', () => {
		expect(md.startsWith('---\ntitle: "Pricing · three.ws"\ndescription: "Free during open beta."\nurl: "https://three.ws/pricing"\n---\n')).toBe(true);
	});

	it('converts the main content and keeps a broken display heading on one line', () => {
		expect(md).toContain('# Free to start. Scale when ready.');
		expect(md).toContain('Every feature is **free** during the beta.');
	});

	it('makes links and images absolute', () => {
		expect(md).toContain('[Build an agent](https://three.ws/create)');
		expect(md).toContain('![A 3D avatar](https://three.ws/hero.png)');
	});

	it('turns a card link wrapping blocks into content plus a link, not broken syntax', () => {
		expect(md).toContain('### Forge');
		expect(md).toContain('[Open →](https://three.ws/forge)');
		expect(md).not.toMatch(/\[\s*###/);
	});

	it('drops scripts, controls, chrome, and images that say nothing', () => {
		for (const gone of ['window.boot', 'track()', 'Subscribe', '© three.ws', 'data:image', 'divider.png']) {
			expect(md).not.toContain(gone);
		}
	});

	it('ends with the machine-readable indexes', () => {
		expect(md).toContain('## For agents');
		expect(md).toContain(`(${ORIGIN}/llms.txt)`);
		expect(md).toContain(`(${ORIGIN}/sitemap.xml)`);
	});

	it('uses <body> without the site header when the page has no <main>', () => {
		const out = htmlToMarkdown(
			'<html><head><title>T</title></head><body><header><a href="/">Home</a></header><h2>Body text</h2></body></html>',
			{ url: `${ORIGIN}/t`, origin: ORIGIN },
		);
		expect(out).toContain('## Body text');
		expect(out).toContain('# T');
		expect(out).not.toContain('[Home]');
	});

	it('still says something useful for a page that renders entirely in the browser', () => {
		const out = htmlToMarkdown('<html><head><title>App</title></head><body><div id="root"></div></body></html>', {
			url: `${ORIGIN}/app`,
			origin: ORIGIN,
		});
		expect(out).toContain('renders its content in the browser');
		expect(out).toContain(`${ORIGIN}/llms.txt`);
	});
});

describe('notFoundMarkdown', () => {
	it('names the path and the ways back', () => {
		const md = notFoundMarkdown('/no-such-page', ORIGIN);
		expect(md).toContain('# 404: page not found');
		expect(md).toContain('`/no-such-page`');
		expect(md).toContain(`(${ORIGIN}/llms.txt)`);
		expect(md.length).toBeGreaterThan(200);
	});

	it('cannot be broken out of its code span by the requested path', () => {
		const md = notFoundMarkdown('/a`b\n# injected', ORIGIN);
		expect(md).toContain('`/ab# injected`');
		expect(md).not.toMatch(/^# injected/m);
	});
});

describe('createMarkdownCache', () => {
	it('returns what was stored and evicts the oldest past its bound', () => {
		const cache = createMarkdownCache(2);
		cache.set('a', 'A');
		cache.set('b', 'B');
		cache.set('c', 'C');
		expect(cache.get('a')).toBeUndefined();
		expect(cache.get('b')).toBe('B');
		expect(cache.get('c')).toBe('C');
	});
});
