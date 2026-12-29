/**
 * Pull the URLs a repository claims out of its own README and manifest.
 *
 * The distinction that matters here is between a *deployment claim* and an
 * ordinary outbound link. A README that links to a specification is not
 * promising that link is its own running service; a README with a "Live demo"
 * button is.
 *
 * READMEs are untrusted input. Every pattern below has bounded repeats, or
 * classes that cannot run past the next opening bracket, so a crafted file
 * cannot make matching take quadratic time.
 */

import { isPublicAddress, literalAddress } from './address.js';
import { indentedCode } from './markdown.js';

/** Hosts that are never a deployment and never worth link-checking. */
const IGNORED_HOSTS = new Set([
	'github.com',
	'www.github.com',
	'gist.github.com',
	'raw.githubusercontent.com',
	'user-images.githubusercontent.com',
	'avatars.githubusercontent.com',
	'objects.githubusercontent.com',
	'camo.githubusercontent.com',
	'shields.io',
	'img.shields.io',
	'badge.fury.io',
	'badgen.net',
	'codecov.io',
	'app.codecov.io',
	'npmjs.com',
	'www.npmjs.com',
	'registry.npmjs.org',
	'pypi.org',
	'crates.io',
	'opensource.org',
	'choosealicense.com',
	'spdx.org',
	'twitter.com',
	'x.com',
	'discord.gg',
	'discord.com',
	't.me',
	'linkedin.com',
	'www.linkedin.com'
]);

/** Names that never lead to a public site: local ones, and those reserved for documentation (RFC 2606). */
const NON_PUBLIC_NAME = /(^|\.)(localhost|local|internal|test|example|invalid|example\.(com|net|org))$/;

/** Hosts that only ever appear because something was deployed there. */
const DEPLOYMENT_HOST_SUFFIXES = [
	'.run.app',
	'.pages.dev',
	'.workers.dev',
	'.vercel.app',
	'.netlify.app',
	'.github.io',
	'.fly.dev',
	'.onrender.com',
	'.herokuapp.com',
	'.railway.app',
	'.streamlit.app',
	'.hf.space',
	'.surge.sh',
	'.appspot.com',
	'.web.app',
	'.firebaseapp.com'
];

/**
 * Link text that promises the link is a running thing. A bare "live" is not
 * enough: it would match a link to somebody else's "live-build" manual.
 */
const LIVE_LABEL = /(live\s+(demo|site|app|version|instance|url)|\bdemo\b|try\s*it|playground|deployed\s+at|hosted\s+at|open\s+the\s+app|docs?\s+site|\bwebsite\b|\bhomepage\b|\bdashboard\b|\bpreview\b)/i;

const MAX_URL_LENGTH = 2048;

const count = (text, char) => text.split(char).length - 1;

/**
 * Drop the punctuation, emphasis markers and code fences Markdown leaves glued
 * to the end of a URL. A closing bracket stays when the URL opened it, as in
 * `/wiki/Rust_(programming_language)`.
 */
const trimTrailing = (value) => {
	let end = value.length;
	let unmatched = count(value, ')') - count(value, '(');
	for (; end > 0; end--) {
		const char = value[end - 1];
		if (!').,;:\'"]}>`*_~'.includes(char)) break;
		if (char === ')' && unmatched-- <= 0) break;
	}
	return value.slice(0, end);
};

