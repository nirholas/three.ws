#!/usr/bin/env node
/**
 * Keep retired provider branding out of the homepage and landing-page metadata.
 *
 * Through December 2026 the homepage <meta name="description">, og:description and
 * twitter:description still said agents had "an IBM watsonx.ai (Granite) brain
 * built in", long after that stopped being the product's description. X link cards
 * and search snippets showed the stale sentence for weeks because nothing failed.
 * This check fails the release gate if `watsonx` or `Granite` comes back into the
 * head metadata of any landing page listed below.
 *
 * What counts as head metadata:
 *   - <title>, and every <meta> tag's content (description, og:*, twitter:*),
 *   - the en.json value and every locale's value of any catalog key those tags
 *     name through data-i18n / data-i18n-attr, because the runtime swaps the
 *     catalog value in after load and a stale translation would put the old
 *     sentence straight back for that language.
 *
 * It does not touch the real, optional IBM integrations (the Galaxy and
 * Constellation pages, packages/ibm-*, /api/ibm/*, docs, the changelog). Those name
 * IBM because they use IBM. "Granite" is matched case-sensitively as the model
 * name, so granite the stone in a material prompt never trips it; `watsonx` is
 * matched in any case.
 *
 *   node scripts/check-landing-meta.mjs     exit 1 and name each hit, or exit 0
 *
 * Offline, no dependencies, run by scripts/test-gate.mjs before the build.
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Route → the page file that serves it (vercel.json routes, vite.config.js inputs).
export const LANDING_PAGES = {
	'/': 'pages/home.html',
	'/forge': 'pages/forge.html',
	'/create': 'pages/create.html',
	'/anatomy': 'pages/anatomy.html',
	'/grok': 'pages/grok.html',
};

export const BANNED = [
	{ label: 'watsonx', re: /watsonx/i },
	{ label: 'Granite', re: /\bGranite\b/ },
];

const LOCALES_DIR = 'public/locales';

function decodeEntities(s) {
	return s
		.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
		.replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&');
}

function attr(tag, name) {
	const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
	return m ? decodeEntities(m[2] ?? m[3] ?? '') : null;
}

/** Catalog keys a tag names: data-i18n="k" and data-i18n-attr="content:k;title:k2". */
function i18nKeys(tag) {
	const keys = [];
	const direct = attr(tag, 'data-i18n');
	if (direct) keys.push(direct.trim());
	const mapped = attr(tag, 'data-i18n-attr');
	if (mapped) {
		for (const pair of mapped.split(/[;,]/)) {
			const key = pair.split(':').slice(1).join(':').trim();
			if (key) keys.push(key);
		}
	}
	return keys;
}

/**
 * Every metadata string in a page's <head>, with where it came from, plus the
 * catalog keys those tags point at.
 */
export function headMetadata(html) {
	const head = (html.match(/<head[\s>][\s\S]*?<\/head>/i) || [html])[0];
	const strings = [];
	const keys = new Set();
	const title = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
	if (title) {
		strings.push({ where: '<title>', text: decodeEntities(title[1].trim()) });
		for (const k of i18nKeys(title[0])) keys.add(k);
	}
	for (const tag of head.match(/<meta\b[^>]*>/gi) || []) {
		const content = attr(tag, 'content');
		if (content == null) continue;
		const name = attr(tag, 'name') || attr(tag, 'property') || attr(tag, 'itemprop') || 'meta';
		strings.push({ where: `<meta ${name}>`, text: content });
		for (const k of i18nKeys(tag)) keys.add(k);
	}
	return { strings, keys: [...keys] };
}

function getDeep(obj, dotted) {
	return dotted.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
}

export function findBanned(text) {
	return BANNED.filter((b) => b.re.test(text)).map((b) => b.label);
}

/** All hits across the landing pages and their catalog values. */
export function checkLandingMeta(root = ROOT) {
	const problems = [];
	const catalogs = [];
	const localesDir = join(root, LOCALES_DIR);
	if (existsSync(localesDir)) {
		for (const f of readdirSync(localesDir).sort()) {
			if (!f.endsWith('.json') || f === 'localized-pages.json') continue;
			try {
				catalogs.push({ file: `${LOCALES_DIR}/${f}`, data: JSON.parse(readFileSync(join(localesDir, f), 'utf8')) });
			} catch (err) {
				problems.push(`${LOCALES_DIR}/${f}: not valid JSON (${err.message})`);
			}
		}
	}
	for (const [route, file] of Object.entries(LANDING_PAGES)) {
		const path = join(root, file);
		if (!existsSync(path)) {
			problems.push(`${route}: ${file} is missing, so its metadata cannot be checked`);
			continue;
		}
		const { strings, keys } = headMetadata(readFileSync(path, 'utf8'));
		for (const { where, text } of strings) {
			for (const label of findBanned(text)) problems.push(`${route} (${file}) ${where} contains "${label}": ${text}`);
		}
		for (const key of keys) {
			for (const { file: cat, data } of catalogs) {
				const value = getDeep(data, key);
				if (typeof value !== 'string') continue;
				for (const label of findBanned(value)) problems.push(`${route} ${cat} ${key} contains "${label}": ${value}`);
			}
		}
	}
	return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
	const problems = checkLandingMeta();
	if (problems.length) {
		console.error(`check-landing-meta: ${problems.length} stale provider string(s) in landing-page metadata:`);
		for (const p of problems) console.error(`  ${p}`);
		console.error('Fix: rewrite the tag in the page, then run `npm run i18n:extract` so en.json and the locales follow.');
		process.exit(1);
	}
	console.log(`check-landing-meta: ${Object.keys(LANDING_PAGES).length} landing pages clean (no ${BANNED.map((b) => b.label).join(' / ')} in head metadata)`);
}
