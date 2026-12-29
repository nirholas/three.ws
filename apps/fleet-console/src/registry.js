/**
 * npm registry verification.
 *
 * A README that says `npm install @scope/thing` when that package was never
 * published fails its reader, and no test catches it because the mistake is in
 * prose. This looks up every package name a repository advertises (its own
 * manifest name, plus the install commands in the README) and reports the ones
 * that do not exist.
 */

import { config } from './config.js';
import { readText, requestTimeout } from './http.js';
import { indentedCode } from './markdown.js';
import { mapPool } from './pool.js';

const REGISTRY = 'https://registry.npmjs.org';

/** Packages with thousands of versions have answers of several megabytes. */
const MAX_REGISTRY_BYTES = 16 * 1024 * 1024;

/** Names looked up per README. */
const MAX_PACKAGES = 50;

/** npm allows 214 characters. The rest is room for a version. */
const MAX_WORD_LENGTH = 300;

const PACKAGE_NAME = /^(?:@[a-z0-9-*~][a-z0-9-*._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

const INSTALL = /\b(npm|yarn|pnpm|bun)\s+(?:i|install|add)\s+(\S.*)$/i;

/** What may stand before a command on a line of its own: a prompt, a list marker, sudo. */
const COMMAND_PREFIX = /^\s*(?:[$>%]\s*|[-*+]\s+|\d{1,3}[.)]\s+)?(?:sudo\s+)?(?=(?:npm|yarn|pnpm|bun)\s)/i;

/** Flags whose next word is their value, not a package. */
const VALUE_FLAGS = new Set(['--prefix', '--workspace', '--registry', '--tag', '--cache', '--omit', '--include', '--filter', '--cwd', '--dir', '-C']);

const stripVersionRange = (spec) => {
	const at = spec.indexOf('@', 1);
	return at === -1 ? spec : spec.slice(0, at);
};

/** Turn `<pre>` blocks into fenced ones. Split at the closing tag, so one that never closes stays cheap. */
const fencePre = (markdown) => {
	const parts = markdown.split(/<\/pre>/i);
	const rest = parts.pop();
	return [...parts.map((part) => part.replace(/<pre\b[^<>]{0,200}>([\s\S]*)$/i, '\n```\n$1\n```')), rest].join('\n');
};

/**
 * The parts of a README that may be commands. `code` is true for code blocks,
 * inline code and lines with a `$` prompt. Other lines that start with a package
 * manager can also be prose, as in "npm install will fetch everything".
 */
function* commandLines(markdown) {
	const text = fencePre(markdown).replace(/<\/?(?:code|kbd)\b[^<>]{0,200}>/gi, '`');
	const lines = text.split(/\r?\n/);
	const indented = indentedCode(lines);
	let fenced = false;
	for (const [index, line] of lines.entries()) {
		// A line that also closes the fence is inline code.
		if (/^\s*(?:```|~~~)[^`]*$/.test(line)) {
			fenced = !fenced;
			continue;
		}
		if (fenced || indented[index]) {
			yield { text: line.replaceAll('`', ' '), code: true };
			continue;
		}
		if (COMMAND_PREFIX.test(line)) yield { text: line.replaceAll('`', ' '), code: /^\s*\$/.test(line) };
		for (const [, code] of line.matchAll(/`([^`]+)`/g)) yield { text: code, code: true };
	}
}

/**
 * Package names a README tells the reader to install.
 * @returns {string[]}
 */
export function advertisedPackages(markdown) {
	const names = new Set();
	for (const { text, code } of commandLines(String(markdown || ''))) {
		// Stop at a comment, then look at each command of a chain on its own.
		for (const command of text.replace(/(^|\s)(?:#|\/\/).*$/, '').split(/[;|&<>]/)) {
			const match = command.match(INSTALL);
			if (!match) continue;
			const manager = match[1].toLowerCase();
			const words = match[2].split(/\s+/);
			const found = [];
			for (let index = 0; index < words.length; index++) {
				if (words[index].length > MAX_WORD_LENGTH) continue;
				const raw = words[index].replace(/^["'(]+|["'),.]+$/g, '');
				// npm's -w names a workspace. In pnpm it stands alone.
				if (VALUE_FLAGS.has(raw) || (raw === '-w' && manager === 'npm')) {
					index += 1;
					continue;
				}
				if (!raw || raw.startsWith('-')) continue;
				// Local paths, tarballs and git specifiers are not registry lookups.
				if (raw.includes('/') && !raw.startsWith('@')) continue;
				if (raw.startsWith('.') || raw.includes(':') || raw.endsWith('.tgz')) continue;
				const name = stripVersionRange(raw);
				// A bare number on an install line is a port or a count, never a package.
				if (/^\d+$/.test(name)) continue;
				found.push(name);
			}
			// Outside code, more than one word is a sentence.
			if (!code && found.length > 1) continue;
			for (const name of found) if (PACKAGE_NAME.test(name)) names.add(name);
		}
	}
	return [...names];
}

const cache = new Map();

/** Forget earlier answers. Each scan starts here, so a newly published package is noticed. */
export const clearPackageCache = () => cache.clear();

/**
 * Look one package up in the registry. A lookup that failed has `error` set,
 * and says nothing about whether the package exists.
 * @returns {Promise<{name:string, published:boolean, latest:string, deprecated:boolean, error:string}>}
 */
export async function lookupPackage(name) {
	if (cache.has(name)) return cache.get(name);
	const result = { name, published: false, latest: '', deprecated: false, error: '' };
	try {
		const res = await fetch(`${REGISTRY}/${name.replace('/', '%2F')}`, {
			headers: { accept: 'application/vnd.npm.install-v1+json', 'user-agent': config.userAgent },
			signal: requestTimeout()
		});
		if (res.ok) {
			const body = JSON.parse(await readText(res, MAX_REGISTRY_BYTES));
			result.latest = body?.['dist-tags']?.latest || '';
			result.published = Boolean(result.latest);
			result.deprecated = Boolean(body?.versions?.[result.latest]?.deprecated);
		} else if (res.status !== 404) {
			throw new Error(`registry responded ${res.status}`);
		}
		cache.set(name, result);
	} catch (error) {
		result.error = String(error?.message || error).slice(0, 160);
	}
	return result;
}

/**
 * Check every package a repository tells people to install, its own and those
 * of others: a reader is stuck either way when one does not exist.
 *
 * @param {object} input
 * @param {object|null} input.manifest parsed package.json
 * @param {string} input.readme
 * @returns {Promise<{checked:{name:string,published:boolean,latest:string,deprecated:boolean,role:string,error:string}[], missing:string[], ownPackage:object|null}>}
 */
export async function verifyPackages({ manifest, readme }) {
	const names = new Map();
	const own = manifest && !manifest.private && typeof manifest.name === 'string' && PACKAGE_NAME.test(manifest.name) ? manifest.name : '';
	if (own) names.set(own, 'manifest');
	for (const name of advertisedPackages(readme)) {
		if (names.size >= MAX_PACKAGES) break;
		if (!names.has(name)) names.set(name, 'readme');
	}

	const checked = await mapPool([...names], 5, async ([name, role]) => ({ ...(await lookupPackage(name)), role }));

	return {
		checked,
		missing: checked.filter((entry) => !entry.published && !entry.error).map((entry) => entry.name),
		ownPackage: own ? checked.find((entry) => entry.name === own) || null : null
	};
}

export const __testables = { stripVersionRange, PACKAGE_NAME };
