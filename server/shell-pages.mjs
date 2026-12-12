// Existence checks for shared-shell pages (/docs/*, /tutorials/*).
// ---------------------------------------------------------------------------
// Those two surfaces rewrite EVERY slug under them to a single HTML shell, so
// the route table alone cannot tell a real page from a typo: /docs/anything
// answered 200 with the shell, which then rendered a bare "Page not found."
// line and no way back into the product. A soft 404 like that gets indexed as
// a live page, and a reader who mistypes a doc URL hits a dead end.
//
// Both shells render one markdown article fetched from dist/docs, so that file
// IS the page's existence test:
//
//   /docs/agent-runtime                    → dist/docs/agent-runtime.md
//   /docs/agent-abilities/chapters/02-motion → dist/docs/agent-abilities/chapters/02-motion.md
//   /tutorials/text-to-3d                  → dist/docs/tutorials/text-to-3d.md
//
// server/index.mjs consults this before serving a shell, so a slug with no
// article falls through to the designed /404.html with a real 404 status.

import { statSync } from 'node:fs';
import path from 'node:path';

// Rewrite dest → { request-path prefix the shell answers for, article root
// under dist/ }. Keyed on the dest rather than the request path so routes that
// resolve elsewhere before reaching the shell (/docs/world, /docs/walk/*,
// /docs/widgets) are never touched by this check.
const SHELLS = new Map([
	['/docs/index.html', { prefix: '/docs/', articles: 'docs' }],
	['/tutorial.html', { prefix: '/tutorials/', articles: 'docs/tutorials' }],
]);

// What a doc slug may look like: path segments of letters, digits, `-` and `_`
// (dist/docs holds both `agent-runtime` and `pumpfun-program/docs/CPI_README`).
// A dot is deliberately excluded, so `..` traversal and `foo.md` can never
// reach the filesystem probe below.
const ARTICLE_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*(\/[A-Za-z0-9][A-Za-z0-9_-]*)*$/;

// Resolve a shared-shell request to its article.
//   null              not a shell request, or the shell's own index page
//   { file: null }    a shell request with no article behind it
//   { file }          the article that request renders
function resolveShellArticle(distRoot, dest, pathname) {
	const shell = SHELLS.get(dest);
	if (!shell || !pathname.startsWith(shell.prefix)) return null;

	let slug;
	try {
		slug = decodeURIComponent(pathname.slice(shell.prefix.length));
	} catch {
		return { file: null }; // malformed encoding can never name an article
	}
	slug = slug.replace(/\/+$/, '');
	if (!slug) return null; // the shell's own index page
	if (!ARTICLE_SLUG.test(slug)) return { file: null };

	const articleRoot = path.join(distRoot, ...shell.articles.split('/'));
	const file = path.join(articleRoot, `${slug}.md`);
	if (!file.startsWith(articleRoot + path.sep)) return { file: null }; // defense in depth
	try {
		return { file: statSync(file).isFile() ? file : null };
	} catch {
		return { file: null };
	}
}

/**
 * Is this request a shared-shell page whose article does not exist?
 *
 * @param {string} distRoot absolute path to the built dist/ directory
 * @param {string} dest the path the route table rewrote to (e.g. /docs/index.html)
 * @param {string} pathname the ORIGINAL request path (e.g. /docs/agent-runtime)
 * @returns {boolean} true only for a shell page that has no article behind it
 */
export function isMissingShellPage(distRoot, dest, pathname) {
	const hit = resolveShellArticle(distRoot, dest, pathname);
	return hit !== null && hit.file === null;
}

/**
 * The Markdown article a shared-shell page renders, for answering a request
 * that asked for Markdown with the source itself rather than a conversion of
 * the empty shell.
 *
 * @param {string} distRoot absolute path to the built dist/ directory
 * @param {string} dest the path the route table rewrote to (e.g. /docs/index.html)
 * @param {string} pathname the ORIGINAL request path (e.g. /docs/agent-runtime)
 * @returns {string|null} absolute path of the article, or null
 */
export function shellArticleFile(distRoot, dest, pathname) {
	return resolveShellArticle(distRoot, dest, pathname)?.file ?? null;
}
