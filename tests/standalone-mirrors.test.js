// data/standalone-mirrors.json is the single source of truth every standalone-mirror
// exporter (sync-standalone-repos.mjs, export-growth-satellites.mjs, build-awesome.mjs
// --standalone, build-standalone-skill-repos.mjs) reads instead of hardcoding repo
// names. These tests lock down the shape so a bad hand-edit cannot silently break an
// exporter: the manifest must validate against its own schema, every path must exist
// on disk, and every non-null repo slug must be unique (two entries claiming the same
// mirror would make one of them silently overwrite the other on the next sync).

import { describe, it, expect } from 'vitest';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, relative } from 'node:path';
import Ajv from 'ajv';
import { SECRET_SHAPES, findSpecifiers, packageOf, vendorMonorepoImports } from '../scripts/lib/standalone-vendor.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const manifest = JSON.parse(readFileSync(resolve(ROOT, 'data/standalone-mirrors.json'), 'utf8'));
const schema = JSON.parse(readFileSync(resolve(ROOT, 'data/standalone-mirrors.schema.json'), 'utf8'));

describe('data/standalone-mirrors.json', () => {
	it('validates against its schema', () => {
		const ajv = new Ajv({ allErrors: true, strict: false });
		const validate = ajv.compile(schema);
		const valid = validate(manifest);
		expect(validate.errors, JSON.stringify(validate.errors)).toBeFalsy();
		expect(valid).toBe(true);
	});

	it('has at least one mirror entry', () => {
		expect(manifest.mirrors.length).toBeGreaterThan(0);
	});

	it('every path exists on disk', () => {
		const missing = manifest.mirrors.filter((m) => !existsSync(resolve(ROOT, m.path)));
		expect(missing.map((m) => m.path)).toEqual([]);
	});

	it('every non-null repo slug is unique', () => {
		const repos = manifest.mirrors.map((m) => m.repo).filter(Boolean);
		const dupes = repos.filter((r, i) => repos.indexOf(r) !== i);
		expect(dupes).toEqual([]);
	});

	it('a repeated path only ever repeats for the skill-repos exporter', () => {
		// skill-repos is the one legitimate 1-path-to-many-repos case: three
		// plugin marketplaces are cut from the same .agents/skills tree.
		const byPath = new Map();
		for (const m of manifest.mirrors) byPath.set(m.path, (byPath.get(m.path) || 0) + 1);
		const unexpectedDupes = manifest.mirrors.filter((m) => byPath.get(m.path) > 1 && m.exporter !== 'skill-repos');
		expect(unexpectedDupes.map((m) => m.path)).toEqual([]);
	});
});

// Every "sync" mirror is published as its own repository, where `npm install &&
// npm test` is the first thing a contributor (or a CI sweep) runs. A script that
// reaches into the monorepo (`vitest run --root ../..`, `cd ../..`) or a runner
// that is only installed at the monorepo root works here and dies with
// "vitest: not found" in the mirror, so the standalone repo ships untestable.
const syncMirrors = manifest.mirrors.filter(
	(m) => m.exporter === 'sync' && m.direction === 'out' && m.repo && existsSync(resolve(ROOT, m.path, 'package.json')),
);

const RUNNERS = ['vitest', 'jest', 'mocha', 'tsx', 'tsup', 'tsc', 'esbuild', 'vite', 'c8', 'playwright'];

function walkSources(dir) {
	return readdirSync(dir).flatMap((f) => {
		if (f === 'node_modules' || f === 'dist' || f.startsWith('.')) return [];
		const p = join(dir, f);
		if (statSync(p).isDirectory()) return walkSources(p);
		return /\.(m?js|cjs|tsx?)$/.test(f) && !f.endsWith('.d.ts') ? [p] : [];
	});
}