const normalise = (raw) => {
	let value = String(raw || '').trim();
	if (!value || value.length > MAX_URL_LENGTH) return '';
	value = trimTrailing(value);
	if (value.startsWith('www.')) value = `https://${value}`;
	if (!/^https?:\/\//i.test(value)) return '';
	// A glob or a template placeholder is documentation, not an address.
	if (/[*{}<>\s]|\$\{/.test(value)) return '';
	try {
		const url = new URL(value);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
		url.hash = '';
		url.username = '';
		url.password = '';
		return url.toString();
	} catch {
		return '';
	}
};

const hostOf = (url) => {
	try {
		return new URL(url).hostname.toLowerCase();
	} catch {
		return '';
	}
};

export const isIgnoredHost = (url) => {
	const host = hostOf(url).replace(/\.$/, '');
	if (!host) return true;
	if (IGNORED_HOSTS.has(host) || NON_PUBLIC_NAME.test(host)) return true;
	const address = literalAddress(host);
	return Boolean(address) && !isPublicAddress(address);
};

const looksLikeDeploymentHost = (url) => {
	const host = hostOf(url);
	return DEPLOYMENT_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
};

/** Remove `<pre>` blocks. Split at the closing tag, because a pattern for the pair is slow when it is missing. */
const stripPre = (markdown) => {
	const parts = markdown.split(/<\/pre>/i);
	const rest = parts.pop();
	return [...parts.map((part) => part.replace(/<pre\b[\s\S]*$/i, '')), rest].join('\n');
};

/** Strip code blocks so a curl example is not read as a deployment claim. */
const stripCode = (markdown) => {
	const lines = stripPre(markdown.replace(/```[\s\S]*?```/g, '\n').replace(/^[ \t]*~~~[\s\S]*?^[ \t]*~~~/gm, '\n')).split(/\r?\n/);
	const code = indentedCode(lines);
	return lines.filter((line, index) => !code[index]).join('\n');
};

/** Replace images with their alt text, so a linked screenshot becomes a plain link. */
const unwrapImages = (markdown) => markdown.replace(/!\[([^[\]]{0,500})\]\([^()]{0,2500}\)/g, '$1');

const MARKDOWN_LINK = /\[([^[\]]{0,500})\]\(\s{0,20}<?((?:[^()\s<>]|\([^()\s<>]{0,500}\)){1,2048})>?(?:\s[^\n]{0,300}?)?\)/g;
const REFERENCE = /^ {0,3}\[[^[\]\n]{1,300}\]:[ \t]{0,20}<?(\S{1,2048})/gm;
const HTML_ANCHOR = /<a\b([^<>]{0,4096})>/gi;
const HREF = /\bhref=["']([^"'<>]{1,2048})["']/i;
const MAX_ANCHOR_TEXT = 2000;
const BARE_URL = /(?<![("<\]])\bhttps?:\/\/(?:[^\s<>"'()\]]|\([^\s<>"'()\]]{0,500}\)){1,2048}/g;

/**
 * @returns {{ url: string, label: string, source: string }[]} unique links in document order.
 */
export function extractReadmeLinks(markdown) {
	const text = unwrapImages(stripCode(String(markdown || '')));
	const seen = new Set();
	const out = [];

	const push = (rawUrl, label, source) => {
		const url = normalise(rawUrl);
		if (!url || seen.has(url)) return;
		seen.add(url);
		out.push({ url, label: String(label || '').replace(/[*`_]/g, '').trim(), source });
	};

	for (const match of text.matchAll(MARKDOWN_LINK)) push(match[2], match[1], 'markdown');
	for (const match of text.matchAll(REFERENCE)) push(match[1], '', 'reference');
	// READMEs use HTML anchors for centred hero buttons.
	for (const match of text.matchAll(HTML_ANCHOR)) {
		const href = match[1].match(HREF);
		if (!href) continue;
		const start = match.index + match[0].length;
		const inner = text.slice(start, start + MAX_ANCHOR_TEXT + 4);
		const end = inner.search(/<\/a>/i);
		if (end !== -1) push(href[1], inner.slice(0, end).replace(/<[^<>]*>/g, ' '), 'html');
	}
	for (const match of text.matchAll(BARE_URL)) push(match[0], '', 'bare');

	return out.filter((link) => !isIgnoredHost(link.url));
}

const originOf = (url) => {
	try {
		return new URL(url).origin;
	} catch {
		return '';
	}
};

/**
 * Decide which URLs this repository is promising are live.
 *
 * Claims are grouped by origin, because "is the deployment up?" is a question
 * about a site, not about every page a README happens to link on it. The
 * homepage fields and the Pages URL always come first, then the shortest README
 * links on the same origin, which catches a host that serves its landing page
 * and 404s everything else.
 *
 * @param {object} input
 * @param {string} input.repoName
 * @param {string} input.homepage repo.homepage from the GitHub record
 * @param {string} input.pagesUrl published GitHub Pages URL, when enabled
 * @param {string} input.manifestHomepage package.json "homepage"
 * @param {{url:string,label:string,source:string}[]} input.links extracted README links
 * @param {number} [input.perOrigin] paths probed per origin
 * @param {number} [input.maxCandidates] hard cap across all origins
 * @returns {{ url: string, why: string }[]}
 */
export function deploymentCandidates({ repoName, homepage, pagesUrl, manifestHomepage, links, perOrigin = 3, maxCandidates = 8 }) {
	const claims = new Map();
	const add = (raw, why, declared = false) => {
		const url = normalise(raw);
		if (!url || isIgnoredHost(url)) return;
		if (!claims.has(url)) claims.set(url, { url, why, declared });
	};

	add(homepage, 'repository homepage field', true);
	add(pagesUrl, 'GitHub Pages', true);
	add(manifestHomepage, 'package.json homepage', true);

	const slug = String(repoName || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
	const ownHosts = new Set([homepage, manifestHomepage, pagesUrl].map(hostOf).filter(Boolean));

	for (const link of links) {
		const host = hostOf(link.url);
		if (looksLikeDeploymentHost(link.url)) {
			add(link.url, 'known hosting provider');
			continue;
		}
		const nameMatch = slug.length >= 4 && host.replace(/[^a-z0-9]+/g, '').includes(slug);
		if (nameMatch) {
			add(link.url, 'host matches the repository name');
			continue;
		}
		// A "live demo" label only counts on a host this repository already owns.
		// Otherwise an outage on somebody else's site is blamed on this repository.
		if (LIVE_LABEL.test(link.label) && (ownHosts.has(host) || ownHosts.size === 0)) {
			add(link.url, `linked as "${link.label.slice(0, 40)}"`);
		}
	}

	// The origin root is never added when nobody claimed it: on a project Pages
	// site it belongs to a different repository.
	const byOrigin = new Map();
	for (const claim of claims.values()) {
		const origin = originOf(claim.url);
		if (!origin) continue;
		if (!byOrigin.has(origin)) byOrigin.set(origin, []);
		byOrigin.get(origin).push(claim);
	}

	const out = [];
	for (const group of byOrigin.values()) {
		const ordered = [...group].sort((a, b) => b.declared - a.declared || a.url.length - b.url.length || a.url.localeCompare(b.url));
		out.push(...ordered.slice(0, perOrigin));
		if (out.length >= maxCandidates) break;
	}
	return out.slice(0, maxCandidates).map(({ url, why }) => ({ url, why }));
}
