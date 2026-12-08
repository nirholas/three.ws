// Shared helpers for the three.ws i18n pipeline (extract + translate + lint).
//
// The pipeline mirrors LobeHub's lobe-i18n: a single source-of-truth catalog
// (the entryLocale) is translated incrementally into target locales by an LLM,
// with brand/protocol terms masked so they can never be altered, and the output
// committed as static JSON. This module holds the pure, testable plumbing both
// CLIs depend on.

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function loadConfig() {
	const path = resolve(ROOT, '.i18nrc.json');
	if (!existsSync(path)) throw new Error('.i18nrc.json not found at repo root');
	const cfg = JSON.parse(readFileSync(path, 'utf8'));
	cfg.localeNames ||= {};
	cfg.rtlLocales ||= [];
	cfg.doNotTranslate ||= [];
	return cfg;
}

export function readJSON(path, fallback = undefined) {
	if (!existsSync(path)) return fallback;
	return JSON.parse(readFileSync(path, 'utf8'));
}

// --- nested-object key utilities (keyStyle: nested) -----------------------

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Flatten { a: { b: "x" } } → { "a.b": "x" } for diffing and validation.
export function flatten(obj, prefix = '', out = {}) {
	for (const [k, v] of Object.entries(obj || {})) {
		const key = prefix ? `${prefix}.${k}` : k;
		if (isPlainObject(v)) flatten(v, key, out);
		else out[key] = v;
	}
	return out;
}

export function setDeep(obj, dottedKey, value) {
	const parts = dottedKey.split('.');
	let node = obj;
	for (let i = 0; i < parts.length - 1; i++) {
		if (!isPlainObject(node[parts[i]])) node[parts[i]] = {};
		node = node[parts[i]];
	}
	node[parts[parts.length - 1]] = value;
	return obj;
}

export function getDeep(obj, dottedKey) {
	return dottedKey
		.split('.')
		.reduce((n, p) => (isPlainObject(n) || Array.isArray(n) ? n[p] : undefined), obj);
}

// A forward arrow in English points the way the reader is going; on a
// right-to-left page that is leftward, and models keep the English glyph. Flip
// every → to ← except one between two Latin words ("flux → TRELLIS"), which
// reads left to right even inside RTL text. A key name (<kbd>→</kbd> is the
// right-arrow key) and code (<code>, <pre>, <samp>, or a whole sample carrying
// the site's syntax-highlight spans) keep their glyph. Idempotent.
const ARROW_KEEP_ELEMENTS = /<(kbd|code|pre|samp)\b[^>]*>[\s\S]*?<\/\1>/gi;
const CODE_SAMPLE = /<span class="k">/;

export function mirrorForwardArrows(text) {
	if (typeof text !== 'string' || !text.includes('→') || CODE_SAMPLE.test(text)) return text;
	const kept = [];
	for (const m of text.matchAll(ARROW_KEEP_ELEMENTS)) kept.push([m.index, m.index + m[0].length]);
	return text.replace(/→/g, (arrow, i, s) => {
		if (kept.some(([a, b]) => i >= a && i < b)) return arrow;
		const latinBefore = /[A-Za-z]\s*$/.test(s.slice(0, i));
		const latinAfter = /^\s*[A-Za-z]/.test(s.slice(i + 1));
		return latinBefore && latinAfter ? arrow : '←';
	});
}

// Keys present (and non-empty) in `source` but missing/empty in `target`.
export function missingKeys(source, target) {
	const src = flatten(source);
	const tgt = flatten(target || {});
	return Object.keys(src).filter((k) => {
		const v = tgt[k];
		return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
	});
}

// Keys whose correct value is the English source in every language: product,
// vendor and model names, a citation's original title, a code sample. The
// translate gate rejects a value returned unchanged, so a model can never get
// one of these through; translate copies them from English instead. The list
// lives in data/i18n-verbatim-keys.json with a reason per key, so adding one is
// a reviewed decision and a key that leaves en.json fails its test.
export const VERBATIM_KEYS_PATH = resolve(ROOT, 'data', 'i18n-verbatim-keys.json');

export function loadVerbatimKeys(path = VERBATIM_KEYS_PATH) {
	return readJSON(path, {})?.keys || {};
}

// Split a translate to-do list into the verbatim keys (copied from the flat
// English source) and the rest (sent to a model).
export function splitVerbatim(todo, flatSource, verbatim) {
	const copied = {};
	const rest = [];
	for (const k of todo) {
		if (Object.hasOwn(verbatim, k) && typeof flatSource[k] === 'string') copied[k] = flatSource[k];
		else rest.push(k);
	}
	return { copied, rest };
}

