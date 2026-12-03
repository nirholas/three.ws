// Scripts under public/ are copied into dist/ verbatim: Vite never bundles them,
// so the browser resolves their imports at runtime. src/ is mirrored raw into
// dist/src (the copy-src-to-dist plugin in vite.config.js), but api/ is server
// code and never ships to the browser. Any import chain from a raw public script
// that reaches api/ therefore 404s in production and takes the whole module
// graph down with it.
//
// That is how /gallery went blank on 2026-11-28: public/gallery/gallery.js
// imports src/model-lib.js, which gained `import ... from '../api/_lib/embed.js'`.
// /api/_lib/embed.js 404'd, gallery.js never ran, and the grid stayed empty
// with no /api/avatars/public request at all.

import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, relative, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname);

// Static `import`/`export ... from` (name clause may span lines) and bare
// side-effect imports. Dynamic imports are left out: they fail lazily and are
// usually guarded, while a failed static import kills the module outright.
const STATIC_IMPORT_RE =
	/(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;

function rawPublicScripts() {
	return execFileSync('git', ['ls-files', 'public/*.js', 'public/**/*.js', 'public/*.mjs', 'public/**/*.mjs'], {
		cwd: ROOT,
		encoding: 'utf8',
	})
		.split('\n')
		.filter(Boolean)
		.filter((f) => existsSync(resolve(ROOT, f)));
}

// First chain from `entry` into api/, or null when the graph stays browser-side.
function chainIntoApi(entry) {
	const seen = new Set();
	const stack = [[resolve(ROOT, entry), [entry]]];
	while (stack.length) {
		const [file, chain] = stack.pop();
		if (seen.has(file)) continue;
		seen.add(file);
		const source = readFileSync(file, 'utf8');
		for (const m of source.matchAll(STATIC_IMPORT_RE)) {
			const spec = m[1] || m[2];
			if (!spec.startsWith('.')) continue;
			const target = resolve(dirname(file), spec);
			const rel = relative(ROOT, target);
			if (rel.startsWith('api/')) return [...chain, rel];
			if (/\.m?js$/.test(target) && existsSync(target)) stack.push([target, [...chain, rel]]);
		}
	}
	return null;
}

describe('raw public scripts', () => {
	it('never statically import server-only api/ code, which is not served to browsers', () => {
		const leaks = rawPublicScripts()
			.map(chainIntoApi)
			.filter(Boolean)
			.map((chain) => chain.join(' -> '));
		expect(leaks).toEqual([]);
	});
});
