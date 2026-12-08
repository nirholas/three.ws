// Pre-publish checks for scripts/publish-packages.mjs, kept apart from the
// script so they can be tested against a throwaway package directory.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/**
 * True when npm's own publish hooks build the package before packing it:
 * prepublishOnly or prepack runs the build script, a build file, or tsc.
 */
export function buildsAtPublish(pkg) {
	const hook = [pkg.scripts?.prepublishOnly, pkg.scripts?.prepack].filter(Boolean).join(' && ');
	return /\bnpm run build\b|\bnode\s+\S*build\S*\.m?js\b|\btsc\b|\b(tsup|vite build|rollup|esbuild)\b/.test(hook);
}

function globToRegExp(glob) {
	const body = glob
		.replace(/[.+^${}()|[\]\\]/g, '\\$&')
		.replace(/\*\*\/?/g, '\0')
		.replace(/\*/g, '[^/]*')
		.replace(/\?/g, '[^/]')
		.replace(/\0/g, '.*');
	return new RegExp(`^${body}(/.*)?$`);
}

const clean = (p) => p.replace(/^\.\//, '').replace(/^\//, '').replace(/\/$/, '');

// npm packs these at the package root whatever `files` or the ignore files say
// (measured with npm 11 `npm pack --dry-run`). `main` is NOT among them.
const ALWAYS_PACKED = /^(package\.json|readme(\.[^/]*)?|licen[cs]e(\.[^/]*)?)$/i;

/** A package's bin targets: `bin` may be one path string or a name-to-path map. */
const binTargets = (pkg) => (typeof pkg.bin === 'string' ? [pkg.bin] : Object.values(pkg.bin || {}));

/**
 * Why npm would leave `target` out of the tarball, or null when it ships.
 * With a `files` list only what it names ships; without one npm falls back to
 * .npmignore, or to .gitignore when there is no .npmignore.
 */
function tarballExclusion(dir, pkg, target) {
	const path = clean(target).replace(/\*/g, 'x');
	if (ALWAYS_PACKED.test(path) || binTargets(pkg).some((b) => clean(b) === clean(target))) return null;
	if (Array.isArray(pkg.files)) {
		const included = pkg.files.filter((f) => !f.startsWith('!')).some((f) => globToRegExp(clean(f)).test(path));
		return included ? null : 'not in files';
	}
	if (existsSync(resolve(dir, '.npmignore')) || !existsSync(resolve(dir, '.gitignore'))) return null;
	const ignored = readFileSync(resolve(dir, '.gitignore'), 'utf8')
		.split('\n')
		.map((l) => l.trim())
		.filter((l) => l && !l.startsWith('#') && !l.startsWith('!'))
		.some((pattern) => {
			const re = globToRegExp(clean(pattern));
			const parts = path.split('/');
			return parts.some((_, i) => re.test(parts.slice(i).join('/')) && (pattern.includes('/') ? i === 0 : true));
		});
	return ignored ? 'gitignored, and no files list' : null;
}

/** A subpath pattern target (`./src/*`) resolves when the folder it maps into has a file. */
function patternResolves(dir, target) {
	const folder = resolve(dir, dirname(target.slice(0, target.indexOf('*') + 1)));
	const [prefix, suffix] = target.slice(target.lastIndexOf('/') + 1).split('*');
	if (!existsSync(folder)) return false;
	return readdirSync(folder).some((f) => f.startsWith(prefix) && f.endsWith(suffix));
}

/**
 * Reasons this package would publish something broken.
 *
 * npm accepts a tarball with a dangling `main`, a scoped package with no
 * `publishConfig.access` (which publishes restricted and 402s on a free plan),
 * or a bin whose file is excluded by `files[]`. Each of those is only visible
 * to whoever installs it next, so catch them here. An entry point the
 * package's prepublishOnly/prepack build writes is not missing: npm runs that
 * hook before it packs, and publish-packages.mjs installs the package's own
 * dependencies first so the build can run.
 */
export function preflight(dir, pkg) {
	const problems = [];
	if (pkg.name?.startsWith('@') && pkg.publishConfig?.access !== 'public') {
		problems.push('scoped package without publishConfig.access "public"');
	}
	if (!pkg.description) problems.push('no description');
	if (!pkg.license) problems.push('no license field');
	if (!existsSync(resolve(dir, 'README.md'))) problems.push('no README.md');
	if (!existsSync(resolve(dir, 'LICENSE'))) problems.push('no LICENSE file');

	const targets = new Set([pkg.main, pkg.module, pkg.types].filter(Boolean));
	const walk = (node) => {
		if (typeof node === 'string') targets.add(node);
		else if (node && typeof node === 'object') Object.values(node).forEach(walk);
	};
	walk(pkg.exports);
	binTargets(pkg).forEach((b) => targets.add(b));
	const built = buildsAtPublish(pkg);
	for (const target of targets) {
		if (typeof target !== 'string' || !target.startsWith('.')) continue;
		const present = target.includes('*') ? patternResolves(dir, target) : existsSync(resolve(dir, target));
		if (!present && !built) problems.push(`entry point missing on disk: ${target}`);
		else {
			const excluded = tarballExclusion(dir, pkg, target);
			if (excluded) problems.push(`entry point ${target} is left out of the tarball (${excluded})`);
		}
	}
	for (const [name, spec] of Object.entries(pkg.dependencies || {})) {
		if (/^(workspace|file|link):/.test(String(spec))) {
			problems.push(`dependency ${name}@${spec} does not resolve from npm`);
		}
	}
	return problems;
}