// How many keys in a catalog are present but not actually translated.
//
// A translate run that dies partway (expired credentials, an exhausted provider)
// still writes the full key skeleton with empty-string values for everything it
// never reached, so the catalog looks finished by key count while rendering as a
// half-translated page. Callers use this to tell "complete" from "merely present"
// before shipping a locale. Same empty-string rule as missingKeys, so a catalog
// with count 0 is exactly one that a resumed run would find nothing to do for.
export function untranslatedCount(catalog) {
	let n = 0;
	for (const value of Object.values(flatten(catalog || {}))) {
		if (typeof value !== 'string' || value.trim() === '') n++;
	}
	return n;
}

// Decide which locales the language switcher may offer.
//
// Pure so it can be tested without touching disk: `readCatalog(code)` returns the
// parsed catalog, null when the locale has no file, and may throw when the file is
// unreadable. A locale is listed when its share of translated keys is at or above
// `threshold` (default 1, meaning fully complete, the same rule lint applies). The
// entry locale is always listed.
export function buildManifest({ cfg, source, readCatalog, threshold = 1 }) {
	const total = Object.keys(flatten(source)).length;
	const skipped = [];
	const ready = (code) => {
		if (code === cfg.entryLocale) return true;
		let catalog;
		try {
			catalog = readCatalog(code);
		} catch {
			skipped.push(`${code} (unreadable)`);
			return false;
		}
		if (catalog == null) return false;
		const gaps = missingKeys(source, catalog).length;
		const done = total === 0 ? 1 : (total - gaps) / total;
		if (gaps && done < threshold) {
			skipped.push(`${code} (${gaps} untranslated key${gaps === 1 ? '' : 's'})`);
			return false;
		}
		return true;
	};
	const locales = [cfg.entryLocale, ...cfg.outputLocales].filter(ready).map((code) => ({
		code,
		name: cfg.localeNames?.[code] || code,
		dir: (cfg.rtlLocales || []).includes(code) ? 'rtl' : 'ltr',
	}));
	return { manifest: { default: cfg.entryLocale, locales }, skipped };
}

// Locale parity against the source catalog, for `npm run check:i18n`.
//
// The language picker went dark for a month (2026-10-12 onward) because new
// pages kept adding English keys and nothing noticed the 84 catalogs falling
// behind until the manifest had held every one of them back. This is the check
// that notices: it fails when any configured locale has fallen far enough
// behind that the manifest would drop it (below `threshold`, the same number
// writeManifest uses), when a configured catalog is missing or unreadable, and
// when the committed manifest no longer matches what the catalogs justify (the
// translations landed but nobody regenerated the manifest, or vice versa).
// Pure: `readCatalog(code)` returns the parsed catalog, null when absent, and
// may throw when unreadable; `committedManifest` is the parsed manifest.json.
export function parityReport({ cfg, source, readCatalog, threshold = 1, committedManifest }) {
	const total = Object.keys(flatten(source)).length;
	const rows = [];
	const failures = [];
	const catalogs = new Map();
	for (const code of cfg.outputLocales) {
		let catalog;
		try {
			catalog = readCatalog(code);
		} catch {
			failures.push(`${code}: catalog is unreadable`);
			continue;
		}
		if (catalog == null) {
			failures.push(`${code}: no catalog at all (configured in .i18nrc.json outputLocales)`);
			continue;
		}
		catalogs.set(code, catalog);
		const behind = missingKeys(source, catalog).length;
		const done = total === 0 ? 1 : (total - behind) / total;
		rows.push({ code, behind, done });
		if (behind && done < threshold) {
			failures.push(
				`${code}: ${behind} keys behind (${(done * 100).toFixed(2)}% translated, picker needs ${(threshold * 100).toFixed(2)}%)`,
			);
		}
	}
	const { manifest } = buildManifest({
		cfg,
		source,
		readCatalog: (code) => catalogs.get(code) ?? null,
		threshold,
	});
	if (!committedManifest || !Array.isArray(committedManifest.locales)) {
		failures.push('manifest.json is missing or has no locales array');
	} else {
		const want = manifest.locales.map((l) => l.code);
		const have = new Set(committedManifest.locales.map((l) => l.code));
		const missing = want.filter((c) => !have.has(c));
		const extra = [...have].filter((c) => !want.includes(c));
		if (missing.length || extra.length) {
			const parts = [];
			if (missing.length) parts.push(`missing ${missing.join(', ')}`);
			if (extra.length) parts.push(`lists incomplete ${extra.join(', ')}`);
			failures.push(`manifest.json is stale: ${parts.join('; ')}`);
		}
	}
	return { total, rows, failures, manifest };
}

