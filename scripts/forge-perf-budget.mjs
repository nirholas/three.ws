#!/usr/bin/env node
// The Forge page's first-load script budget.
//
// /forge's landing state is a prompt box, an engine picker and a feed. On
// 2026-12-07 production loaded 599 KB of gzipped JavaScript before the prompt
// was wired, most of it code the landing state never runs: three.js (182 KB, for
// Refine), the Solana SDK (100 KB, for the wallet button) and twelve model tools
// that have nothing to show until a model exists. Those now load on demand
// (src/forge-tools-loader.js, src/forge-wallet-lazy.js,
// src/shared/refine-engine.js). This check keeps them out.
//
// What it counts: every same-origin script the built page loads before any
// dynamic import runs, meaning its <script src> tags, its modulepreload links and
// the static imports of those modules, followed transitively
// (firstPaintScripts in scripts/lib/lens-surfaces.mjs, shared with the lens page
// budget). Sizes are gzip level 9. Production serves brotli, which is smaller
// still, but gzip is fast to compute and moves with it, which is all a budget
// needs.
//
// The budget is the size measured after the 2026-12-07 work plus a margin for
// ordinary growth. A change that pushes the page past it has put something heavy
// back on the first load: make it a dynamic import, or, if the weight is truly
// needed before the first prompt, raise FORGE_FIRST_LOAD_BUDGET_GZ in the same
// commit and say why.
//
// Usage:
//   node scripts/forge-perf-budget.mjs                 check dist/ (after npm run build)
//   node scripts/forge-perf-budget.mjs --dist <dir>    check another build output
//   node scripts/forge-perf-budget.mjs --url https://three.ws
//                                                      measure a live deployment
//   add --json for machine-readable output
//
// Exits 1 when the first load is over budget, when the page is missing, or when
// the page loads a script the build does not contain. npm run check:dist runs
// the --dist check as part of every production build (scripts/check-dist.mjs).

import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { firstPaintScripts } from './lib/lens-surfaces.mjs';

// Gzipped bytes of JavaScript /forge may load before first paint. The full
// production build measured 213.2 KB across 48 scripts on 2026-12-07 after the
// deferrals above (597.9 KB before); 240 KB leaves about 12% for ordinary growth.
export const FORGE_FIRST_LOAD_BUDGET_GZ = 240 * 1024;

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

export function gzipSize(text) {
	return gzipSync(text, { level: 9 }).length;
}

/**
 * Size the first load of a built page. `read(urlPath)` returns a script's text
 * or null when it is not there.
 */
export function measureFirstLoad(html, read) {
	const files = firstPaintScripts(html, read).map((url) => {
		const code = read(url);
		if (code == null) return { url, missing: true, raw: 0, gz: 0 };
		return { url, missing: false, raw: Buffer.byteLength(code), gz: gzipSize(code) };
	});
	const sum = (k) => files.reduce((n, f) => n + f[k], 0);
	return { files, count: files.length, raw: sum('raw'), gz: sum('gz') };
}

/** The built Forge page in a dist directory: dist/forge.html, or pages/forge.html in a single-page build. */
export function forgePageIn(distDir) {
	for (const rel of ['forge.html', 'pages/forge.html']) {
		const p = resolve(distDir, rel);
		if (existsSync(p)) return p;
	}
	return null;
}

export function distReader(distDir) {
	const root = resolve(distDir);
	return (url) => {
		const abs = resolve(root, url.replace(/^\//, ''));
		return abs.startsWith(root + sep) && existsSync(abs) ? readFileSync(abs, 'utf8') : null;
	};
}

/** Fetch a live /forge and every script on its first load, then size them. */
export async function measureUrl(origin, { fetchImpl = fetch } = {}) {
	const base = origin.replace(/\/+$/, '');
	const get = async (path) => {
		const res = await fetchImpl(base + path, { headers: { 'accept-encoding': 'identity' } });
		if (!res.ok) throw new Error(`GET ${path} answered ${res.status}`);
		return res.text();
	};
	const html = await get('/forge');
	const cache = new Map();
	// firstPaintScripts reads synchronously, so fetch whatever it asks for and
	// walk again until a pass discovers nothing new.
	for (;;) {
		const wanted = firstPaintScripts(html, (url) => (cache.has(url) ? cache.get(url) : null)).filter((u) => !cache.has(u));
		if (!wanted.length) break;
		await Promise.all(
			wanted.map(async (u) => {
				cache.set(u, await get(u).catch(() => null));
			}),
		);
	}
	return measureFirstLoad(html, (url) => (cache.has(url) ? cache.get(url) : null));
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

function report(result, where, { json }) {
	const over = result.gz > FORGE_FIRST_LOAD_BUDGET_GZ;
	const missing = result.files.filter((f) => f.missing);
	if (json) {
		console.log(JSON.stringify({ where, budgetGz: FORGE_FIRST_LOAD_BUDGET_GZ, over, ...result }, null, 2));
	} else {
		const line = `[forge-perf-budget] ${where}: ${kb(result.gz)} gzipped (${kb(result.raw)} raw) across ${result.count} script(s), budget ${kb(FORGE_FIRST_LOAD_BUDGET_GZ)} gzipped`;
		(over ? console.error : console.log)(line);
		if (over) {
			console.error('[forge-perf-budget] over budget. Largest first-load scripts:');
			for (const f of [...result.files].sort((a, b) => b.gz - a.gz).slice(0, 12)) {
				console.error(`[forge-perf-budget]   ${kb(f.gz).padStart(9)}  ${f.url}`);
			}
		}
		for (const f of missing) console.error(`[forge-perf-budget] the page loads ${f.url}, which is missing`);
	}
	return !over && missing.length === 0;
}

async function main(argv) {
	const json = argv.includes('--json');
	const urlAt = argv.indexOf('--url');
	if (urlAt !== -1) {
		const origin = argv[urlAt + 1];
		if (!origin) throw new Error('--url needs an origin, e.g. --url https://three.ws');
		return report(await measureUrl(origin), `${origin}/forge`, { json });
	}
	const distAt = argv.indexOf('--dist');
	const distDir = resolve(ROOT, distAt === -1 ? 'dist' : argv[distAt + 1] || 'dist');
	const page = forgePageIn(distDir);
	if (!page) {
		console.error(`[forge-perf-budget] no forge.html in ${distDir}. Run npm run build first.`);
		return false;
	}
	return report(measureFirstLoad(readFileSync(page, 'utf8'), distReader(distDir)), page, { json });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main(process.argv.slice(2)).then(
		(ok) => process.exit(ok ? 0 : 1),
		(err) => {
			console.error(`[forge-perf-budget] ${err.message}`);
			process.exit(1);
		},
	);
}
