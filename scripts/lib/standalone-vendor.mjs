// Make a staged standalone mirror self-contained.
//
// A package in this monorepo may import files that live outside its own
// directory: shared engine modules under src/ (packages/retarget pulls in
// src/animation-retarget.js), a sibling package's source (packages/vscode-x402
// pulls in packages/x402-fetch/src), or a shared test helper under tests/.
// Inside the monorepo those relative paths resolve. In the published mirror
// they point at directories that do not exist, so `npm install && npm test`
// (or the package's own build) dies on the first import.
//
// vendorMonorepoImports copies every such file, and everything it imports in
// turn, into <mirror>/vendor/three.ws/<path in the monorepo>, then rewrites the
// import specifiers so they point at the vendored copy. Vendored files keep the
// monorepo's own layout, so imports between two vendored files stay valid
// unchanged. Bare imports a vendored file makes (three, @noble/hashes, ...) are
// added to the mirror's package.json with the version the monorepo pins, since
// a standalone `npm install` has no root node_modules to fall back on.
//
// Pure helpers are exported for tests; vendorMonorepoImports is the only writer.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';

export const VENDOR_DIR = join('vendor', 'three.ws');

const SOURCE_RE = /\.(m?js|cjs|jsx|tsx?|mts|cts)$/;
const RESOLVE_SUFFIXES = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.mts', '/index.js', '/index.mjs', '/index.ts'];
const BUILTINS = new Set(builtinModules.flatMap((m) => [m, m.split('/')[0]]));

