// Server-side documentation search for the MCP `search_docs` tool.
//
// One index, one ranking. The browser palette and the docs site search
// public/docs-search.js against public/docs-search-index.json, which
// scripts/build-docs-search-index.mjs writes from docs/**/*.md. This module loads
// that same artifact into that same engine, so an agent asking "how do I fund an
// agent wallet" gets exactly the sections a person typing it into the docs
// search gets.
//
// Where the index comes from, in order:
//   1. dist/docs-search-index.json  (the production build output)
//   2. public/docs-search-index.json (a dev checkout after `npm run build:docs-search`)
//   3. built in memory from docs/ with the same builder (a container whose build
//      step did not emit the file still answers, just with a one-time ~second
//      warm-up).
// The index is loaded once per process and shared by every request.
//
// The index stores headings and one line per document, not section text. A
// result's snippet is therefore read from the markdown file at query time, using
// the builder's own splitSections(), so the excerpt is the start of the section
// that matched rather than the top of the page.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOCS_DIR = join(ROOT, 'docs');
const INDEX_FILES = [join(ROOT, 'dist', 'docs-search-index.json'), join(ROOT, 'public', 'docs-search-index.json')];

export const SNIPPET_CHARS = 280;
export const MAX_RESULTS = 10;

let enginePromise = null;
const sectionCache = new Map();

async function loadEngine() {
	await import('../../public/docs-search.js');
	const engine = globalThis.twsDocsSearch;
	for (const file of INDEX_FILES) {
		if (!existsSync(file)) continue;
		try {
			engine.load(JSON.parse(readFileSync(file, 'utf8')));
			return engine;
		} catch {
			// A half-written or corrupt file falls through to the next source.
		}
	}
	const { buildIndex } = await import('../../scripts/build-docs-search-index.mjs');
	engine.load(buildIndex(DOCS_DIR));
	return engine;
}

/** The ready engine, loaded once. A failed load is not remembered. */
export function getEngine() {
	if (!enginePromise) {
		enginePromise = loadEngine().catch((err) => {
			enginePromise = null;
			throw err;
		});
	}
	return enginePromise;
}

async function sectionsOf(slug) {
	if (sectionCache.has(slug)) return sectionCache.get(slug);
	const file = resolve(DOCS_DIR, `${slug}.md`);
	let parsed = null;
	// The slug comes from our own index, but a path check costs nothing.
	if (file.startsWith(DOCS_DIR + sep) && existsSync(file)) {
		const { splitSections } = await import('../../scripts/build-docs-search-index.mjs');
		parsed = splitSections(readFileSync(file, 'utf8'), slug).sections;
	}
	if (sectionCache.size > 400) sectionCache.clear();
	sectionCache.set(slug, parsed);
	return parsed;
}

function excerpt(text, max) {
	if (text.length <= max) return text;
	const cut = text.slice(0, max);
	const at = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf(' '));
	return `${cut.slice(0, at > max * 0.6 ? at : max).trim()}...`;
}

// Internal reports answer no reader's "how do I": dated runs, sweeps, evals and
// audits, written for the team that ran them. Newcomer tests (2026-12-20) got an
// AEO run report as the second answer to "account limits on the free tier".
// They stay on the website and out of every search_docs answer.
const INTERNAL_REPORT_DIRS = /^(?:aeo|audit|evals|compliance|ibm-meetup-3|mobile-launch|nvidia\/evals|nvidia\/builds)\//;
const INTERNAL_REPORT_PATH = /(?:^|\/)reports?\/|(?:^|[-/])\d{4}-\d{2}(?:-\d{2})?(?:[-/]|$)/;

/** Is this doc slug an internal report rather than documentation? */
export function isInternalReport(slug) {
	const s = String(slug || '');
	return INTERNAL_REPORT_DIRS.test(s) || INTERNAL_REPORT_PATH.test(s);
}

// The studio and Grok servers answer 3D questions for people who came for 3D,
// and material xAI users see carries no coins, tokens, prices, trading or
// wallets, so on those surfaces a section that talks about them is left out.
// The check is per section (title, heading and text), because most pages
// mention a wallet somewhere while the section that answers is about 3D.
const CRYPTO_TERMS =
	/\$three\b|\b(?:solana|wallets?|tokens? (?:holders?|gated|gate|launch|price|mint|due diligence)|tokenomics|coins?|memecoins?|crypto\w*|blockchains?|on-?chain|x402|stablecoins?|micropayments?|pay-per-call|defi|dex|swaps?|liquidity|bonding curve|airdrops?|staking|lamports|mint address(?:es)?|trading|trades?|traders?|copy-trading|perps?|nfts?|evm|mainnet|devnet|spl|escrow|payouts?|earn(?:-to-|ings)\w*)\b/i;
const CRYPTO_SLUG = /(?:^|[-/])(?:coin\w*|token\w*|wallet\w*|trad\w*|x402\w*|solana\w*|defi\w*|swap\w*|sniper\w*|oracle\w*|crypto\w*|launch\w*|economy|payments?|money\w*|earn\w*|vault\w*|exit\w*|backtest\w*|airdrop\w*|staking|lending|perps)(?:[-/]|$)/i;

/** Does this section talk about coins, tokens, prices, trading or wallets? */
export function isCryptoSection({ slug = '', title = '', heading = '', text = '' } = {}) {
	return CRYPTO_SLUG.test(slug) || CRYPTO_TERMS.test(`${title}\n${heading}\n${text}`);
}

// How many raw hits a filtered search reads to fill its result list.
const FILTER_POOL = 60;

/**
 * Search the documentation.
 *
 * @param {string} q raw question or keywords
 * @param {{ limit?: number, origin?: string, cryptoFree?: boolean }} [opts]
 *   `cryptoFree` leaves out sections about coins, tokens, prices, trading or
 *   wallets (the studio and Grok servers). Internal reports are always left out.
 * @returns {Promise<Array<{title,heading,url,snippet,doc}>>}
 */
export async function searchDocs(q, { limit = 5, origin = 'https://three.ws', cryptoFree = false } = {}) {
	const engine = await getEngine();
	const want = Math.min(Math.max(Number(limit) || 5, 1), MAX_RESULTS);
	const hits = engine.query(String(q), FILTER_POOL);
	const base = origin.replace(/\/$/, '');
	const out = [];
	for (const hit of hits) {
		if (out.length >= want) break;
		if (isInternalReport(hit.slug)) continue;
		const sections = await sectionsOf(hit.slug);
		const section = sections?.find((s) => s.anchor === hit.anchor);
		const text = section?.text || hit.snippet || '';
		if (cryptoFree && isCryptoSection({ slug: hit.slug, title: hit.docTitle, heading: hit.heading, text })) continue;
		out.push({
			title: hit.heading ? `${hit.docTitle}: ${hit.heading}` : hit.docTitle,
			url: `${base}${hit.url}`,
			snippet: excerpt(text, SNIPPET_CHARS),
			doc: hit.slug,
		});
	}
	return out;
}
