#!/usr/bin/env node
// Self-hosted copies of every third-party browser script the site runs.
//
// Why: the CSP used to allowlist cdn.jsdelivr.net, unpkg.com and esm.sh by
// host. Each of those serves any package anyone publishes to npm (jsDelivr
// also serves any GitHub repo), so an HTML injection anywhere on three.ws
// could load attacker code with `<script src="https://esm.sh/evil-pkg">` and
// the policy would allow it. Hashing inline scripts closed one door and left
// that one open. Serving the exact files we use from our own origin, and
// dropping those hosts from script-src, closes it.
//
// How: scripts/vendor-cdn.entries.json lists every CDN URL the site loads as
// script. This walks each one's module graph (static imports, re-exports and
// literal dynamic imports), downloads every file once, rewrites each import
// specifier to the vendored path, and writes the result under
// public/vendor/cdn/<host>/... The mapping from a CDN URL to its vendored path
// is `vendorPath()` in public/load-module.js, shared with the browser loader
// so a page and this script can never disagree on where a file lives.
//
// scripts/vendor-cdn.lock.json records, per file, the URL it came from, where
// a redirect sent us (floating versions like `viem@2` resolve to one exact
// release at vendor time) and the sha256 of the bytes on disk.
//
//   node scripts/vendor-cdn.mjs            # fetch anything missing, rewrite the lock
//   node scripts/vendor-cdn.mjs --refresh  # refetch everything
//   node scripts/vendor-cdn.mjs --check    # offline: every locked file present and unmodified
//
// Only executable JavaScript lives here. Wasm, CSS, fonts, models and other
// data a library fetches at runtime are governed by connect-src / style-src /
// font-src and may stay on the CDN.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vendorPath } from '../public/load-module.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const ENTRIES = join(ROOT, 'scripts/vendor-cdn.entries.json');
const LOCK = join(ROOT, 'scripts/vendor-cdn.lock.json');
// esm.sh picks its build target from the User-Agent. Pin a current Chrome so
// every refresh produces the same es2022 output.
const UA =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const CONCURRENCY = 8;

const args = new Set(process.argv.slice(2));
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const readJson = (p, fallback) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : fallback);

function check() {
	const lock = readJson(LOCK, { files: {} });
	const problems = [];
	for (const [url, rec] of Object.entries(lock.files)) {
		const file = join(PUBLIC, rec.path);
		if (!existsSync(file)) problems.push(`missing ${rec.path} (${url})`);
		else if (sha256(readFileSync(file)) !== rec.sha256) problems.push(`modified ${rec.path} (${url})`);
	}
	const entries = readJson(ENTRIES, { scripts: [] }).scripts.map((e) => e.url);
	for (const url of entries) if (!lock.files[url]) problems.push(`entry not vendored: ${url}`);
	if (problems.length) {
		console.error(`vendor-cdn: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`);
		console.error('Run `node scripts/vendor-cdn.mjs` to fetch what is missing.');
		process.exit(1);
	}
	console.log(`vendor-cdn: ${Object.keys(lock.files).length} vendored file(s) present and unmodified`);
}

async function fetchFile(url) {
	for (let attempt = 1; ; attempt++) {
		try {
			const res = await fetch(url, { headers: { 'user-agent': UA }, redirect: 'follow' });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			return { body: Buffer.from(await res.arrayBuffer()), finalUrl: res.url, type: res.headers.get('content-type') || '' };
		} catch (err) {
			if (attempt >= 4) throw new Error(`${url}: ${err.message}`);
			await new Promise((r) => setTimeout(r, 750 * attempt));
		}
	}
}

