// scripts/lib/standalone-vendor.mjs makes a staged standalone mirror buildable
// on its own by copying the monorepo files a package imports into
// vendor/three.ws/ and rewriting the import paths. These tests run it over a
// small throwaway monorepo so every rule is pinned against real files.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findSpecifiers, packageOf, vendorMonorepoImports } from '../scripts/lib/standalone-vendor.mjs';

let root;
let dest;
const write = (path, text) => {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), text);
};
const read = (path) => readFileSync(join(dest, path), 'utf8');

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'vendor-root-'));
	write('package.json', JSON.stringify({ name: 'mono', dependencies: { three: '^0.180.0' }, devDependencies: { 'test-helper-lib': '^2.0.0' } }));
	write('src/shared.js', "import * as THREE from 'three';\nimport { util } from './util.js';\nexport const shared = () => util(THREE);\n");
	write('src/util.js', "import { readFileSync } from 'node:fs';\nexport const util = (x) => x;\n");
	write('tests/_helpers/helper.js', "import lib from 'test-helper-lib';\nexport const helper = lib;\n");
	write('public/data.json', '{"ok":true}');
	write(
		'packages/p/package.json',
		JSON.stringify({ name: '@scope/p', files: ['src'], dependencies: {} }, null, '\t'),
	);
	write(
		'packages/p/src/index.js',
		[
			'/**',
			" * import { p } from '@scope/p';",
			' */',
			"import { shared } from '../../../src/shared.js';",
			"import { local } from './local.js';",
			"export const p = () => shared(local);",
			'',
		].join('\n'),
	);
	write('packages/p/src/local.js', 'export const local = 1;\n');
	write(
		'packages/p/tests/p.test.js',
		[
			"import { helper } from '../../../tests/_helpers/helper.js';",
			"const DATA = new URL('../../../public/data.json', import.meta.url);",
			"const MISSING = new URL('../../../public/missing.json', import.meta.url);",
			'',
		].join('\n'),
	);
	dest = mkdtempSync(join(tmpdir(), 'vendor-dest-'));
	cpSync(join(root, 'packages/p'), dest, { recursive: true });
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
	rmSync(dest, { recursive: true, force: true });
});

describe('findSpecifiers', () => {
	it('reads import, export, dynamic import, require and vi.mock specifiers', () => {
		const text = [
			"import a from './a.js';",
			"import { b,\n c } from '../b.js';",
			"export * from './c.js';",
			"import './side.js';",
			"const d = await import('./d.js');",
			"const e = require('e');",
			"vi.mock('./f.js', () => ({}));",
			"const g = new URL('../g.json', import.meta.url);",
		].join('\n');
		expect(findSpecifiers(text).map((h) => `${h.kind}:${h.spec}`)).toEqual([
			'module:./a.js',
			'module:../b.js',
			'module:./c.js',
			'module:./side.js',
			'module:./d.js',
			'module:e',
			'module:./f.js',
			'asset:../g.json',
		]);
	});

	it('ignores usage examples in comments and text that only looks like an import', () => {
		const text = ["// import x from './commented.js';", " * import { y } from 'doc-example';", "const msg = `copy from '${a}' later`;"].join('\n');
		expect(findSpecifiers(text)).toEqual([]);
	});

	it('ignores import statements that sit inside string literals', () => {
		const text = [
			"const lines = [\"import { test } from '@playwright/test';\", 'x'];",
			"assert.ok(!s.includes(\"import '@three-ws/concierge'\"));",
			"const t = `import a from 'templated';`;",
			"import real from './real.js'; import './side.js';",
		].join('\n');
		expect(findSpecifiers(text).map((h) => h.spec)).toEqual(['./real.js', './side.js']);
	});
});

describe('packageOf', () => {
	it('maps bare specifiers to their package and drops builtins', () => {
		expect(packageOf('three/addons/loaders/GLTFLoader.js')).toBe('three');
		expect(packageOf('@noble/hashes/sha256')).toBe('@noble/hashes');
		expect(packageOf('node:fs')).toBeNull();
		expect(packageOf('fs/promises')).toBeNull();
		expect(packageOf('./local.js')).toBeNull();
	});
});

