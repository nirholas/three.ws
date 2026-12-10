// A page's canonical, og:url and WebPage JSON-LD url must name the same address.
// When they disagree, a shared link previews as a different page and search
// engines get two answers to "what is this page".
//
// Regression: /ibm/hello carried the x402 demo's og:url, Twitter card and
// JSON-LD (so the partnership page shared as the demo), and /demo pointed its
// og:url at /demo-economy, which is a 404.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

// Pages whose static head is deliberately not the final word.
const EXEMPT = new Map([
	['pages/app.html', 'shared app shell: the server rewrites canonical and og:url per route'],
	['pages/skills.html', 'noindex page that canonicalizes to the marketplace skills tab'],
]);

function htmlFiles(dir) {
	const out = [];
	for (const name of readdirSync(dir)) {
		const full = join(dir, name);
		if (statSync(full).isDirectory()) {
			if (name !== 'vendor' && name !== 'node_modules') out.push(...htmlFiles(full));
		} else if (name.endsWith('.html')) {
			out.push(full);
		}
	}
	return out;
}

const norm = (url) => url.split('#')[0].replace(/\/$/, '');

function headOf(file) {
	const html = readFileSync(file, 'utf8');
	const end = html.indexOf('</head>');
	return end === -1 ? html : html.slice(0, end);
}

function addresses(head) {
	const canonical = head.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)/i)?.[1];
	const ogUrl = head.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)/i)?.[1];
	const ldUrls = [];
	for (const m of head.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
		let data;
		try {
			data = JSON.parse(m[1]);
		} catch {
			continue;
		}
		const nodes = Array.isArray(data) ? data : data['@graph'] || [data];
		for (const node of nodes) {
			if (node && node['@type'] === 'WebPage' && typeof node.url === 'string') ldUrls.push(node.url);
		}
	}
	return { canonical, ogUrl, ldUrls };
}

const pages = htmlFiles(join(ROOT, 'pages'))
	.map((file) => ({ file, rel: relative(ROOT, file), ...addresses(headOf(file)) }))
	.filter((p) => p.canonical && p.ogUrl && !EXEMPT.has(p.rel));

describe('canonical, og:url and JSON-LD agree on every page', () => {
	it('finds the pages to check', () => {
		expect(pages.length).toBeGreaterThan(300);
	});

	it('og:url names the canonical address', () => {
		const wrong = pages
			.filter((p) => norm(p.ogUrl) !== norm(p.canonical))
			.map((p) => `${p.rel}: canonical ${p.canonical}, og:url ${p.ogUrl}`);
		expect(wrong).toEqual([]);
	});

	it('the WebPage JSON-LD url names the canonical address', () => {
		const wrong = pages
			.flatMap((p) => p.ldUrls.filter((u) => norm(u) !== norm(p.canonical)).map((u) => `${p.rel}: canonical ${p.canonical}, JSON-LD ${u}`));
		expect(wrong).toEqual([]);
	});

	it('the IBM partnership page describes itself, not the x402 demo', () => {
		for (const rel of ['pages/ibm/hello.live.html', 'pages/ibm/hello.html']) {
			const head = headOf(join(ROOT, rel));
			expect(head, rel).not.toMatch(/name="twitter:title" content="x402 Live Demo/);
			expect(head, rel).not.toMatch(/"@type":"WebPage","name":"x402 Live Demo/);
			expect(head, rel).not.toMatch(/property="og:image:alt" content="x402 Live Demo/);
			expect(head, rel).not.toMatch(/(og|twitter):image" content="[^"]*p=%2Fibm%2Fx402-demo/);
		}
	});

	it('routed pages outside the catalog still declare a canonical address', () => {
		// The meta injector only covers pages listed in data/pages.json, so these
		// carry their own tag. /x-pricing is a variant of /pricing and says so.
		const expected = {
			'pages/bounties.html': 'https://three.ws/bounties',
			'pages/city.html': 'https://three.ws/city',
			'pages/x-pricing.html': 'https://three.ws/pricing',
		};
		for (const [rel, url] of Object.entries(expected)) {
			expect(addresses(headOf(join(ROOT, rel))).canonical, rel).toBe(url);
		}
	});

	it('every exempt page still exists', () => {
		for (const rel of EXEMPT.keys()) expect(() => statSync(join(ROOT, rel)), rel).not.toThrow();
	});
});

describe('city page copy', () => {
	// The world is walk-only and single-player: no vehicles, no other agents in it.
	it('describes what the city actually has', () => {
		const head = headOf(join(ROOT, 'pages/city.html'));
		const en = JSON.parse(readFileSync(join(ROOT, 'public/locales/en.json'), 'utf8')).city;
		for (const text of [head, en.meta_description, en.meta_og_description, en.meta_twitter_description]) {
			expect(text).not.toMatch(/\bdrive\b/i);
			expect(text).not.toMatch(/other agents/i);
		}
		expect(en.meta_description).toMatch(/OpenStreetMap/);
	});
});
