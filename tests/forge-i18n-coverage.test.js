// @vitest-environment jsdom
//
// Forge ships in every locale the site lists, but on 2026-12-07 a reader in
// any language other than English met a page that was part translated and
// part English: 92 strings in pages/forge.html carried no translation key
// (the Surprise me button, the result toolbar, the art-directed prompt panel,
// the compare drawer, the prompt placeholders, the account note), and every
// string src/forge.js built at runtime (the generate button's waiting labels,
// the saved count, the quality badge, the delete confirmation) was a bare
// English literal the runtime could never reach.
//
// These tests pin the three rules that keep it from happening again:
//   1. every key the page or its JS asks for exists in the English source, so
//      the runtime always has something to fall back to;
//   2. every user-visible string in the markup is either annotated or a proper
//      noun, so new copy cannot land untranslatable without failing here;
//   3. a key missing from a locale reads as English, never as the raw key or a
//      blank.

import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import * as acorn from 'acorn';

import {
	t,
	plural,
	formatNumber,
	formatSeconds,
	formatUsd,
	formatPercent,
	generateLabelText,
} from '../src/forge-i18n.js';
import { describeForgeError, forgeUploadFailure, errorCopyCatalog } from '../src/forge-errors.js';
import { errorsDrift } from '../scripts/i18n-forge-errors.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');
const en = JSON.parse(read('public/locales/en.json'));
const lookup = (key) =>
	key.split('.').reduce((node, part) => (node && typeof node === 'object' ? node[part] : undefined), en);

const html = read('pages/forge.html');

function markupKeys(source) {
	const keys = new Set();
	for (const m of source.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)) keys.add(m[1]);
	for (const m of source.matchAll(/data-i18n-attr="([^"]+)"/g)) {
		for (const pair of m[1].split(';')) {
			const key = pair.split(':')[1];
			if (key && key.trim()) keys.add(key.trim());
		}
	}
	return keys;
}

// Every Forge module that renders copy through the bridge. A module joins
// this list the moment it imports src/forge-i18n.js.
const BRIDGED_MODULES = [
	'src/forge.js',
	'src/forge-wait.js',
	'src/forge-viewer/viewer-guard.js',
	'src/forge-viewer/viewer-controls.js',
	'src/forge-errors.js',
	'src/forge-showcase.js',
	'src/forge-region-edit.js',
	'src/shared/iterate-versions.js',
	'src/forge-reel.js',
	'src/forge-free-status.js',
	'src/forge-free-status-copy.js',
	'src/forge-local-offer.js',
	'src/forge-recovery.js',
	'src/forge-browser-engine.js',
	'src/model-menu.js',
];

// t('forge.x', 'English', ...) and plural('forge.x', n, 'one', 'other', ...).
// The English argument may be a single-quoted, double-quoted or backtick
// literal without interpolation (the bridge interpolates {{vars}} itself).
const LITERAL = String.raw`(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|\`((?:[^\`\\$]|\\.)*)\`)`;
const T_CALL = new RegExp(String.raw`\b(?:ft|ftIfTranslated)\(\s*'(forge\.[\w.]+)'\s*,\s*` + LITERAL, 'g');
const PLURAL_CALL = new RegExp(
	String.raw`\bfplural\(\s*'(forge\.[\w.]+)'\s*,[^,]+,\s*` + LITERAL + String.raw`\s*,\s*` + LITERAL,
	'g',
);
const unescape = (s) => s.replace(/\\(.)/g, '$1');
const pick = (m, start) => unescape(m[start] ?? m[start + 1] ?? m[start + 2] ?? '');

function jsCalls(source) {
	const calls = [];
	for (const m of source.matchAll(T_CALL)) calls.push({ key: m[1], english: pick(m, 2) });
	for (const m of source.matchAll(PLURAL_CALL)) {
		calls.push({ key: `${m[1]}.one`, english: pick(m, 2) });
		calls.push({ key: `${m[1]}.other`, english: pick(m, 5) });
	}
	return calls;
}

// Proper nouns the page shows as-is in every language: engine and product
// names. Anything else visible in the markup needs a translation key.
const PROPER_NOUNS = new Set([
	'NVIDIA',
	'Hunyuan3D',
	'Meshy',
	'Tripo',
	'Rodin',
	'TRELLIS',
	'Stability',
	'Replicate',
	'Modly',
]);

