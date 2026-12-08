// Every name the site imports from three-gpu-pathtracer must be exported by the
// installed version. A dependency bump to 0.0.30 dropped WebGLPathTracer from the
// package entry, and the production `vite build` died on MISSING_EXPORT for
// Scene Studio's viewport and the viewer's photoreal mode (2026-12-08). This
// test fails on the same bump before a deploy does.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PKG = 'three-gpu-pathtracer';

function* jsFiles(dir) {
	for (const name of readdirSync(dir)) {
		const full = path.join(dir, name);
		if (statSync(full).isDirectory()) yield* jsFiles(full);
		else if (name.endsWith('.js')) yield full;
	}
}

// Static `import { A, B as C } from 'pkg'` and destructured
// `const { A } = await import('pkg')`.
const STATIC = new RegExp(`import\\s*\\{([^}]+)\\}\\s*from\\s*['"]${PKG}['"]`, 'g');
const DYNAMIC = new RegExp(`\\{([^}]+)\\}\\s*=\\s*await\\s+import\\(\\s*['"]${PKG}['"]\\s*\\)`, 'g');

function importedNames() {
	const uses = new Map();
	for (const file of jsFiles(path.join(ROOT, 'src'))) {
		const text = readFileSync(file, 'utf8');
		if (!text.includes(PKG)) continue;
		for (const re of [STATIC, DYNAMIC]) {
			for (const m of text.matchAll(re)) {
				for (const part of m[1].split(',')) {
					const name = part.trim().split(/\s+as\s+|\s*:\s*/)[0].trim();
					if (!name) continue;
					if (!uses.has(name)) uses.set(name, []);
					uses.get(name).push(path.relative(ROOT, file));
				}
			}
		}
	}
	return uses;
}

describe(`${PKG} exports`, () => {
	const uses = importedNames();

	it('is imported by the site, so this check covers real call sites', () => {
		expect(uses.has('WebGLPathTracer')).toBe(true);
	});

	it('exports every name the site imports from it', async () => {
		const mod = await import(PKG);
		const missing = [...uses].filter(([name]) => !(name in mod)).map(([name, files]) => `${name} (${files.join(', ')})`);
		expect(missing).toEqual([]);
	});
});
