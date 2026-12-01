#!/usr/bin/env node
// Point the site's own pages at a content-addressed copy of the <agent-3d>
// bundle, so browsers and the CDN can keep it for a year.
// ===========================================================================
// First-party pages load the element with
//   <script type="module" src="https://three.ws/agent-3d/latest/agent-3d.js">
// and /agent-3d/latest/ is a moving channel: it has to stay revalidatable
// (max-age=3600, s-maxage=300) because third-party embeds pin that URL and
// expect the newest build. That made the heaviest file on the site (4.8 MB raw,
// 1.35 MB gzipped as of 2026-12-01) the one with the shortest cache life: a
// visitor coming back after an hour downloaded it again, and every five
// minutes the edge went back to the origin for it.
//
// Our own pages do not need a moving URL. Their HTML is served
// `private, no-cache` (server/index.mjs HTML_CACHE_CONTROL), so a deploy always
// reaches them with fresh HTML, and that HTML can name the exact bytes it was
// built with. This pass, run after publish-lib, copies the current build into
//   dist/agent-3d/b-<sha256 prefix>/
// (served `immutable` by the matching vercel.json route) and rewrites every
// first-party <script src> that names the latest channel to that directory.
//
// What it copies is the code-split build (`npm run build:lib:site`, which
// writes dist-lib-site/; see the LIB_SPLIT notes on libConfig in
// vite.config.js), not the single-file embed bundle: our own pages can afford
// chunk fetches, and it means a page waits on about 1.8 MB instead of 4.8 MB.
//
// The directory sits one level under /agent-3d/, exactly like latest/, on
// purpose: the bundle resolves its Draco/Basis decoders and three.js assets
// with new URL('../../three/', import.meta.url) (src/viewer/internal.js and
// the hostedThreeDecoders plugin in vite.config.js), so any other depth would
// break model decoding.
//
// The rewrite is root-relative, which also means a local or preview build now
// runs the library it just built instead of production's copy.
//
// Only <script src> tags in built HTML are touched. Code samples on the pages
// are HTML-escaped (&lt;script ...), and copy-paste snippets inside JS keep
// advertising /agent-3d/latest/, which is the URL third parties should use.
// Idempotent: a second run finds nothing left to rewrite.

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const LATEST_SRC_RE = /(<script\b[^>]*?\bsrc=")(?:https:\/\/three\.ws)?\/agent-3d\/latest\/agent-3d\.js(")/g;

/** Directory name for a build: `b-` plus the first 16 hex chars of sha256 over every file. */
export function buildDirName(files) {
	const h = createHash('sha256');
	for (const { name, bytes } of [...files].sort((a, b) => a.name.localeCompare(b.name))) {
		h.update(name);
		h.update('\0');
		h.update(bytes);
		h.update('\0');
	}
	return `b-${h.digest('hex').slice(0, 16)}`;
}

/** Rewrite latest-channel <script src> tags in one HTML document. */
export function rewriteHtml(html, dirName) {
	let count = 0;
	const out = html.replace(LATEST_SRC_RE, (_m, pre, post) => {
		count += 1;
		return `${pre}/agent-3d/${dirName}/agent-3d.js${post}`;
	});
	return { html: out, count };
}

function walkHtml(dir, skip, out = []) {
	for (const name of readdirSync(dir)) {
		const p = join(dir, name);
		if (p === skip) continue;
		const st = statSync(p);
		if (st.isDirectory()) walkHtml(p, skip, out);
		else if (name.endsWith('.html')) out.push(p);
	}
	return out;
}

function main() {
	const distDir = resolve(process.argv[2] || 'dist');
	const siteDir = resolve(process.argv[3] || 'dist-lib-site');
	if (!existsSync(join(siteDir, 'agent-3d.js'))) {
		console.error(`[pin-agent-3d] ${siteDir}/agent-3d.js not found; run \`npm run build:lib:site\` first`);
		process.exit(1);
	}
	if (!existsSync(join(distDir, 'agent-3d'))) {
		console.error(`[pin-agent-3d] ${distDir}/agent-3d/ not found; run \`npm run publish:lib\` first`);
		process.exit(1);
	}

	// The entry, every chunk beside it and the worker assets: all of it is
	// imported relative to the entry, so it moves as one directory.
	const files = [];
	const collect = (dir, rel = '') => {
		for (const name of readdirSync(dir)) {
			const p = join(dir, name);
			const r = rel ? `${rel}/${name}` : name;
			if (statSync(p).isDirectory()) collect(p, r);
			else files.push({ name: r, path: p, bytes: readFileSync(p) });
		}
	};
	collect(siteDir);

	const dirName = buildDirName(files);
	const outDir = join(distDir, 'agent-3d', dirName);
	for (const f of files) {
		const dest = join(outDir, f.name);
		mkdirSync(resolve(dest, '..'), { recursive: true });
		copyFileSync(f.path, dest);
	}

	let pages = 0;
	let tags = 0;
	// The CDN tree itself holds no pages to rewrite.
	for (const file of walkHtml(distDir, join(distDir, 'agent-3d'))) {
		const { html, count } = rewriteHtml(readFileSync(file, 'utf8'), dirName);
		if (!count) continue;
		writeFileSync(file, html);
		pages += 1;
		tags += count;
	}

	writeFileSync(
		join(distDir, 'agent-3d', 'site-build.json'),
		JSON.stringify({ dir: dirName, files: files.map((f) => f.name).sort() }, null, '\t') + '\n',
	);
	console.log(`[pin-agent-3d] ${files.length} file(s) → dist/agent-3d/${dirName}/; ${tags} <script> tag(s) on ${pages} page(s) pinned`);
	if (pages === 0) {
		console.error('[pin-agent-3d] no page loads the latest channel, which cannot be right (pages/home.html does)');
		process.exit(1);
	}
}

if (process.argv[1] && process.argv[1].endsWith('pin-agent-3d-build.mjs')) main();
