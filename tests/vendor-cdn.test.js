// The self-hosted third-party scripts (scripts/vendor-cdn.mjs) stay complete.
//
// The CSP no longer allowlists esm.sh, unpkg.com or cdn.jsdelivr.net for
// scripts, so a page that names a CDN script nobody vendored breaks in
// production with nothing but a CSP report. These checks catch that in CI:
// every CDN script URL in browser-served source has a vendored copy, every
// /vendor/cdn/ path the source names exists, and no vendored file was edited
// by hand.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vendorPath } from '../public/load-module.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const lock = JSON.parse(readFileSync(join(ROOT, 'scripts/vendor-cdn.lock.json'), 'utf8')).files;
// Exact-version CDN directories the site-wide CSP allows directly (see the
// catch-all route in vercel.json): a script under one needs no vendored copy.
const PINNED = (() => {
	const routes = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')).routes;
	const csp = routes.find((r) => r.src === '/(.*)').headers['content-security-policy'];
	const script = csp.split(';').map((c) => c.trim().split(/\s+/)).find(([n]) => n === 'script-src') || [];
	return script.slice(1).filter((s) => /^https:\/\/(cdn\.jsdelivr\.net|unpkg\.com|esm\.sh)\/.+\/$/.test(s));
})();

// Browser-served source. public/vendor is the mirror itself; the .global.js
// bundles are third-party builds that run on other sites.
const ROOTS = ['pages', 'public', 'src', 'chat/src', 'chat/public', 'chat/index.html'];
const SKIP = /(node_modules|\/dist\/|\.test\.|public\/vendor\/|\.min\.js$|\.global\.js$)/;
// Files whose CDN URLs are copy-paste snippets for other people's sites, not
// loads on ours, and code that builds a CDN URL for an exported file.
const SNIPPETS = new Set([
	'src/forge-embed-snippets.js',
	'pages/integrations.html',
	'public/tour-builder/builder.js',
	'src/scene-studio/vendor/js/Sidebar.Project.App.js',
]);
// Loaders that keep the CDN URL second, after the vendored copy, for the
// copies of this code that run on other sites (see public/load-module.js).
const FALLBACK_CHAINS = new Set([
	'public/load-module.js',
	'public/artifact.js',
	'src/shared/model-viewer-loader.js',
	'src/shared/mediapipe-assets.js',
	'src/splat-spark-cdn.js',
	'src/viewer/internal.js',
	'src/scene-studio/vendor/js/Loader.js',
	'src/shared/embed-api-origin.js',
	'public/error-reporter.js',
]);
const EXT = /\.(html|js|mjs|ts|jsx|tsx|svelte)$/;
const CDN_URL = /https:\/\/(?:esm\.sh|cdn\.jsdelivr\.net|unpkg\.com)\/[^\s"'`)<>,\\]*/g;

function* walk(p) {
	if (!existsSync(p)) return;
	if (statSync(p).isDirectory()) for (const e of readdirSync(p)) yield* walk(join(p, e));
	else if (EXT.test(p)) yield p;
}

function isScriptUrl(url) {
	const path = url.split(/[?#]/)[0];
	if (path.includes('${') || path.endsWith('/')) return false;
	if (/\.(css|wasm|json|glb|gltf|png|jpe?g|webp|svg|hdr|ktx2|bin|onnx|task|woff2?|ttf|mp3|wav)$/i.test(path)) return false;
	if (/\/glTF-Sample|\/KhronosGroup\/|\/twemoji@/.test(url)) return false;
	if (url.startsWith('https://esm.sh/')) return !/[?&]css\b/.test(url);
	return /\.(m?js|cjs)$|\/\+esm$|[?&]module\b/.test(url);
}

function sourceFiles() {
	const out = [];
	for (const root of ROOTS) for (const file of walk(join(ROOT, root))) {
		const rel = relative(ROOT, file);
		if (!SKIP.test(rel)) out.push(rel);
	}
	return out;
}

describe('vendored CDN scripts', () => {
	it('every locked file is present and byte-identical to what was vendored', () => {
		const bad = [];
		for (const [url, rec] of Object.entries(lock)) {
			const file = join(ROOT, 'public', rec.path);
			if (!existsSync(file)) bad.push(`missing ${rec.path} (${url})`);
			else if (createHash('sha256').update(readFileSync(file)).digest('hex') !== rec.sha256) bad.push(`modified ${rec.path}`);
		}
		expect(bad).toEqual([]);
	});

	it('every CDN script URL in browser-served source has a vendored copy', () => {
		const missing = [];
		for (const rel of sourceFiles()) {
			if (SNIPPETS.has(rel) || FALLBACK_CHAINS.has(rel)) continue;
			const lines = readFileSync(join(ROOT, rel), 'utf8').split('\n');
			lines.forEach((line, i) => {
				if (/^\s*(\/\/|\*|<!--)/.test(line)) return;
				for (const [url] of line.matchAll(CDN_URL)) {
					if (isScriptUrl(url) && !lock[url] && !PINNED.some((p) => url.startsWith(p))) missing.push(`${rel}:${i + 1} ${url}`);
				}
			});
		}
		expect(missing, 'add each to scripts/vendor-cdn.entries.json and run node scripts/vendor-cdn.mjs').toEqual([]);
	});

	it('every /vendor/cdn/ path the source names exists', () => {
		const missing = [];
		const REF = /\/vendor\/cdn\/[A-Za-z0-9._@/=+-]+\.m?js/g;
		for (const rel of sourceFiles()) {
			for (const line of readFileSync(join(ROOT, rel), 'utf8').split('\n')) {
				if (/^\s*(\/\/|\*|<!--)/.test(line)) continue; // doc examples
				for (const [ref] of line.matchAll(REF)) {
					if (!existsSync(join(ROOT, 'public', ref))) missing.push(`${rel}: ${ref}`);
				}
			}
		}
		expect(missing).toEqual([]);
	});

	it('maps each lock entry to the path vendorPath() gives its URL', () => {
		const wrong = Object.entries(lock).filter(([url, rec]) => vendorPath(url) !== rec.path);
		expect(wrong).toEqual([]);
	});
});
