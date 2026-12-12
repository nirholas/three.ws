// Markdown content negotiation for pages.
// ---------------------------------------------------------------------------
// An AI agent reading three.ws asks for `Accept: text/markdown` and should get
// the page as Markdown, not 200 KB of HTML it has to strip itself. Every page
// URL therefore has two representations, chosen by the Accept header:
//
//   Accept: text/html (browsers, the default)  → the HTML page, unchanged
//   Accept: text/markdown                      → the same page as Markdown
//
// Both carry `Vary: Accept`, so no shared cache hands one client the other's
// representation. Only HTML pages vary: assets keep a single representation,
// so the edge cache for JS, images and GLBs is not split by Accept.
//
// The Markdown is the page's own content (its <main>, or <body> without the
// site chrome), converted with Turndown, under a front-matter block naming the
// title, description and canonical URL, and followed by pointers to the
// machine-readable indexes. Shared-shell docs pages answer with the Markdown
// article the shell renders, which is the source itself.
//
// A miss asked for as Markdown gets a Markdown 404 with the same pointers, so
// an agent that guessed a URL learns where to look instead of parsing an HTML
// error page.

import TurndownService from 'turndown';
import { parse } from 'node-html-parser';
import { setBounded, touchBounded } from './bounded-cache.mjs';

export const MARKDOWN_CONTENT_TYPE = 'text/markdown; charset=utf-8';

const MARKDOWN_TYPES = new Set(['text/markdown', 'text/x-markdown']);

// Where an agent goes next. Every one of these is a real route on three.ws.
const AGENT_POINTERS = [
	['llms.txt (curated index of every page and machine-readable entry point)', '/llms.txt'],
	['Sitemap', '/sitemap.xml'],
	['Docs', '/docs'],
	['HTTP API (OpenAPI)', '/openapi.json'],
	['MCP servers', '/.well-known/mcp.json'],
];

/**
 * Does this Accept header prefer Markdown over HTML?
 *
 * Markdown wins when the client names it with a non-zero quality at least as
 * high as the quality it gives HTML. A browser's Accept never names Markdown,
 * so browsers always get HTML. Wildcards (`*\/*`, `text/*`) count toward HTML
 * only: Markdown is served only to a client that asked for it by name.
 *
 * @param {string|undefined} accept the raw Accept header
 * @returns {boolean}
 */
export function prefersMarkdown(accept) {
	if (!accept || typeof accept !== 'string') return false;
	let markdownQ = 0;
	let htmlQ = 0;
	let wildcardQ = 0;
	for (const part of accept.split(',')) {
		const [rawType, ...params] = part.split(';');
		const type = rawType.trim().toLowerCase();
		if (!type) continue;
		let q = 1;
		for (const param of params) {
			const [k, v] = param.split('=');
			if (k.trim().toLowerCase() === 'q') {
				const n = Number.parseFloat(v);
				q = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0;
			}
		}
		if (MARKDOWN_TYPES.has(type)) markdownQ = Math.max(markdownQ, q);
		else if (type === 'text/html' || type === 'application/xhtml+xml') htmlQ = Math.max(htmlQ, q);
		else if (type === '*/*' || type === 'text/*') wildcardQ = Math.max(wildcardQ, q);
	}
	if (markdownQ === 0) return false;
	// An explicit text/html entry outranks a wildcard for the HTML side.
	const htmlSide = htmlQ > 0 ? htmlQ : wildcardQ;
	return markdownQ >= htmlSide;
}

/**
 * Add Accept to a header bag's Vary without dropping what a route already set.
 * Header bags here are plain objects with route-table casing, so the existing
 * key is matched case-insensitively.
 *
 * @param {Record<string, string>} headers
 * @returns {Record<string, string>} the same bag
 */
export function varyOnAccept(headers) {
	const key = Object.keys(headers).find((k) => k.toLowerCase() === 'vary');
	if (!key) {
		headers.Vary = 'Accept';
		return headers;
	}
	const fields = String(headers[key])
		.split(',')
		.map((f) => f.trim())
		.filter(Boolean);
	if (!fields.some((f) => f === '*' || f.toLowerCase() === 'accept')) fields.push('Accept');
	headers[key] = fields.join(', ');
	return headers;
}

// Elements that are chrome, behaviour or decoration rather than page content.
const STRIP_SELECTORS = [
	'script',
	'style',
	'noscript',
	'template',
	'svg',
	'canvas',
	'iframe',
	'video',
	'audio',
	'object',
	'embed',
	'dialog',
	'form',
	'button',
	'input',
	'select',
	'textarea',
	'nav',
	'footer',
	'[role="navigation"]',
	'[role="contentinfo"]',
	'[aria-hidden="true"]',
	'[hidden]',
	'.skip-link',
];

let turndown = null;

