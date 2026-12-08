#!/usr/bin/env node
/**
 * Forge's error copy, as catalog keys.
 *
 * src/forge-errors.js holds one entry (title, what, todo) for every error code a
 * Forge endpoint can return, and the page shows each in the reader's language
 * through forge.errors.<code>.<field>. That copy lives in a JS map, not in
 * markup, so the HTML extractor never sees it. This script reads the map and
 * reports (or, with --write, applies) the difference against
 * public/locales/en.json, so a new or reworded entry cannot ship without its
 * English source key, and `npm run i18n:translate` picks it up on its next run.
 *
 *   node scripts/i18n-forge-errors.mjs           # report drift, exit 1 if any
 *   node scripts/i18n-forge-errors.mjs --write   # rewrite forge.errors in en.json
 *
 * Only the forge.errors block is touched. It is written in sorted order and the
 * rest of the catalog keeps its order byte for byte.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, flatten, setDeep } from './lib/i18n-shared.mjs';
import { errorCopyCatalog } from '../src/forge-errors.js';

const CATALOG = resolve(ROOT, 'public/locales/en.json');

function sortDeep(obj) {
	if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return obj;
	const out = {};
	for (const k of Object.keys(obj).sort()) out[k] = sortDeep(obj[k]);
	return out;
}

/** The forge.errors block the map needs, as a nested object. */
export function wantedErrorsBlock() {
	const block = {};
	for (const [key, value] of Object.entries(errorCopyCatalog())) {
		setDeep(block, key.slice('forge.errors.'.length), value);
	}
	return sortDeep(block);
}

/** Keys missing from or different in the catalog, and keys the map no longer has. */
export function errorsDrift(catalog) {
	const want = flatten(wantedErrorsBlock(), 'forge.errors');
	const have = flatten(catalog?.forge?.errors || {}, 'forge.errors');
	const missing = Object.keys(want).filter((k) => have[k] === undefined);
	const changed = Object.keys(want).filter((k) => have[k] !== undefined && have[k] !== want[k]);
	const stale = Object.keys(have).filter((k) => want[k] === undefined);
	return { want, missing, changed, stale };
}

// Put forge.errors where a sorted reader expects it, without reordering forge.
function withErrorsBlock(forge, block) {
	const out = {};
	let placed = false;
	for (const [k, v] of Object.entries(forge)) {
		if (k === 'errors') continue;
		if (!placed && k > 'errors') {
			out.errors = block;
			placed = true;
		}
		out[k] = v;
	}
	if (!placed) out.errors = block;
	return out;
}

function main() {
	const write = process.argv.includes('--write');
	const raw = readFileSync(CATALOG, 'utf8');
	const catalog = JSON.parse(raw);
	const { want, missing, changed, stale } = errorsDrift(catalog);
	const drift = missing.length + changed.length + stale.length;
	if (!drift) {
		console.log(`i18n:forge-errors: ${Object.keys(want).length} keys, en.json is in step.`);
		return 0;
	}
	if (!write) {
		for (const k of missing) console.log(`  missing: ${k} = ${JSON.stringify(want[k])}`);
		for (const k of changed) console.log(`  changed: ${k} = ${JSON.stringify(want[k])}`);
		for (const k of stale) console.log(`  stale:   ${k}`);
		console.error(
			`i18n:forge-errors: ${drift} key(s) out of step. Run \`npm run i18n:forge-errors -- --write\`.`,
		);
		return 1;
	}
	catalog.forge = withErrorsBlock(catalog.forge, wantedErrorsBlock());
	writeFileSync(CATALOG, JSON.stringify(catalog, null, '\t') + '\n');
	console.log(
		`i18n:forge-errors: wrote forge.errors (${missing.length} added, ${changed.length} updated, ${stale.length} removed).`,
	);
	return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	process.exitCode = main();
}