describe('vendorMonorepoImports', () => {
	it('copies the monorepo files a package imports, transitively, and rewrites the paths', () => {
		const result = vendorMonorepoImports({ root, pkgAbs: join(root, 'packages/p'), dest, sourceSha: '0123456789abcdef' });
		expect(result.vendored).toEqual(['public/data.json', 'src/shared.js', 'src/util.js', 'tests/_helpers/helper.js']);
		expect(read('src/index.js')).toContain("from '../vendor/three.ws/src/shared.js'");
		expect(read('src/index.js')).toContain("from './local.js'");
		expect(read('src/index.js')).toContain(" * import { p } from '@scope/p';");
		expect(read('vendor/three.ws/src/shared.js')).toContain("from './util.js'");
		expect(existsSync(join(dest, 'vendor/three.ws/src/util.js'))).toBe(true);
		expect(read('tests/p.test.js')).toContain("from '../vendor/three.ws/tests/_helpers/helper.js'");
		expect(read('tests/p.test.js')).toContain("new URL('../vendor/three.ws/public/data.json', import.meta.url)");
		expect(read('vendor/three.ws/public/data.json')).toBe('{"ok":true}');
	});

	it('rewrites a path to a missing file without inventing the file', () => {
		vendorMonorepoImports({ root, pkgAbs: join(root, 'packages/p'), dest });
		expect(read('tests/p.test.js')).toContain("new URL('../vendor/three.ws/public/missing.json', import.meta.url)");
		expect(existsSync(join(dest, 'vendor/three.ws/public/missing.json'))).toBe(false);
	});

	it('declares the bare packages vendored code needs, runtime vs dev by who reaches it', () => {
		const { addedDeps, unresolvedDeps } = vendorMonorepoImports({ root, pkgAbs: join(root, 'packages/p'), dest });
		const pkg = JSON.parse(read('package.json'));
		expect(addedDeps).toEqual({ three: '^0.180.0', 'test-helper-lib': '^2.0.0' });
		expect(pkg.dependencies).toEqual({ three: '^0.180.0' });
		expect(pkg.devDependencies).toEqual({ 'test-helper-lib': '^2.0.0' });
		expect(pkg.files).toEqual(['src', 'vendor']);
		expect(unresolvedDeps).toEqual([]);
	});

	it('reports a bare package that no manifest in the monorepo pins', () => {
		write('src/shared.js', "import nope from 'unpinned-lib';\nexport const shared = nope;\n");
		const { unresolvedDeps } = vendorMonorepoImports({ root, pkgAbs: join(root, 'packages/p'), dest });
		expect(unresolvedDeps).toEqual(['unpinned-lib']);
	});

	it('writes a README that names the source commit and every vendored file', () => {
		vendorMonorepoImports({ root, pkgAbs: join(root, 'packages/p'), dest, sourceSha: '0123456789abcdef' });
		const readme = read('vendor/three.ws/README.md');
		expect(readme).toContain('`0123456789ab`');
		expect(readme).toContain('- `src/shared.js`');
		expect(readme).toContain('Edit them upstream');
	});

	it('leaves a package that imports nothing outside itself untouched', () => {
		write('packages/p/src/index.js', "import { local } from './local.js';\nexport const p = local;\n");
		write('packages/p/tests/p.test.js', "import { p } from '../src/index.js';\n");
		rmSync(dest, { recursive: true, force: true });
		cpSync(join(root, 'packages/p'), dest, { recursive: true });
		const before = read('package.json');
		const result = vendorMonorepoImports({ root, pkgAbs: join(root, 'packages/p'), dest });
		expect(result.vendored).toEqual([]);
		expect(read('package.json')).toBe(before);
		expect(existsSync(join(dest, 'vendor'))).toBe(false);
	});
});