const NON_COPY_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'CODE', 'PRE', 'svg']);
const COPY_ATTRS = ['title', 'aria-label', 'placeholder', 'alt'];

function isExempt(el) {
	for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
		if (n.hasAttribute('data-no-i18n') || NON_COPY_TAGS.has(n.tagName)) return true;
	}
	return false;
}

function isAnnotatedText(el) {
	for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
		if (n.hasAttribute('data-i18n') || n.hasAttribute('data-i18n-html')) return true;
	}
	return false;
}

// A URL or address shown as an example (the Modly address field's
// http://localhost:8765) reads the same in every language.
const isWords = (s) => /\p{L}{2}/u.test(s) && !/^[a-z][\w+.-]*:\/\/\S+$/i.test(s.trim());

function untranslatedMarkup(source) {
	const doc = new JSDOM(source).window.document;
	const misses = [];
	const walker = doc.createTreeWalker(doc.body, 4);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		const text = node.textContent.replace(/\s+/g, ' ').trim();
		if (!text || !isWords(text) || PROPER_NOUNS.has(text)) continue;
		const el = node.parentElement;
		if (isExempt(el) || isAnnotatedText(el)) continue;
		misses.push(`text <${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}>: ${text.slice(0, 80)}`);
	}
	for (const el of doc.body.querySelectorAll(COPY_ATTRS.map((a) => `[${a}]`).join(','))) {
		// Attributes inside a data-i18n-html block are part of that block's
		// translated markup; the element carrying the annotation is not.
		if (isExempt(el) || el.parentElement?.closest('[data-i18n-html]')) continue;
		const wired = (el.getAttribute('data-i18n-attr') || '').split(';').map((p) => p.split(':')[0].trim());
		for (const attr of COPY_ATTRS) {
			const value = el.getAttribute(attr);
			if (!value || !isWords(value) || PROPER_NOUNS.has(value) || wired.includes(attr)) continue;
			misses.push(`${attr} <${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}>: ${value.slice(0, 80)}`);
		}
	}
	return misses;
}

describe('Forge translation keys exist in the English source', () => {
	it('every key pages/forge.html references resolves to a non-empty English string', () => {
		const missing = [...markupKeys(html)].filter((k) => typeof lookup(k) !== 'string' || !lookup(k));
		expect(missing).toEqual([]);
	});

	it.each(BRIDGED_MODULES)('every key %s asks the bridge for is in en.json with the same English', (rel) => {
		const calls = jsCalls(read(rel));
		expect(calls.length).toBeGreaterThan(0);
		const drift = calls
			.filter(({ key, english }) => lookup(key) !== english)
			.map(({ key, english }) => `${key}: code says "${english}", en.json says "${lookup(key)}"`);
		expect(drift).toEqual([]);
	});

});

