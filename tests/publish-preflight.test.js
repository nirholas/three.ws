// scripts/lib/publish-preflight.mjs decides whether publish-packages.mjs may
// ship a package. These run it against throwaway package folders so each
// rule is pinned on real files.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { preflight } from '../scripts/lib/publish-preflight.mjs';

let dir;
const base = {
	name: '@three-ws/thing',
	version: '1.0.0',
	description: 'A thing.',
	license: 'MIT',
	publishConfig: { access: 'public' },
};

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'preflight-'));
	writeFileSync(join(dir, 'README.md'), '# thing\n');
	writeFileSync(join(dir, 'LICENSE'), 'MIT\n');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('preflight', () => {
	it('passes a complete package whose entry points exist', () => {
		mkdirSync(join(dir, 'src'));
		writeFileSync(join(dir, 'src/index.js'), 'export {};\n');
		expect(preflight(dir, { ...base, main: './src/index.js' })).toEqual([]);
	});

	it('blocks a missing entry point that nothing builds', () => {
		expect(preflight(dir, { ...base, main: './dist/index.js' })).toEqual(['entry point missing on disk: ./dist/index.js']);
	});

	// npm runs prepublishOnly (and prepack) before it packs, so a dist/ entry
	// that the build writes is present in the tarball even though a fresh
	// checkout has no dist/ at all.
	it('accepts a missing entry point that prepublishOnly or prepack builds', () => {
		const pkg = { ...base, main: './dist/index.js', scripts: { build: 'node build.mjs' } };
		expect(preflight(dir, { ...pkg, scripts: { ...pkg.scripts, prepublishOnly: 'npm run build' } })).toEqual([]);
		expect(preflight(dir, { ...pkg, scripts: { ...pkg.scripts, prepublishOnly: 'node build.mjs' } })).toEqual([]);
		expect(preflight(dir, { ...pkg, scripts: { ...pkg.scripts, prepublishOnly: 'tsc' } })).toEqual([]);
		expect(preflight(dir, { ...pkg, scripts: { ...pkg.scripts, prepack: 'npm run build' } })).toEqual([]);
	});

	it('still blocks a missing entry point when the publish hook only tests', () => {
		const pkg = { ...base, main: './dist/index.js', scripts: { build: 'node build.mjs', prepublishOnly: 'npm test' } };
		expect(preflight(dir, pkg)).toEqual(['entry point missing on disk: ./dist/index.js']);
	});

	it('checks a subpath pattern export by the folder it maps into, not as a literal file', () => {
		mkdirSync(join(dir, 'src'));
		writeFileSync(join(dir, 'src/a.js'), 'export {};\n');
		expect(preflight(dir, { ...base, exports: { './*': './src/*' } })).toEqual([]);
		expect(preflight(dir, { ...base, exports: { './*': './lib/*.js' } })).toEqual(['entry point missing on disk: ./lib/*.js']);
	});

	// With no `files` list npm falls back to .gitignore, so a gitignored dist/
	// is dropped from the tarball and `main` dangles for every installer (npm 11
	// does not force-include `main`). @three-ws/vscode-x402 0.2.2 shipped
	// without its extension bundle this way.
	it('blocks an entry point the tarball would leave out', () => {
		mkdirSync(join(dir, 'dist'));
		writeFileSync(join(dir, 'dist/index.js'), 'export {};\n');
		writeFileSync(join(dir, '.gitignore'), 'dist/\nnode_modules/\n');
		const pkg = { ...base, main: './dist/index.js' };
		expect(preflight(dir, pkg)).toEqual(['entry point ./dist/index.js is left out of the tarball (gitignored, and no files list)']);
		expect(preflight(dir, { ...pkg, files: ['dist'] })).toEqual([]);
		expect(preflight(dir, { ...pkg, files: ['src'] })).toEqual(['entry point ./dist/index.js is left out of the tarball (not in files)']);
	});

	// npm packs package.json, README, LICENSE and every bin file whatever
	// `files` says (measured with npm 11 `npm pack --dry-run`), so exporting
	// ./package.json or shipping a bin outside `files` is not an exclusion.
	it('does not flag files npm always packs', () => {
		mkdirSync(join(dir, 'src'));
		mkdirSync(join(dir, 'bin'));
		writeFileSync(join(dir, 'src/index.js'), 'export {};\n');
		writeFileSync(join(dir, 'bin/cli.js'), '#!/usr/bin/env node\n');
		writeFileSync(join(dir, 'package.json'), '{}\n');
		const pkg = {
			...base,
			files: ['src'],
			exports: { '.': './src/index.js', './package.json': './package.json' },
			bin: { thing: './bin/cli.js' },
		};
		expect(preflight(dir, pkg)).toEqual([]);
	});

	// `bin` may be a single path string; it is one entry point, not a list of
	// one-character paths.
	it('checks a string bin as one entry point', () => {
		expect(preflight(dir, { ...base, bin: './cli.js' })).toEqual(['entry point missing on disk: ./cli.js']);
		writeFileSync(join(dir, 'cli.js'), '#!/usr/bin/env node\n');
		expect(preflight(dir, { ...base, bin: './cli.js', files: ['src'] })).toEqual([]);
	});
});