// Module specifiers in import/export statements, dynamic import(), require()
// and vitest's module mocks. A static import or export must open a statement
// (line start or after a semicolon), and its clause is limited to identifier,
// brace, comma, star and whitespace characters, so an import line quoted in a
// string, a template or a comment sentence is not mistaken for an import.
const SPECIFIER_PATTERNS = [
	/(?:^|;)[ \t]*(?:import|export)\s+(?:type\s+)?[\w$*{},\s]*?\bfrom\s*(['"])([^'"\n]+)\1/gm,
	/(?:^|;)[ \t]*import\s*(['"])([^'"\n]+)\1/gm,
	/\bimport\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
	/\brequire\s*\(\s*(['"])([^'"\n]+)\1\s*\)/g,
	/\bvi\.(?:mock|doMock|unmock|importActual|importMock)\s*\(\s*(['"])([^'"\n]+)\1/g,
];

// A file read at run time through `new URL('<relative path>', import.meta.url)`
// (fixtures, manifests, templates). Only a literal relative path is followed.
const ASSET_PATTERN = /\bnew\s+URL\s*\(\s*(['"])(\.{1,2}\/[^'"\n]+)\1\s*,\s*import\.meta\.url\s*\)/g;

// Blank out whole-line comments (`// ...`, JSDoc ` * ...`, `/* ...`) while
// keeping every character offset, so a usage example in a doc comment such as
// ` * import { diffModels } from '@three-ws/glb-diff';` is not read as an import.
function maskLineComments(text) {
	return text.replace(/^[ \t]*(?:\/\/|\/\*|\*).*$/gm, (line) => ' '.repeat(line.length));
}

/**
 * Every module specifier (kind 'module') and every literal
 * `new URL('./x', import.meta.url)` path (kind 'asset') a source file names,
 * with its character range.
 */
export function findSpecifiers(text) {
	const hits = [];
	const seen = new Set();
	const code = maskLineComments(text);
	const patterns = [...SPECIFIER_PATTERNS.map((re) => [re, 'module']), [ASSET_PATTERN, 'asset']];
	for (const [re, kind] of patterns) {
		for (const m of code.matchAll(re)) {
			const spec = m[2];
			const start = m.index + m[0].lastIndexOf(m[1] + spec + m[1]) + 1;
			if (seen.has(start)) continue;
			seen.add(start);
			hits.push({ spec, kind, start, end: start + spec.length });
		}
	}
	return hits.sort((a, b) => a.start - b.start);
}

/** The npm package a bare specifier belongs to, or null for builtins and relative paths. */
export function packageOf(spec) {
	if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('node:') || spec.includes('${')) return null;
	const name = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
	if (BUILTINS.has(name)) return null;
	if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name)) return null;
	return name;
}

/** Resolve a relative specifier to a file on disk the way Node and bundlers would. */
export function resolveFile(fromFile, spec) {
	const base = resolve(dirname(fromFile), spec.split('?')[0]);
	for (const suffix of RESOLVE_SUFFIXES) {
		const p = base + suffix;
		if (existsSync(p) && statSync(p).isFile()) return p;
	}
	return null;
}

const isInside = (dir, p) => p === dir || p.startsWith(dir + sep);
const toPosix = (p) => p.split(sep).join('/');

/**
 * Where a monorepo path lands in the staged mirror: inside the package it keeps
 * its package-relative place, anything else goes under vendor/three.ws/ at its
 * monorepo-relative place. Purely lexical, so it works for extensionless and
 * directory specifiers too.
 */
export function stagedPathFor({ root, pkgAbs, dest }, monorepoPath) {
	if (isInside(pkgAbs, monorepoPath)) return join(dest, relative(pkgAbs, monorepoPath));
	return join(dest, VENDOR_DIR, relative(root, monorepoPath));
}

function listSources(dir, skip) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
		const p = join(dir, e.name);
		if (e.isDirectory()) return skip(e.name, p) ? [] : listSources(p, skip);
		return SOURCE_RE.test(e.name) && !e.name.endsWith('.d.ts') ? [p] : [];
	});
}

// Files that only ever run while developing the package (its tests, helper
// scripts, examples, benchmarks). What they import is a devDependency.
export const isDevPath = (p) =>
	/(^|\/)(tests?|__tests__|spec|scripts|examples?|bench)\//.test(p) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(p);

/** The nearest package.json at or above a monorepo file, stopping at the root. */
function owningManifest(root, file) {
	let dir = dirname(file);
	while (isInside(root, dir)) {
		const p = join(dir, 'package.json');
		if (existsSync(p)) return JSON.parse(readFileSync(p, 'utf8'));
		if (dir === root) break;
		dir = dirname(dir);
	}
	return {};
}

function versionFrom(manifest, name) {
	for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
		const v = manifest[field]?.[name];
		if (v && !/^(file|link|workspace):/.test(v)) return v;
	}
	return null;
}

/**
 * Vendor every file outside the package that the staged mirror imports.
 *
 * @param {object} o
 * @param {string} o.root     monorepo root
 * @param {string} o.pkgAbs   the package directory in the monorepo
 * @param {string} o.dest     the staged mirror directory (already a copy of pkgAbs)
 * @param {string} [o.sourceSha] monorepo commit, recorded in the vendor README
 * @returns {{ vendored: string[], addedDeps: Record<string,string>, unresolvedDeps: string[] }}
 */
export function vendorMonorepoImports({ root, pkgAbs, dest, sourceSha = '' }) {
	const ctx = { root, pkgAbs, dest };
	const vendored = new Map(); // monorepo abs path -> staged abs path
	const runtimeFiles = new Set(); // vendored files some shipped (non-dev) file reaches
	const moduleFiles = new Set(); // vendored files that are imported (not only read as data)
	const queue = [];
	const bareUses = new Map(); // package name -> { runtime: bool, origin: monorepo file }

	const rewrite = (monorepoFile, stagedFile, { recordBare, runtime }) => {
		const text = readFileSync(stagedFile, 'utf8');
		let out = '';
		let cursor = 0;
		for (const { spec, kind, start, end } of findSpecifiers(text)) {
			if (!spec.startsWith('.')) {
				const name = recordBare ? packageOf(spec) : null;
				if (name) {
					const prev = bareUses.get(name);
					if (!prev || (runtime && !prev.runtime)) bareUses.set(name, { runtime, origin: monorepoFile });
				}
				continue;
			}
			const unresolved = resolve(dirname(monorepoFile), spec);
			if (kind === 'asset' && isInside(pkgAbs, unresolved) && isInside(pkgAbs, monorepoFile)) continue;
			// An asset path is rewritten even when the file does not exist (a test
			// that asserts a missing file is reported keeps meaning the same thing);
			// a module that resolves nowhere is left for the build to report.
			const target = kind === 'asset' ? (existsSync(unresolved) && statSync(unresolved).isFile() ? unresolved : null) : resolveFile(monorepoFile, spec);
			if (!target && kind === 'module') continue;
			if (target && !isInside(pkgAbs, target)) {
				const isNew = !vendored.has(target);
				const upgraded = runtime && !runtimeFiles.has(target);
				const nowModule = kind === 'module' && !moduleFiles.has(target);
				if (isNew) vendored.set(target, stagedPathFor(ctx, target));
				if (upgraded) runtimeFiles.add(target);
				if (nowModule) moduleFiles.add(target);
				// A file first reached as data or from a test, and later imported by
				// shipped code, is processed again so its own imports are followed
				// and re-marked as runtime.
				if (isNew || (moduleFiles.has(target) && (upgraded || nowModule))) queue.push(target);
			}
			let next = toPosix(relative(dirname(stagedFile), stagedPathFor(ctx, unresolved)));
			if (!next.startsWith('.')) next = `./${next}`;
			if (spec.endsWith('/') && !next.endsWith('/')) next += '/';
			if (next !== spec) {
				out += text.slice(cursor, start) + next;
				cursor = end;
			}
		}
		if (cursor > 0) writeFileSync(stagedFile, out + text.slice(cursor));
	};

	const skip = (name, p) => name === 'node_modules' || name === 'dist' || name === '.git' || p === join(dest, VENDOR_DIR);
	for (const stagedFile of listSources(dest, skip)) {
		const rel = toPosix(relative(dest, stagedFile));
		rewrite(join(pkgAbs, rel), stagedFile, { recordBare: false, runtime: !isDevPath(rel) });
	}

	while (queue.length) {
		const monorepoFile = queue.shift();
		const stagedFile = vendored.get(monorepoFile);
		mkdirSync(dirname(stagedFile), { recursive: true });
		writeFileSync(stagedFile, readFileSync(monorepoFile));
		if (moduleFiles.has(monorepoFile) && SOURCE_RE.test(monorepoFile)) {
			rewrite(monorepoFile, stagedFile, { recordBare: true, runtime: runtimeFiles.has(monorepoFile) });
		}
	}

	const addedDeps = {};
	const unresolvedDeps = [];
	if (vendored.size) {
		const pkgPath = join(dest, 'package.json');
		const pkg = existsSync(pkgPath) ? JSON.parse(readFileSync(pkgPath, 'utf8')) : null;
		if (pkg) {
			const declared = { ...pkg.peerDependencies, ...pkg.devDependencies, ...pkg.dependencies, ...pkg.optionalDependencies };
			const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
			for (const [name, use] of [...bareUses].sort(([a], [b]) => a.localeCompare(b))) {
				if (declared[name] || name === pkg.name) continue;
				const version = versionFrom(owningManifest(root, use.origin), name) || versionFrom(rootManifest, name);
				if (!version) {
					unresolvedDeps.push(name);
					continue;
				}
				const field = use.runtime ? 'dependencies' : 'devDependencies';
				pkg[field] = Object.fromEntries(Object.entries({ ...pkg[field], [name]: version }).sort(([a], [b]) => a.localeCompare(b)));
				addedDeps[name] = version;
			}
			if (runtimeFiles.size && Array.isArray(pkg.files) && !pkg.files.some((f) => /^\.?\/?vendor(\/|$)/.test(f))) {
				pkg.files.push('vendor');
			}
			writeFileSync(pkgPath, JSON.stringify(pkg, null, '\t') + '\n');
		}
		const list = [...vendored.keys()].map((f) => `- \`${toPosix(relative(root, f))}\``).sort();
		writeFileSync(
			join(dest, VENDOR_DIR, 'README.md'),
			[
				'# Vendored from three.ws',
				'',
				`These files are copied unchanged (apart from import paths) from the [three.ws monorepo](https://github.com/nirholas/three.ws)${sourceSha ? ` at \`${sourceSha.slice(0, 12)}\`` : ''}, where this package is developed. The package imports them, so they ship here to keep this repository buildable and testable on its own.`,
				'',
				'Edit them upstream, not here: the next sync from the monorepo overwrites this directory.',
				'',
				...list,
				'',
			].join('\n'),
		);
	}

	return { vendored: [...vendored.keys()].map((f) => toPosix(relative(root, f))).sort(), addedDeps, unresolvedDeps };
}

/**
 * Text shaped like a credential or a private key. The mirror sync refuses to
 * stage any file that matches, so source that only parses PEM must not spell
 * out a literal armor header.
 */
export const SECRET_SHAPES = [
	/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
	/\bgh[pousr]_[A-Za-z0-9]{30,}/,
	/\bgithub_pat_[A-Za-z0-9_]{40,}/,
	/\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/,
	/\bAKIA[0-9A-Z]{16}\b/,
];