// Keys present in target but no longer in source — stale translations to prune.
export function staleKeys(source, target) {
	const src = flatten(source);
	const tgt = flatten(target || {});
	return Object.keys(tgt).filter((k) => !(k in src));
}

// Drop every key the source no longer defines, leaving everything else byte-identical.
//
// This is the subtractive half of what `persist()` does, split out because the
// two halves have very different requirements. `mergeOrdered` rebuilds the whole
// catalog from the source, so it materializes an EMPTY STRING for every key the
// locale has not been translated for yet, which turns a "missing key" into an
// "empty value", inflates the file, and (because writeManifest counts empty
// values) silently drops the language out of the picker. Pruning must never do
// any of that, so it only deletes: a key absent from the source goes, and a
// namespace left with no keys goes with it. Returns the pruned copy plus the
// dotted keys removed, so a caller can report exactly what it dropped.
export function pruneStale(source, target) {
	const removed = [];
	const walk = (src, tgt, prefix) => {
		const out = {};
		for (const [k, v] of Object.entries(tgt || {})) {
			const key = prefix ? `${prefix}.${k}` : k;
			const sv = isPlainObject(src) ? src[k] : undefined;
			if (isPlainObject(v)) {
				// A namespace survives only while it still holds a key. Recursing
				// with `sv` undefined removes the whole subtree and records every
				// leaf under it, so the report names real keys, not namespaces.
				const child = walk(isPlainObject(sv) ? sv : undefined, v, key);
				if (Object.keys(child).length) out[k] = child;
				continue;
			}
			if (sv === undefined || isPlainObject(sv)) {
				removed.push(key);
				continue;
			}
			out[k] = v;
		}
		return out;
	};
	return { pruned: walk(source, target, ''), removed };
}

// Deep-merge translated values into an existing target, preserving key order of
// the source so committed diffs stay readable.
export function mergeOrdered(source, existing = {}, translated = {}) {
	const out = Array.isArray(source) ? [] : {};
	for (const [k, v] of Object.entries(source)) {
		if (isPlainObject(v)) {
			out[k] = mergeOrdered(v, existing?.[k] || {}, translated?.[k] || {});
		} else {
			// Prefer a freshly translated value, then a prior translation, else blank.
			out[k] = translated?.[k] ?? existing?.[k] ?? '';
		}
	}
	return out;
}

// --- glossary masking -----------------------------------------------------
//
// Brand/protocol terms (and {{interpolation}} placeholders and HTML tags) are
// swapped for opaque sentinels BEFORE the text reaches the model and restored
// AFTER. This guarantees `$THREE`, the contract address, etc. are returned
// byte-for-byte — the model literally never sees them, so it can't translate,
// localize, or hallucinate around them.

const PLACEHOLDER_RE = /\{\{[^}]+\}\}/g; // {{count}}
const TAG_RE = /<\/?[a-zA-Z][^>]*>/g; // <br/>, <strong>, </strong>
// HTML entities: named (&lt; &amp; &nbsp;) and numeric (&#39; &#x27;). Values
// extracted from `data-i18n-html` elements carry raw markup, so an entity is
// load-bearing source syntax, not decoration: a model that "helpfully" decodes
// `&lt;50` to `<50` turns the string into a broken tag the moment the runtime
// assigns it to innerHTML. Masked like a tag so the model never sees one.
export const ENTITY_RE = /&(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});/g;

