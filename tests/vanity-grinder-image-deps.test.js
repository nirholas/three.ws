// The vanity grinder image (workers/vanity-grinder/Dockerfile) copies repo
// source (src/solana, src/shared, api/_lib) next to the worker and installs
// ONLY workers/vanity-grinder/package.json. Any npm package that source
// imports at load time must therefore be declared there, or every task dies on
// start with ERR_MODULE_NOT_FOUND. That happened on 2026-11-28: a rebuild from
// main crashed on `cockatiel` (api/_lib/resilience.js), which the root
// package.json has and the worker's did not.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { init, parse } from 'es-module-lexer';

await init;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = path.join(ROOT, 'workers/vanity-grinder');
const ENTRY = path.join(WORKER, 'grind.mjs');
const BUILTINS = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

// Directories the Dockerfile copies into the image, read from the Dockerfile
// itself so the test follows it.
function copiedDirs() {
	const docker = readFileSync(path.join(WORKER, 'Dockerfile'), 'utf8');
	return [...docker.matchAll(/^COPY\s+(\S+)\s+\.\/\S+$/gm)]
		.map((m) => m[1])
		.filter((src) => !src.endsWith('package.json'))
		.map((src) => path.join(ROOT, src));
}

// Static imports and re-exports run when the module loads; a crash there kills
// the task before it grinds anything. The worker's own files also lazy-load
// repo modules with import('literal') on paths every production run takes
// (WRITE_DB=1 loads the inventory store), so those count too. Lazy imports
// deeper in api/_lib sit on paths the grinder never calls and are not followed.
// es-module-lexer reads the real syntax, so comments and strings that look
// like imports are not mistaken for them.
function specifiers(source, { dynamic }) {
	const [imports] = parse(source);
	return imports.filter((i) => typeof i.specifier === 'string' && (i.type === 'static' || i.type === 'reexport-star' || (dynamic && i.type === 'dynamic'))).map((i) => i.specifier);
}

const packageName = (spec) => (spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);

function resolveRelative(from, spec) {
	const base = path.resolve(path.dirname(from), spec);
	for (const candidate of [base, `${base}.js`, `${base}.mjs`, path.join(base, 'index.js')]) {
		if (existsSync(candidate) && candidate.match(/\.(m?js)$/)) return candidate;
	}
	return null;
}

function loadTimePackages() {
	const dirs = copiedDirs();
	const seen = new Set();
	const packages = new Map();
	const queue = [ENTRY];
	while (queue.length) {
		const file = queue.pop();
		if (seen.has(file)) continue;
		seen.add(file);
		const own = file.startsWith(WORKER + path.sep);
		for (const spec of specifiers(readFileSync(file, 'utf8'), { dynamic: own })) {
			if (spec.startsWith('.')) {
				const target = resolveRelative(file, spec);
				if (!target) throw new Error(`${path.relative(ROOT, file)} imports missing ${spec}`);
				if (!dirs.some((d) => target.startsWith(d + path.sep))) {
					throw new Error(`${path.relative(ROOT, file)} imports ${path.relative(ROOT, target)}, which the Dockerfile does not copy`);
				}
				queue.push(target);
			} else if (!BUILTINS.has(spec)) {
				const name = packageName(spec);
				if (!packages.has(name)) packages.set(name, path.relative(ROOT, file));
			}
		}
	}
	return { packages, files: seen.size };
}

describe('vanity grinder image dependencies', () => {
	it('walks a real import graph', () => {
		const { files } = loadTimePackages();
		expect(files).toBeGreaterThan(5);
	});

	it('declares every package the grinder imports at load time', () => {
		const pkg = JSON.parse(readFileSync(path.join(WORKER, 'package.json'), 'utf8'));
		const declared = new Set(Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies }));
		const missing = [...loadTimePackages().packages].filter(([name]) => !declared.has(name)).map(([name, file]) => `${name} (imported by ${file})`);
		expect(missing).toEqual([]);
	});
});
