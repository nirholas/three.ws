// @vitest-environment jsdom
//
// /forge-max is pages/forge.html with the High tier set, and it swaps the page
// header for its own name. The swap removed the h1's data-i18n attribute, but
// the h1 is annotated with data-i18n-html, so the locale pass (src/i18n.js),
// which lands after the page script, put "Forge: AI 3D Model Generator" back
// over "Forge Max". Measured in Chromium on the dev server on 2026-12-08: the
// title and subtitle said Forge Max, the heading did not.

import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyCatalog, primeOwnership, resolveKey } from '../src/i18n.js';
import { brandForgeMax, FORGE_MAX_HEADING, FORGE_MAX_SUBTITLE } from '../src/forge-max-mode.js';

const FORGE_HTML = readFileSync('pages/forge.html', 'utf8');
const HEAD = FORGE_HTML.match(/<header class="forge-head">[\s\S]*?<\/header>/)[0];
const EN = JSON.parse(readFileSync('public/locales/en.json', 'utf8'));
const t = (key) => resolveKey(EN, key);

const h1 = () => document.querySelector('.forge-head h1');
const sub = () => document.querySelector('.forge-head p');

beforeEach(() => {
	document.body.innerHTML = HEAD;
});

describe('/forge-max header', () => {
	it('keeps its own heading and subtitle when the locale pass runs after the page script', () => {
		brandForgeMax(document);
		applyCatalog(document, t);
		expect(h1().textContent).toBe(FORGE_MAX_HEADING);
		expect(sub().textContent).toBe(FORGE_MAX_SUBTITLE);
	});

	it('keeps them when the locale runtime saw the header first', () => {
		primeOwnership(document);
		brandForgeMax(document);
		applyCatalog(document, t);
		expect(h1().textContent).toBe(FORGE_MAX_HEADING);
		expect(sub().textContent).toBe(FORGE_MAX_SUBTITLE);
	});

	it('leaves no locale annotation on the swapped elements', () => {
		brandForgeMax(document);
		for (const el of [h1(), sub()]) {
			expect(el.hasAttribute('data-i18n')).toBe(false);
			expect(el.hasAttribute('data-i18n-html')).toBe(false);
		}
	});

	it('the plain /forge header still translates', () => {
		applyCatalog(document, (key) => (key === 'forge.product_name' ? 'Forge<span class="forge-h1-kw">: generador 3D</span>' : t(key)));
		expect(h1().textContent).toBe('Forge: generador 3D');
	});
});