// The runtime translates a data-i18n-html element by replacing its innerHTML,
// which destroys every child node. A script that grabbed such a child by id at
// load keeps writing to the detached copy: in every locale but English the
// generate button never said "Forging…" or "In line…", and the sketch tab's
// "Required" tag never lit up, because src/forge.js held the pre-translation
// nodes. Each translation keeps the id, so the script has to look it up when
// it writes.
describe('the "while it forges" tips read in the reader language', () => {
	it('every tip carries a key whose English source in en.json is the tip itself', async () => {
		const { FORGE_TIPS } = await import('../src/shared/forge-tips.js');
		const drift = FORGE_TIPS.filter((tip) => !tip.key || lookup(`forge.ui.tip_${tip.key}`) !== tip.tip).map(
			(tip) => `${tip.key ?? '(no key)'}: ${tip.tip}`,
		);
		expect(drift).toEqual([]);
	});

	it('writes the card copy through the bridge, not as English literals', () => {
		const source = read('src/forge-wait.js');
		expect(source).toMatch(/from '\.\/forge-i18n\.js'/);
		expect(source).not.toMatch(/>\/\/ while it forges</);
		expect(source).not.toMatch(/`Try: /);
	});

	it('lets a tip still waiting for its translation read left to right on an RTL page', () => {
		// Untranslated English inside dir=rtl moves its closing period to the
		// front (".noun"); dir=auto lets each tip take the direction of its text.
		const source = read('src/forge-wait.js');
		expect(source).toMatch(/forge-wait-tip" dir="auto"/);
		expect(source).toMatch(/forge-wait-example" dir="auto"/);
	});
});

describe('Forge arrows point the way an RTL reader reads', () => {
	// "View all →" and "text or photos → 3D model" point forward in English.
	// On a right-to-left page forward is leftward, so a → there points back at
	// what the reader just passed. An arrow between two Latin names ("flux →
	// TRELLIS", an operator pipeline) reads left to right and stays.
	const manifest = JSON.parse(read('public/locales/manifest.json'));
	const rtl = manifest.locales.filter((l) => l.dir === 'rtl').map((l) => l.code);

	function forwardArrows(node, prefix, out) {
		for (const [k, v] of Object.entries(node || {})) {
			if (typeof v === 'string') {
				const stray = v.replace(/[A-Za-z]\s*→\s*[A-Za-z]/g, '').includes('→');
				if (stray) out.push(`${prefix}${k}: ${v.slice(0, 60)}`);
			} else if (v && typeof v === 'object') forwardArrows(v, `${prefix}${k}.`, out);
		}
		return out;
	}

	it('lists at least one RTL locale', () => {
		expect(rtl.length).toBeGreaterThan(0);
	});

	it.each(rtl)('%s points every Forge arrow leftward', (code) => {
		const catalog = JSON.parse(read(`public/locales/${code}.json`));
		const out = [];
		forwardArrows(catalog.forge, 'forge.', out);
		forwardArrows(catalog.forge_studio, 'forge_studio.', out);
		expect(out).toEqual([]);
	});
});

describe('script-held nodes survive the translation pass', () => {
	const SCRIPTS = [
		['pages/forge.html', 'src/forge.js'],
		['pages/forge-studio.html', 'src/forge-studio/forge.js'],
	];

	it.each(SCRIPTS)('%s: no id inside translated markup is captured once at load by %s', (page, script) => {
		const doc = new JSDOM(read(page)).window.document;
		const src = read(script);
		const eager = [];
		for (const m of src.matchAll(/^\s*\w+:\s*document\.getElementById\('([\w-]+)'\)/gm)) {
			const el = doc.getElementById(m[1]);
			if (el?.parentElement?.closest('[data-i18n-html]')) eager.push(m[1]);
		}
		expect(eager).toEqual([]);
	});

	it('every locale keeps the ids the script looks up inside translated Forge markup', () => {
		const i18nrc = JSON.parse(read('.i18nrc.json'));
		const withIds = Object.entries(en.forge).filter(([, v]) => typeof v === 'string' && / id="/.test(v));
		expect(withIds.length).toBeGreaterThan(0);
		const dropped = [];
		for (const code of i18nrc.outputLocales) {
			const forge = JSON.parse(read(`public/locales/${code}.json`)).forge || {};
			for (const [key, value] of withIds) {
				if (typeof forge[key] !== 'string') continue;
				for (const [, id] of value.matchAll(/id="([^"]+)"/g)) {
					if (!forge[key].includes(`id="${id}"`)) dropped.push(`${code}: forge.${key} lost #${id}`);
				}
			}
		}
		expect(dropped).toEqual([]);
	});

	it('the resting generate label is read from the translated button markup', () => {
		globalThis.threewsI18n = {
			t: (key) =>
				key === 'forge.generate'
					? '<span id="generate-label">Generieren</span> <kbd class="gen-kbd" aria-hidden="true">↵</kbd>'
					: key,
			getLocale: () => 'de',
		};
		expect(generateLabelText()).toBe('Generieren');
		globalThis.threewsI18n = { t: (key) => key, getLocale: () => 'de' };
		expect(generateLabelText()).toBe('Generate');
		delete globalThis.threewsI18n;
		expect(generateLabelText()).toBe('Generate');
	});
});

// A string the script writes into the page without the bridge reads English in
// every locale. On 2026-12-08 src/forge.js still built about eighty of them by
// hand (the photo check's progress, the queue and offline notes, the engine
// switch notes, the storage outage countdown, every Modly message and the
// local-result save row), so a reader in Arabic or German met English in the
// middle of a generation. This walks the script's syntax tree and fails on any
// string literal that reads as copy and does not go through ft()/fplural().
// A literal that is deliberately not translated (a prompt sent to an engine)
// carries an `i18n-exempt: <reason>` comment on the line above it or above the
// array or property that holds it.
const COPY_WORD = /\b(the|a|an|to|your|you|is|are|of|on|in|and|or|it|this|with|for|no|not|be|was|now|then)\b/i;

