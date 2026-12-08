// @vitest-environment jsdom
//
// A catalog miss must never clobber the DOM. translate() echoes the key back
// when a string is in neither the active catalog nor the English fallback
// (visible-in-QA behavior for programmatic t() calls), but applyCatalog used
// to write that echo into the element, replacing real English source text with
// "nav.c3spxn". Seen live when nav-data.js gained items ("Daily Match") after
// the last i18n-nav-harvest run: the mega-menu rendered raw hashed keys.
// These tests pin the rule: translated values swap in, misses leave the
// element exactly as rendered.

import { describe, it, expect, beforeEach } from 'vitest';
import { applyCatalog, translate } from '../src/i18n.js';

// Runtime-shaped t: one known key, everything else is a total miss that echoes
// the key, exactly like translate() with the key absent from both catalogs.
const t = (key) => (key === 'nav.known' ? 'Conocido' : key);

describe('applyCatalog on catalog misses', () => {
	beforeEach(() => {
		document.body.innerHTML = '';
	});

	it('keeps the English source text when a data-i18n key misses', () => {
		document.body.innerHTML =
			'<span data-i18n="nav.c3spxn">Daily Match</span>' +
			'<span data-i18n="nav.known">Known</span>';
		applyCatalog(document, t);
		const [miss, hit] = document.querySelectorAll('span');
		expect(miss.textContent).toBe('Daily Match');
		expect(hit.textContent).toBe('Conocido');
	});

	it('keeps existing markup when a data-i18n-html key misses', () => {
		document.body.innerHTML =
			'<p data-i18n-html="home.gone">real <strong>english</strong> copy</p>';
		applyCatalog(document, t);
		expect(document.querySelector('p').innerHTML).toBe('real <strong>english</strong> copy');
	});

	it('keeps existing attribute values when a data-i18n-attr key misses', () => {
		document.body.innerHTML =
			'<a data-i18n-attr="aria-label:nav.7ue3ei" aria-label="Daily Match standings">x</a>';
		applyCatalog(document, t);
		expect(document.querySelector('a').getAttribute('aria-label')).toBe(
			'Daily Match standings',
		);
	});

	it('translate() still echoes the key for programmatic callers', () => {
		expect(translate('nav.nope', {}, { catalog: {}, fallback: {} })).toBe('nav.nope');
	});
});

// The translate gate rejects a value the model returned unchanged ("untranslated
// echo") so English never ships under another language's name. Measured on the
// 2026-12-08 Malay run, the same rule also rejected values that are correctly
// identical in every language, three rounds each, so those keys stayed missing
// in every catalog forever and held the whole locale out of the switcher:
// identifier-only values (domains, API paths, filenames, package names, env
// names) and a few prose-looking values that are names or citations. The first
// group is a rule bug and is fixed in isEcho; the second is recorded with a
// reason per key in data/i18n-verbatim-keys.json, which translate copies from
// English instead of asking a model.
describe('untranslated-echo gate false positives', async () => {
	const { readFileSync } = await import('node:fs');
	const { isEcho } = await import('../scripts/lib/i18n-quality.mjs');
	const { flatten, loadVerbatimKeys, splitVerbatim } = await import('../scripts/lib/i18n-shared.mjs');
	const echo = (s) => isEcho(s, s, s);

	it('does not call an identifier-only value an untranslated echo', () => {
		for (const s of [
			'github.com/nirholas/three.ws',
			'registry.modelcontextprotocol.io/?q=three.ws',
			'/api/scenes/my-lobby',
			'.well-known/oauth-authorization-server',
			'three-ws-mark.png<br><span data-dims="three-ws-mark.png">898 &times; 1024</span>',
			'@three-ws/avatar SDK',
			'AGENT_TRADE_PRICE_SOL',
			'api/_lib/aws-marketplace.js',
			'?env=studio&autoplay=true&ground=false',
			'FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump',
		]) {
			expect(echo(s), s).toBe(false);
		}
	});

	it('does not call a value made only of do-not-translate terms an untranslated echo', () => {
		// "Forge: AI 3D Model Generator" is a glossary term: the masker turns it
		// into one sentinel, so the model has nothing to translate.
		expect(isEcho('[[T0]]', '[[T0]]', 'Forge: AI 3D Model Generator')).toBe(false);
		expect(isEcho('[[T0]] · [[T1]]', '[[T0]] · [[T1]]', 'Forge: AI 3D Model Generator · three.ws')).toBe(false);
	});

	it('still rejects English prose returned unchanged, with or without an identifier in it', () => {
		expect(echo('Generate a textured model from one prompt')).toBe(true);
		expect(echo('Read the full guide at github.com/nirholas/three.ws before you start')).toBe(true);
		expect(echo('Set AGENT_TRADE_PRICE_SOL to change what each trade costs')).toBe(true);
	});

	const en = flatten(JSON.parse(readFileSync('public/locales/en.json', 'utf8')));
	const verbatim = loadVerbatimKeys();

	it('records a reason for every verbatim key, and every key still exists in en.json', () => {
		expect(Object.keys(verbatim).length).toBeGreaterThan(0);
		for (const [key, reason] of Object.entries(verbatim)) {
			expect(typeof en[key], `${key} is not in en.json`).toBe('string');
			expect(String(reason).trim().length, `${key} needs a reason`).toBeGreaterThanOrEqual(20);
		}
	});

	it('copies missing verbatim keys from English and leaves every other key for a model', () => {
		const key = Object.keys(verbatim)[0];
		const { copied, rest } = splitVerbatim([key, 'nav.some_prose'], en, verbatim);
		expect(copied).toEqual({ [key]: en[key] });
		expect(rest).toEqual(['nav.some_prose']);
	});
});