function converter() {
	if (turndown) return turndown;
	turndown = new TurndownService({
		headingStyle: 'atx',
		codeBlockStyle: 'fenced',
		bulletListMarker: '-',
		emDelimiter: '_',
	});
	// A link with no text (an icon button) is noise in Markdown.
	turndown.addRule('dropEmptyLinks', {
		filter: (node) => node.nodeName === 'A' && !node.textContent.trim(),
		replacement: () => '',
	});
	// A card link wraps headings and paragraphs; Markdown links hold inline
	// text only, so wrapping blocks in [..](..) yields broken syntax. Emit the
	// card's content, then the link on its own line.
	turndown.addRule('blockLinks', {
		filter: (node) => node.nodeName === 'A' && !!node.querySelector('h1,h2,h3,h4,h5,h6,p,div,ul,ol,section,article'),
		replacement: (content, node) => {
			const href = node.getAttribute('href');
			const body = content.trim();
			return href ? `\n\n${body}\n\n[Open →](${href})\n\n` : `\n\n${body}\n\n`;
		},
	});
	// A display heading broken with <br> must stay one Markdown heading line.
	turndown.addRule('singleLineHeadings', {
		filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
		replacement: (content, node) => {
			const level = Number(node.nodeName.charAt(1));
			const text = content.replace(/\s*\n+\s*/g, ' ').trim();
			return text ? `\n\n${'#'.repeat(level)} ${text}\n\n` : '';
		},
	});
	// Images: keep the ones that say what they are; decorative ones go.
	turndown.addRule('altOnlyImages', {
		filter: 'img',
		replacement: (_content, node) => {
			const alt = (node.getAttribute('alt') || '').trim();
			const src = node.getAttribute('src') || '';
			if (!alt || !src || src.startsWith('data:')) return '';
			return `![${alt.replace(/[[\]]/g, '')}](${src})`;
		},
	});
	return turndown;
}

function absolutize(value, base) {
	if (!value) return value;
	const v = value.trim();
	if (v.startsWith('#') || /^(?:mailto|tel|javascript|data):/i.test(v)) return v;
	try {
		return new URL(v, base).href;
	} catch {
		return v;
	}
}

function metaContent(root, selector) {
	const el = root.querySelector(selector);
	const v = el?.getAttribute('content');
	return v ? v.replace(/\s+/g, ' ').trim() : '';
}

function yamlString(s) {
	// JSON string syntax is valid YAML and escapes everything that needs it.
	return JSON.stringify(s);
}

function pointersBlock(origin) {
	return AGENT_POINTERS.map(([label, href]) => `- [${label}](${origin}${href})`).join('\n');
}

function tidy(markdown) {
	return markdown
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

/**
 * Convert a page's HTML to Markdown for an agent.
 *
 * @param {string} html the page as it would be served
 * @param {{ url: string, origin: string }} opts the page's canonical URL and the site origin
 * @returns {string} the Markdown document
 */
export function htmlToMarkdown(html, { url, origin }) {
	const root = parse(html, { comment: false, blockTextElements: { script: false, style: false, noscript: false, pre: true } });
	const title = (root.querySelector('title')?.text || metaContent(root, 'meta[property="og:title"]')).replace(/\s+/g, ' ').trim();
	const description =
		metaContent(root, 'meta[name="description"]') || metaContent(root, 'meta[property="og:description"]');
	const canonical = root.querySelector('link[rel="canonical"]')?.getAttribute('href') || url;

	const body = root.querySelector('main') || root.querySelector('[role="main"]') || root.querySelector('body') || root;
	for (const selector of STRIP_SELECTORS) {
		for (const el of body.querySelectorAll(selector)) el.remove();
	}
	// A page's own <header> is often its hero (the h1 lives there); the site
	// header outside <main> is chrome. Drop only the latter.
	if (body.tagName === 'BODY') {
		for (const el of body.querySelectorAll('header')) {
			if (!el.closest('main') && !el.querySelector('h1')) el.remove();
		}
	}
	for (const a of body.querySelectorAll('a[href]')) a.setAttribute('href', absolutize(a.getAttribute('href'), canonical));
	for (const img of body.querySelectorAll('img[src]')) img.setAttribute('src', absolutize(img.getAttribute('src'), canonical));

	let content = tidy(converter().turndown(body.innerHTML));
	const hasH1 = /^# /m.test(content);
	const heading = hasH1 ? '' : `# ${title || canonical}\n\n${description ? `${description}\n\n` : ''}`;

	const front = ['---', `title: ${yamlString(title)}`];
	if (description) front.push(`description: ${yamlString(description)}`);
	front.push(`url: ${yamlString(canonical)}`, '---');

	if (!content) {
		content = `This page renders its content in the browser. Open ${canonical} in a browser, or use the machine-readable indexes below.`;
	}

	return `${front.join('\n')}\n\n${heading}${content}\n\n---\n\n## For agents\n\n${pointersBlock(origin)}\n`;
}

/**
 * The Markdown body for a 404 asked for as Markdown.
 *
 * @param {string} pathname the path that matched nothing
 * @param {string} origin the site origin
 * @returns {string}
 */
export function notFoundMarkdown(pathname, origin) {
	const shown = String(pathname).replace(/[`\r\n]/g, '').slice(0, 300);
	return [
		'---',
		'title: "404: page not found"',
		'status: 404',
		'---',
		'',
		'# 404: page not found',
		'',
		`There is no page at \`${shown}\` on three.ws. The URL may be mistyped, or the page may have moved.`,
		'',
		'Find what you were looking for here:',
		'',
		`- [Home](${origin}/)`,
		pointersBlock(origin),
		'',
	].join('\n');
}

/**
 * Memoizes page conversions per source, so a static page is converted once per
 * deploy rather than once per request. Keyed by the caller's stamp (file size
 * and mtime for static files): a rebuilt file is a new key.
 */
export function createMarkdownCache(max = 500) {
	const cache = new Map();
	return {
		get(key) {
			return touchBounded(cache, key);
		},
		set(key, value) {
			return setBounded(cache, key, value, max);
		},
	};
}