function escapeRe(s) {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Every HTML tag in a string, in a stable order, for comparing two renderings. */
export function tagSignature(text) {
	return (String(text ?? '').match(TAG_RE) || []).sort().join('');
}

/**
 * True when a translation would render different MARKUP than its source.
 *
 * This is the check that matters, and it is stricter than counting entities.
 * Values pulled from `data-i18n-html` elements go back out through innerHTML,
 * so a model that decodes `<code>&lt;agent-3d&gt;</code>` into
 * `<code><agent-3d></code>` has not made a typographic choice: it has turned a
 * printed code sample into a live custom element that instantiates a 3D avatar
 * inside the docs. Cosmetic entities (`&amp;`, `&mdash;`, `&#39;`) decode to
 * the same glyph the reader sees either way and are deliberately NOT flagged,
 * so the build gate only fires on drift that actually breaks a page.
 */
export function markupDrift(source, target) {
	return tagSignature(source) !== tagSignature(target);
}

export function buildMasker(doNotTranslate = []) {
	// Longer terms first so "IBM watsonx.ai" masks before "watsonx.ai".
	const terms = [...doNotTranslate].sort((a, b) => b.length - a.length);
	// An ASCII token ([[T0]], [[T1]], …): vanishingly rare in real copy and
	// reproduced reliably even by small/free models, which tend to normalize
	// exotic Unicode sentinels away.
	const sentinel = (i) => `[[T${i}]]`;

	function mask(text) {
		if (typeof text !== 'string') return { masked: text, tokens: [] };
		const tokens = [];
		let masked = text;
		const stash = (re) => {
			masked = masked.replace(re, (m) => {
				const id = tokens.length;
				tokens.push(m);
				return sentinel(id);
			});
		};
		// Order matters: placeholders and tags first, then entities, then literal
		// glossary terms. Tags outrank entities so `<a href="?a=1&amp;b=2">` is
		// stashed whole instead of being split around a nested sentinel.
		stash(PLACEHOLDER_RE);
		stash(TAG_RE);
		stash(ENTITY_RE);
		for (const term of terms) {
			if (!term) continue;
			// An identifier (a domain, handle, or code like ERC-8004) is the same
			// name in any case, and a title capitalizes it ("Three.ws Docs"),
			// so it matches case-insensitively; the sentinel restores the casing
			// the source used. A plain word stays exact: "Forge" is the product,
			// "forge" is a verb the copy needs translated.
			stash(new RegExp(escapeRe(term), /[^A-Za-z\s]/.test(term) ? 'gi' : 'g'));
		}
		return { masked, tokens };
	}

	function unmask(text, tokens) {
		if (typeof text !== 'string') return text;
		// One stashed run can contain another (a tag whose href holds a
		// {{placeholder}}), and String.replace never rescans what it just
		// inserted, so restore repeatedly until the text stops changing. Bounded:
		// every pass either resolves a sentinel or the loop is already done.
		let out = text;
		for (let pass = 0; pass < 5; pass++) {
			const next = out.replace(/\[\[T(\d+)\]\]/g, (_, i) => tokens[Number(i)] ?? '');
			if (next === out) break;
			out = next;
		}
		return out;
	}

	return { mask, unmask };
}

// --- validation (lint) ----------------------------------------------------

// Returns an array of human-readable problems; empty array means the locale is
// structurally sound against the source.
export function lintLocale(source, target, { code, doNotTranslate = [] } = {}) {
	const problems = [];
	const src = flatten(source);
	const tgt = flatten(target || {});

	for (const k of Object.keys(src)) {
		const sv = src[k];
		const tv = tgt[k];
		if (tv === undefined) {
			problems.push(`[${code}] missing key: ${k}`);
			continue;
		}
		if (typeof tv === 'string' && tv.trim() === '') {
			problems.push(`[${code}] empty value: ${k}`);
			continue;
		}
		if (typeof sv !== 'string' || typeof tv !== 'string') continue;

		// Every {{placeholder}} in the source must survive in the translation.
		const srcVars = (sv.match(PLACEHOLDER_RE) || []).sort();
		const tgtVars = (tv.match(PLACEHOLDER_RE) || []).sort();
		if (srcVars.join('|') !== tgtVars.join('|')) {
			problems.push(
				`[${code}] placeholder drift in ${k}: ${srcVars.join(',') || '∅'} → ${tgtVars.join(',') || '∅'}`,
			);
		}

		// Any do-not-translate term in the source must appear verbatim.
		for (const term of doNotTranslate) {
			if (sv.includes(term) && !tv.includes(term)) {
				problems.push(`[${code}] glossary term dropped in ${k}: "${term}"`);
			}
		}

		// The translation must render the same markup as the source. The `key:`
		// shape matters beyond readability - `--repair` parses these lines to
		// decide which keys to re-translate.
		if (markupDrift(sv, tv)) {
			const show = (s) => (s.match(TAG_RE) || []).join(' ').slice(0, 120) || '∅';
			problems.push(`[${code}] markup drift in ${k}: ${show(sv)} → ${show(tv)}`);
		}
	}

	for (const k of Object.keys(tgt)) {
		if (!(k in src)) problems.push(`[${code}] stale key (not in source): ${k}`);
	}
	return problems;
}
