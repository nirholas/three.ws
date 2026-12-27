// /head-studio wiring and boot. The model itself is covered by
// tests/gnm-head.test.js; scripts/head-studio-browser-check.mjs drives the
// page in headless Chromium.

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(ROOT, path), 'utf8');
const html = read('pages/head-studio.html');
const js = read('src/head-studio/main.js');
const routes = JSON.parse(read('vercel.json')).routes;
const pages = JSON.parse(read('data/pages.json'));
const vite = read('vite.config.js');
const nav = read('public/nav-data.js');

function declaredPaths(node, out = new Set()) {
	if (Array.isArray(node)) node.forEach((value) => declaredPaths(value, out));
	else if (node && typeof node === 'object') {
		if (typeof node.path === 'string') out.add(node.path);
		Object.values(node).forEach((value) => declaredPaths(value, out));
	}
	return out;
}

describe('Head Studio page wiring', () => {
	it('is reachable in production, development, navigation and discovery', () => {
		expect(routes.find((route) => route.src === '/head-studio/?')?.dest).toBe('/head-studio.html');
		expect(vite).toContain("'head-studio': resolve(__dirname, 'pages/head-studio.html')");
		expect(vite).toContain("'/head-studio': resolve(root, 'pages/head-studio.html')");
		expect(nav).toContain("href: '/head-studio'");
		const paths = declaredPaths(pages);
		expect(paths.has('/head-studio')).toBe(true);
		expect(paths.has('/docs/head-studio')).toBe(true);
		expect(existsSync(resolve(ROOT, 'docs/head-studio.md'))).toBe(true);
	});

	it('ships the model pack it loads, under the size budget', () => {
		expect(html).toContain('href="/gnm/gnm-head-v3.bin"');
		const size = statSync(resolve(ROOT, 'public/gnm/gnm-head-v3.bin')).size;
		expect(size).toBeLessThan(20e6);
	});

	it('mounts every static element the client looks up', () => {
		const ids = [...js.matchAll(/\$\('([a-z0-9-]+)'\)/g)].map((match) => match[1]);
		const dynamic = [...js.matchAll(/\$\(`(hs-[a-z]+-)\$\{/g)].map((match) => match[1]);
		expect(ids.length).toBeGreaterThan(15);
		for (const id of new Set(ids)) expect(html, `missing #${id}`).toContain(`id="${id}"`);
		for (const prefix of dynamic) for (const mode of ['semantic', 'blend', 'advanced']) expect(html).toContain(`id="${prefix}${mode}"`);
	});

	it('designs the loading and error states and keeps the model off the main thread', () => {
		expect(html).toContain('hs-overlay--loading');
		expect(html).toContain('role="progressbar"');
		expect(html).toContain('hs-overlay--error');
		expect(html).toContain('id="hs-retry"');
		expect(js).toContain("new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })");
	});

	it('credits Google under Apache-2.0 without claiming any affiliation', () => {
		expect(html).toContain('GNM Head © Google LLC, Apache-2.0');
		expect(html).toContain('not affiliated with Google');
		expect(read('NOTICE')).toContain('GNM Head (https://github.com/google/gnm), Apache License 2.0');
		for (const text of [html, read('docs/head-studio.md')]) {
			expect(text).not.toMatch(/\bofficial\b/i);
			expect(text).not.toMatch(/\bpartner(ed|ship)?\b/i);
			expect(text).not.toMatch(/[\u2013\u2014]/);
		}
	});
});