/** Resolve an import specifier found in `fromUrl`; null for bare specifiers. */
function resolveSpecifier(spec, fromUrl) {
	if (/^https?:\/\//.test(spec)) return spec;
	if (spec.startsWith('/') || spec.startsWith('./') || spec.startsWith('../')) return new URL(spec, fromUrl).href;
	return null;
}

/**
 * Rewrite every literal import specifier in `code` to its vendored path and
 * return [newCode, urlsToFetch]. Specifiers on hosts we do not vendor are a
 * hard error: a vendored file that still reaches out to a CDN would be blocked
 * by the CSP at runtime, so it must fail here instead.
 */
function rewriteImports(code, finalUrl, sourceUrl) {
	let imports;
	try {
		[imports] = lexer.parse(code);
	} catch {
		return [code, [], false]; // classic script (UMD/IIFE): nothing to follow
	}
	const deps = [];
	let out = '';
	let last = 0;
	// es-module-lexer 1.x names fields n/s/e/d; 3.x names them specifier/start/end/type.
	const sorted = imports
		.map((imp) => ({
			spec: imp.n ?? imp.specifier ?? null,
			s: imp.s ?? imp.start,
			e: imp.e ?? imp.end,
			dynamic: imp.d !== undefined ? imp.d > -1 : imp.type === 'dynamic',
			meta: imp.d === -2 || imp.type === 'import-meta',
		}))
		.sort((a, b) => a.s - b.s);
	for (const imp of sorted) {
		if (imp.meta || imp.spec == null) continue; // import.meta, or a computed dynamic import
		const abs = resolveSpecifier(imp.spec, finalUrl);
		if (!abs) {
			// Bare names are left for the page to resolve: esm.sh emits them only
			// for packages marked external (`?external=three`), which the page's
			// import map supplies, and for Node-only branches such as
			// `import('node:fs/promises')` that a browser never runs.
			warnings.add(`${sourceUrl}: left bare "${imp.spec}" for the page's import map`);
			continue;
		}
		const local = vendorPath(abs);
		if (!local) throw new Error(`${sourceUrl}: imports ${abs}, a host vendor-cdn does not mirror`);
		deps.push(abs);
		let s = imp.s;
		let e = imp.e;
		if (imp.dynamic && (code[s] === '"' || code[s] === "'" || code[s] === '`')) {
			s += 1;
			e -= 1;
		}
		out += code.slice(last, s) + local;
		last = e;
	}
	out += code.slice(last);
	return [out, deps, true];
}

let lexer;
const warnings = new Set();

async function vendor() {
	lexer = await import('es-module-lexer');
	await (typeof lexer.init === 'function' ? lexer.init() : lexer.init);
	const entries = readJson(ENTRIES, { scripts: [] }).scripts;
	const prev = readJson(LOCK, { files: {} }).files;
	const refresh = args.has('--refresh');
	const files = {};
	const queue = entries.map((e) => e.url);
	const seen = new Set();
	const paths = new Map();
	let fetched = 0;

	async function one(url) {
		const local = vendorPath(url);
		if (!local) throw new Error(`not a vendorable CDN URL: ${url}`);
		const clash = paths.get(local);
		if (clash && clash !== url) throw new Error(`${url} and ${clash} both map to ${local}`);
		paths.set(local, url);
		const file = join(PUBLIC, local);
		const old = prev[url];
		if (!refresh && old && existsSync(file) && sha256(readFileSync(file)) === old.sha256) {
			files[url] = old;
			for (const dep of old.deps || []) queue.push(dep);
			return;
		}
		const { body, finalUrl, type } = await fetchFile(url);
		fetched++;
		if (!/javascript|ecmascript|text\/plain|octet-stream/.test(type) && !/\.(m?js|cjs)(\?|$)/.test(finalUrl))
			throw new Error(`${url} answered ${type || 'no content type'}, not JavaScript`);
		// Bytes are kept as served apart from rewritten import specifiers, so a
		// standalone bundle (model-viewer, marked, hls.js) still matches the
		// integrity hash pages pin it with.
		let code = body.toString('utf8');
		const [rewritten, deps] = rewriteImports(code, finalUrl, url);
		code = rewritten;
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file, code);
		const rec = { path: local, sha256: sha256(Buffer.from(code)), bytes: Buffer.byteLength(code) };
		if (finalUrl !== url) rec.resolved = finalUrl;
		if (deps.length) rec.deps = [...new Set(deps)].sort();
		files[url] = rec;
		for (const dep of deps) queue.push(dep);
	}

	while (queue.length) {
		const batch = [];
		while (queue.length && batch.length < CONCURRENCY) {
			const url = queue.shift();
			if (seen.has(url)) continue;
			seen.add(url);
			batch.push(one(url));
		}
		await Promise.all(batch);
	}

	const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
	writeFileSync(LOCK, JSON.stringify({ comment: 'Generated by scripts/vendor-cdn.mjs. Do not edit.', files: sorted }, null, '\t') + '\n');
	const total = Object.values(sorted).reduce((n, r) => n + r.bytes, 0);
	// Drop files no entry reaches any more, so removing an entry removes its copy.
	const keep = new Set(Object.values(sorted).map((r) => join(PUBLIC, r.path)));
	let pruned = 0;
	const prune = (dir) => {
		if (!existsSync(dir)) return;
		for (const name of readdirSync(dir)) {
			const p = join(dir, name);
			if (statSync(p).isDirectory()) {
				prune(p);
				if (!readdirSync(p).length) rmdirSync(p);
			} else if (!keep.has(p)) {
				unlinkSync(p);
				pruned++;
			}
		}
	};
	prune(join(PUBLIC, 'vendor/cdn'));
	if (pruned) console.log(`vendor-cdn: pruned ${pruned} file(s) no entry uses`);
	for (const w of warnings) console.warn(`vendor-cdn: ${w}`);
	console.log(`vendor-cdn: ${Object.keys(sorted).length} file(s), ${(total / 1048576).toFixed(1)} MB, ${fetched} fetched`);
}

if (args.has('--check')) check();
else
	vendor().catch((err) => {
		console.error(`vendor-cdn: ${err.message}`);
		process.exit(1);
	});