describe('outbound sync mirrors run standalone', () => {
	it('no package script reaches outside its own directory', () => {
		const offenders = [];
		for (const m of syncMirrors) {
			const pkg = JSON.parse(readFileSync(resolve(ROOT, m.path, 'package.json'), 'utf8'));
			for (const [name, cmd] of Object.entries(pkg.scripts || {})) {
				if (/(^|[\s='"])\.\.\//.test(cmd)) offenders.push(`${m.repo} scripts.${name}: ${cmd}`);
			}
		}
		expect(offenders).toEqual([]);
	});

	it('every runner a test or build script calls is a declared dependency', () => {
		const offenders = [];
		for (const m of syncMirrors) {
			const pkg = JSON.parse(readFileSync(resolve(ROOT, m.path, 'package.json'), 'utf8'));
			const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
			for (const name of ['test', 'build', 'typecheck']) {
				const cmd = pkg.scripts?.[name];
				if (!cmd) continue;
				for (const bin of RUNNERS) {
					const calls = new RegExp(`(^|[\\s;&|(])(npx\\s+)?${bin}(\\s|$)`).test(cmd);
					const pkgName = bin === 'tsc' ? 'typescript' : bin === 'playwright' ? '@playwright/test' : bin;
					if (calls && !deps[pkgName] && !(bin === 'playwright' && deps.playwright)) {
						offenders.push(`${m.repo} scripts.${name} calls ${bin} without depending on ${pkgName}`);
					}
				}
			}
		}
		expect(offenders).toEqual([]);
	});

	it('a staged mirror imports and reads nothing outside itself, and passes the credential guard, once its monorepo files are vendored', () => {
		const scratch = mkdtempSync(join(tmpdir(), 'mirror-vendor-'));
		const offenders = [];
		try {
			for (const m of syncMirrors) {
				const pkgAbs = resolve(ROOT, m.path);
				const dest = join(scratch, m.repo);
				cpSync(pkgAbs, dest, { recursive: true, filter: (src) => !/(^|\/)(node_modules|dist)(\/|$)/.test(src.slice(pkgAbs.length)) });
				const { unresolvedDeps } = vendorMonorepoImports({ root: ROOT, pkgAbs, dest });
				for (const dep of unresolvedDeps) offenders.push(`${m.repo} vendored code imports ${dep}, which nothing pins`);
				for (const file of walkSources(dest)) {
					// The sync's credential guard aborts the whole run on a match, so
					// one vendored PEM parser would stall every mirror.
					const text = readFileSync(file, 'utf8');
					for (const re of SECRET_SHAPES) {
						if (re.test(text)) offenders.push(`${m.repo} ${relative(dest, file)} trips the credential guard (${re.source.slice(0, 24)})`);
					}
					for (const { spec, kind } of findSpecifiers(text)) {
						if (!spec.startsWith('.')) continue;
						if (relative(dest, resolve(dirname(file), spec)).startsWith('..')) {
							offenders.push(`${m.repo} ${relative(dest, file)} ${kind} -> ${spec}`);
						}
					}
				}
			}
		} finally {
			rmSync(scratch, { recursive: true, force: true });
		}
		expect(offenders).toEqual([]);
	});

	// In the monorepo every package resolves the root node_modules, so a bare
	// import its own manifest forgets still works here and dies with "Cannot
	// find package" in the mirror. Vendored three.ws files are checked by the
	// vendorer itself, a nested folder with its own package.json is a local
	// package with its own manifest, and `vscode` is supplied by the editor host.
	it('every bare package a mirror imports is declared in its own package.json', () => {
		const offenders = [];
		for (const m of syncMirrors) {
			const pkgAbs = resolve(ROOT, m.path);
			const pkg = JSON.parse(readFileSync(join(pkgAbs, 'package.json'), 'utf8'));
			const declared = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
			for (const file of walkSources(pkgAbs)) {
				const rel = relative(pkgAbs, file);
				if (rel.startsWith(join('vendor', 'three.ws'))) continue;
				if (insideNestedPackage(pkgAbs, file)) continue;
				for (const { spec, kind } of findSpecifiers(readFileSync(file, 'utf8'))) {
					const name = kind === 'module' ? packageOf(spec) : null;
					if (!name || declared[name] || name === pkg.name) continue;
					if (name === 'vscode' && pkg.engines?.vscode) continue;
					offenders.push(`${m.repo} ${rel} imports ${name}`);
				}
			}
		}
		expect(offenders).toEqual([]);
	});
});

function insideNestedPackage(pkgAbs, file) {
	for (let dir = dirname(file); dir.length > pkgAbs.length; dir = dirname(dir)) {
		if (existsSync(join(dir, 'package.json'))) return true;
	}
	return false;
}