function readsAsCopy(raw) {
	const s = raw.replace(/\$\{\}/g, ' ');
	if (/^\s*(https?:|\/|[.#[(@])/.test(s)) return false;
	// Text between two tags (">Free<") is copy even when it is one word. The
	// coin's ticker ($THREE) is a name and reads the same in every language.
	if (/>[^<>]*\p{L}{2}[^<>]*</u.test(s.replace(/\$THREE/g, ''))) return true;
	const text = s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
	if (!/\s/.test(text)) return false;
	const words = text.match(/\p{L}[\p{L}'’-]*/gu) || [];
	if (words.length < 2) return false;
	return COPY_WORD.test(text) || /\p{Lu}\p{Ll}+ \p{Ll}{2,}/u.test(text) || /\p{Ll}[.!?…]$/u.test(text);
}

const NON_COPY_CALLEES =
	/^(\w*\.(querySelector|querySelectorAll|closest|matches|matchMedia|addEventListener|removeEventListener|getAttribute|removeAttribute|hasAttribute|getElementById|getItem|setItem|removeItem|toggle|add|remove|contains)|matchMedia|fetch|CustomEvent|URL)$/;

function calleeName(node) {
	const c = node.callee;
	if (c.type === 'Identifier') return c.name;
	if (c.type === 'MemberExpression') {
		const obj = c.object.type === 'Identifier' ? c.object.name : c.object.type === 'MemberExpression' ? c.object.property.name : '';
		return `${obj}.${c.property.name || ''}`;
	}
	return '';
}

function bareEnglish(source) {
	const comments = [];
	const ast = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true, onComment: comments });
	const exemptLines = new Set();
	for (const c of comments) if (/i18n-exempt:\s*\S/.test(c.value)) exemptLines.add(c.loc.end.line + 1);
	const misses = [];
	const visit = (node, parents) => {
		if (!node || typeof node.type !== 'string') return;
		if (node.type === 'ImportDeclaration' || node.type.startsWith('Export') && node.source) return;
		if (node.type === 'CallExpression') {
			const name = calleeName(node);
			if (name === 'ft' || name === 'ftIfTranslated' || name === 'fplural' || /^console\./.test(name)) return;
			// A selector, event name, storage key or URL argument is code; a
			// callback passed beside it still writes copy, so it is walked.
			if (NON_COPY_CALLEES.test(name)) {
				node.arguments
					.filter((a) => a.type !== 'Literal' && a.type !== 'TemplateLiteral')
					.forEach((a) => visit(a, [node, ...parents]));
				return;
			}
			// setAttribute('aria-label', ...): the name is code, the value is copy.
			if (/\.setAttribute$/.test(name)) {
				node.arguments.slice(1).forEach((a) => visit(a, [node, ...parents]));
				return;
			}
		}
		if (node.type === 'Property' && !node.computed) {
			visit(node.value, [node, ...parents]);
			return;
		}
		let raw = null;
		if (node.type === 'Literal' && typeof node.value === 'string') raw = node.value;
		if (node.type === 'TemplateLiteral') raw = node.quasis.map((q) => q.value.cooked).join('${}');
		if (raw !== null && readsAsCopy(raw)) {
			const exempt = [node, ...parents].some((n) => exemptLines.has(n.loc.start.line));
			if (!exempt) misses.push(`${node.loc.start.line}: ${raw.replace(/\s+/g, ' ').trim().slice(0, 90)}`);
		}
		for (const [k, v] of Object.entries(node)) {
			if (k === 'loc') continue;
			if (Array.isArray(v)) v.forEach((x) => visit(x, [node, ...parents]));
			else if (v && typeof v === 'object' && typeof v.type === 'string') visit(v, [node, ...parents]);
		}
	};
	visit(ast, []);
	return misses;
}

// Modules with no bare English left. A module joins this list when its
// ceiling below reaches 0.
const FULLY_BRIDGED = ['src/forge.js', 'src/forge-errors.js', 'src/forge-showcase.js', 'src/forge-a11y.js', 'src/forge-region-edit.js', 'src/forge-browser-engine.js', 'src/forge-free-status.js', 'src/forge-free-status-copy.js'];

describe('Forge scripts write no copy around the bridge', () => {
	it.each(FULLY_BRIDGED)('%s sends every user-visible string through ft() or fplural()', (rel) => {
		expect(bareEnglish(read(rel))).toEqual([]);
	});

	it('the scanner flags hand-built copy and lets code strings through', () => {
		const flagged = bareEnglish(
			[
				"el.textContent = 'Checking photo…';",
				"btn.title = `Try on ${label} (free)`;",
				"el.setAttribute('aria-label', 'Retry on another engine');",
				"note.innerHTML = '<span class=\"est-free\">Free</span>';",
				"x = cond ? 'billed to your own key' : '';",
			].join('\n'),
		);
		expect(flagged).toHaveLength(5);
		expect(
			bareEnglish(
				[
					"btn.className = 'btn btn-ghost';",
					"document.querySelector('.tier-lock .tier-lock-txt');",
					"el.setAttribute('aria-label', label);",
					"x = ft('forge.ui.in_line', 'In line…');",
					"orbit = `${a}deg ${b}deg auto`;",
					"// i18n-exempt: prompt text the engine reads in English\nconst p = ['a bald eagle statue, wings spread'];",
				].join('\n'),
			),
		).toEqual([]);
	});
});

describe('Forge markup has no untranslatable copy', () => {
	it('every visible string and copy attribute is annotated or a proper noun', () => {
		expect(untranslatedMarkup(html)).toEqual([]);
	});
});

describe('Forge CSS carries no copy of its own', () => {
	// Text in a CSS content: string never reaches the catalog. The cinema
	// hint used to live there and read in English in every language; copy
	// belongs in an annotated attribute the stylesheet reads with attr().
	it('no content: rule in pages/forge.html spells out words', () => {
		const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
		const copy = [...css.matchAll(/content:\s*(['"])(.*?)\1/g)].map((m) => m[2]).filter(isWords);
		expect(copy).toEqual([]);
	});

	it('the cinema hint comes from a translated attribute', () => {
		const doc = new JSDOM(html).window.document;
		const result = doc.getElementById('state-result');
		expect(result.getAttribute('data-cinema-hint')).toBeTruthy();
		expect(result.getAttribute('data-i18n-attr')).toMatch(/data-cinema-hint:forge\.ui\.cinema_hint/);
		expect(html).toMatch(/content:\s*attr\(data-cinema-hint\)/);
	});
});

describe('Forge falls back to English for a missing translation', () => {
	afterEach(() => {
		delete globalThis.threewsI18n;
	});

	it('returns the English source before the runtime has loaded', () => {
		expect(t('forge.ui.saved_count.other', '{{count}} saved', { count: 3 })).toBe('3 saved');
	});

	it('returns the English source when the runtime echoes the key back (a total miss)', () => {
		globalThis.threewsI18n = { t: (key) => key, getLocale: () => 'de' };
		expect(t('forge.ui.in_line', 'In line…')).toBe('In line…');
	});

	it('never shows a blank when the runtime hands back an empty value', () => {
		globalThis.threewsI18n = { t: () => '', getLocale: () => 'de' };
		expect(t('forge.ui.in_line', 'In line…')).toBe('In line…');
	});

	it('uses the translation when the locale has one', () => {
		globalThis.threewsI18n = {
			t: (key, vars) => (key === 'forge.ui.saved_count.other' ? `${vars.count} gespeichert` : key),
			getLocale: () => 'de',
		};
		expect(plural('forge.ui.saved_count', 4, '{{count}} saved', '{{count}} saved')).toBe('4 gespeichert');
	});

	it('picks the singular and plural forms by count and formats the count for the reader', () => {
		globalThis.threewsI18n = { t: (key) => key, getLocale: () => 'de' };
		expect(plural('forge.ui.views_used', 1, '{{count}} reference view', '{{count}} reference views')).toBe(
			'1 reference view',
		);
		expect(plural('forge.ui.views_used', 1200, '{{count}} reference view', '{{count}} reference views')).toBe(
			'1.200 reference views',
		);
	});

	it('formats numbers and seconds in the reader language', () => {
		globalThis.threewsI18n = { t: (key) => key, getLocale: () => 'ar' };
		expect(formatNumber(30000)).toBe(new Intl.NumberFormat('ar').format(30000));
		globalThis.threewsI18n = { t: (key) => key, getLocale: () => 'en' };
		expect(formatSeconds(12)).toBe(
			new Intl.NumberFormat('en', { style: 'unit', unit: 'second', unitDisplay: 'narrow' }).format(12),
		);
	});

	it('writes a price and a percentage the way the reader writes them', () => {
		globalThis.threewsI18n = { t: (key) => key, getLocale: () => 'en' };
		expect(formatUsd(0.5)).toBe('$0.50');
		expect(formatPercent(0.42)).toBe('42%');
		globalThis.threewsI18n = { t: (key) => key, getLocale: () => 'de' };
		expect(formatUsd(0.5)).toBe(new Intl.NumberFormat('de', { style: 'currency', currency: 'USD' }).format(0.5));
		expect(formatUsd(0.5)).not.toBe('$0.50');
		expect(formatPercent(0.42)).toBe(
			new Intl.NumberFormat('de', { style: 'percent', maximumFractionDigits: 0 }).format(0.42),
		);
		globalThis.threewsI18n = { t: (key) => key, getLocale: () => 'ar' };
		expect(formatPercent(0.42)).toBe(
			new Intl.NumberFormat('ar', { style: 'percent', maximumFractionDigits: 0 }).format(0.42),
		);
	});

	it('keeps a percentage between 0 and 100 and survives a price it cannot read', () => {
		globalThis.threewsI18n = { t: (key) => key, getLocale: () => 'en' };
		expect(formatPercent(1.7)).toBe('100%');
		expect(formatPercent(-1)).toBe('0%');
		expect(formatPercent(undefined)).toBe('0%');
		expect(formatUsd('soon')).toBe('$soon');
	});
});

// Every error a Forge endpoint can return is shown from src/forge-errors.js. On
// 2026-12-08 all 453 strings of that map (titles, what happened, what to do,
// the upload toasts and the wait phrases) were bare English, so a reader in
// Arabic or German was told what went wrong in English. The map is now the
// English source of forge.errors.<code>.<field> keys.
describe('Forge error copy reads in the reader language', () => {
	afterEach(() => {
		delete globalThis.threewsI18n;
	});

	// A runtime that knows only the given keys, interpolating as src/i18n.js does.
	const runtime = (locale, table) => ({
		getLocale: () => locale,
		t: (key, vars = {}) =>
			table[key] === undefined ? key : table[key].replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? '')),
	});

	it('en.json carries every key the error map needs, and none it dropped', () => {
		const { want, missing, changed, stale } = errorsDrift(en);
		expect(Object.keys(want).length).toBeGreaterThan(400);
		expect({ missing, changed, stale }).toEqual({ missing: [], changed: [], stale: [] });
	});

	it('every error key resolves through the same lookup the page uses', () => {
		for (const [key, value] of Object.entries(errorCopyCatalog())) expect(lookup(key)).toBe(value);
	});

	it('shows a translated title, explanation and next step when the locale has them', () => {
		globalThis.threewsI18n = runtime('de', {
			'forge.errors.rate_limited.title': 'Kurz durchatmen',
			'forge.errors.rate_limited.what': 'Du hast mehr Anfragen gesendet, als Forge gerade annehmen kann.',
			'forge.errors.rate_limited.todo': 'Warte {{wait}} und versuche es erneut.',
			'forge.ui.err_wait_seconds.other': 'etwa {{count}} Sekunden',
		});
		const d = describeForgeError({ status: 429, body: { error: 'rate_limited', retry_after: 12 } });
		expect(d.title).toBe('Kurz durchatmen');
		expect(d.todo).toBe('Warte etwa 12 Sekunden und versuche es erneut.');
		expect(d.message).toBe(
			'Du hast mehr Anfragen gesendet, als Forge gerade annehmen kann. Warte etwa 12 Sekunden und versuche es erneut.',
		);
	});

	it('falls back to the English entry, wait filled in, on a total miss', () => {
		globalThis.threewsI18n = runtime('de', {});
		const d = describeForgeError({ status: 429, body: { error: 'rate_limited', retry_after: 90 } });
		expect(d.title).toBe('Slow down for a moment');
		expect(d.todo).toBe('Wait about 2 minutes and try again. Your prompt and settings are kept.');
	});

	it('writes the wait count in the reader digits', () => {
		globalThis.threewsI18n = runtime('ar', {});
		const d = describeForgeError({ status: 429, body: { error: 'rate_limited', retry_after: 12 } });
		expect(d.todo).toContain(`about ${new Intl.NumberFormat('ar').format(12)} seconds`);
	});

	it('translates the reference sentence around a verbatim support reference', () => {
		globalThis.threewsI18n = runtime('de', {
			'forge.ui.err_with_reference': '{{what}} {{todo}} Referenz: {{reference}}.',
		});
		const d = describeForgeError({ status: 500, body: { error: 'definitely_new_code', ref: 'abc123' } });
		expect(d.message).toMatch(/ Referenz: abc123\.$/);
	});

	it('shows the short upload toast in the reader language', () => {
		globalThis.threewsI18n = runtime('de', {
			'forge.errors.upload_short.rate_limited': 'Zu viele Uploads. Warte kurz.',
		});
		expect(forgeUploadFailure(429, { error: 'rate_limited' }).message).toBe('Zu viele Uploads. Warte kurz.');
		delete globalThis.threewsI18n;
		expect(forgeUploadFailure(429, { error: 'rate_limited' }).message).toBe('Too many uploads. Wait a moment.');
	});
});

// /forge loads 156 modules from src/ (its <script src="/src/..."> entries and
// everything they import, statically or on demand). Measured on 2026-12-08 with
// the scanner above, 104 of them still write copy around the bridge, 1,429
// strings in all (a few are scanner false positives: a prompt sent to an
// engine, a log line). Each count may only go down: a new bare English string
// in any of them fails here. Wire a module, lower its number, and move it to
// FULLY_BRIDGED once it reaches 0. A string that must stay English carries an
// `i18n-exempt: <reason>` comment.
const BARE_ENGLISH_CEILING = {
	'src/forge-timeline.js': 61,
	'src/forge-openusd.js': 56,
	'src/forge-pay.js': 52,
	'src/forge-prompt-gen.js': 51,
	'src/forge-throttle.js': 44,
	'src/hero-clip-panel.js': 43,
	'src/shared/error-messages.js': 41,
	'src/microsoft-graph/onedrive-core.js': 40,
	'src/forge-gameready.js': 38,
	'src/modly-local.js': 34,
	'src/forge-reel.js': 33,
	'src/forge-onedrive.js': 33,
	'src/forge-minecraft.js': 32,
	'src/slicer-handoff.js': 31,
	'src/mesh-ops/panel.js': 31,
	'src/forge-compare.js': 29,
	'src/forge-optimize.js': 27,
	'src/shared/grok-ask.js': 26,
	'src/craftcloud-print.js': 26,
	'src/shared/iterate-versions.js': 15,
	'src/render/studio-look.js': 1,
	'src/render/context-loss.js': 3,
	'src/forge-modly.js': 21,
	'src/forge-segment.js': 21,
	'src/forge-rig.js': 20,
	'src/three-access.js': 19,
	'src/ar-links.js': 19,
	'src/forge-export.js': 19,
	'src/shared/material-restyle-client.js': 18,
	'src/shared/forge-tips.js': 17,
	'src/forge-stylize.js': 17,
	'src/forge-photo-prep/review.js': 16,
	'src/forge-photo-prep/core.js': 16,
	'src/forge-materials.js': 16,
	'src/forge-enhance.js': 15,
	'src/three-lock.js': 15,
	'src/forge-eta.js': 15,
	'src/forge-line-wait.js': 15,
	'src/shared/forge-image-intake.js': 15,
	'src/forge-conversational-refine.js': 15,
	'src/shared/upload-sign-in.js': 14,
	'src/forge-keep.js': 13,
	'src/shared/forge-variations.js': 13,
	'src/forge-embed-panel.js': 12,
	'src/shared/forge-image-normalize.js': 12,
	'src/shared/forge-dropzone.js': 12,
	'src/forge-more-like-this.js': 12,
	'src/shared/glb-material-restyle.js': 10,
	'src/forge-powerpoint.js': 10,
	'src/shared/share.js': 9,
	'src/forge-export-files.js': 9,
	'src/forge-enhance-request.js': 9,
	'src/wallet.js': 9,
	'src/forge-refine.js': 9,
	'src/forge-ar.js': 8,
	'src/forge-seed-field.js': 8,
	'src/forge-embed-snippets.js': 8,
	'src/forge-rig-status.js': 8,
	'src/shared/restyle-instruction.js': 8,
	'src/shared/stylize-filters.js': 8,
	'src/forge-prompt-studio.js': 7,
	'src/shared/forge-destinations.js': 7,
	'src/forge-photo-prep/client.js': 7,
	'src/shared/risk-ack.js': 7,
	'src/forge-inflight.js': 6,
	'src/token-pay.js': 6,
	'src/shared/mesh-refine-presets.js': 6,
	'src/forge-export-client.js': 6,
	'src/print-regions.js': 6,
	'src/microsoft-graph/onedrive-client.js': 6,
	'src/forge-directed-prompt.js': 5,
	'src/forge-region.js': 5,
	'src/forge-shared-miss.js': 5,
	'src/print-size-field.js': 5,
	'src/shared/iterate-plan.js': 5,
	'src/forge-export-core.js': 5,
	'src/glb-canonicalize.js': 5,
	'src/forge-studio/sketch-guard.js': 4,
	'src/shared/spl-token-program.js': 4,
	'src/forge-rig-check.js': 4,
	'src/readme-3d-copy.js': 4,
	'src/shared/spec-sheet.js': 4,
	'src/shared/model-viewer-loader.js': 3,
	'src/shared/state-kit.js': 3,
	'src/shared/glb-attribution.js': 3,
	'src/forge-entry-handoff.js': 3,
	'src/print-units.js': 3,
	'src/shared/resilient-poll.js': 2,
	'src/forge-tab-title.js': 2,
	'src/shared/byok-key-ui.js': 2,
	'src/forge-control-state.js': 2,
	'src/forge-sign-in-return.js': 2,
	'src/forge-max-mode.js': 2,
	'src/forge-studio/sketch-canvas.js': 2,
	'src/shared/forge-pay-recipients.js': 2,
	'src/forge-hero-clip.js': 2,
	'src/forge-tools-loader.js': 1,
	'src/forge-wallet-lazy.js': 1,
	'src/forge-viewer/framing.js': 1,
	'src/ui-helpers.js': 1,
	'src/shared/coin-format.js': 1,
	'src/shared/model-stage.js': 1,
	'src/mesh-ops/client.js': 1,
	'src/mesh-ops/runner.js': 1,
	'src/mesh-ops/core.js': 1,
	'src/forge-local/client.js': 2,
	'src/forge-local/model.js': 6,
	'src/forge-local/quality.js': 3,
};

// Relative imports: `import x from './a.js'`, `import './a.js'`,
// `import('./a.js')` and `export ... from './a.js'`.
const RELATIVE_IMPORT =
	/(?:\bimport\s*(?:[^'"()]*?\bfrom\s*)?|\bimport\(\s*|\bexport\s*[^'";]*?\bfrom\s*)'(\.{1,2}\/[^']+\.js)'/g;

function modulesForgeLoads() {
	const entries = [...html.matchAll(/<script[^>]*src="\/(src\/[^"]+\.js)"/g)].map((m) => m[1]);
	const seen = new Set();
	const queue = [...entries];
	while (queue.length) {
		const rel = queue.shift();
		if (seen.has(rel)) continue;
		seen.add(rel);
		for (const m of read(rel).matchAll(RELATIVE_IMPORT)) {
			const next = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
			if (next.startsWith('src/') && existsSync(path.join(ROOT, next))) queue.push(next);
		}
	}
	return [...seen];
}

describe('Forge modules write no more bare English than they did', () => {
	it.each(Object.entries(BARE_ENGLISH_CEILING))('%s stays at or under %i', (rel, ceiling) => {
		expect(bareEnglish(read(rel)).length).toBeLessThanOrEqual(ceiling);
	});

	it('covers every module /forge loads that still writes copy', () => {
		const loaded = modulesForgeLoads();
		expect(loaded.length).toBeGreaterThan(100);
		expect(loaded).toEqual(expect.arrayContaining(FULLY_BRIDGED));
		const uncovered = loaded.filter(
			(rel) => !FULLY_BRIDGED.includes(rel) && !(rel in BARE_ENGLISH_CEILING) && bareEnglish(read(rel)).length > 0,
		);
		expect(uncovered).toEqual([]);
	});
});
