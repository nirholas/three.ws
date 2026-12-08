// Citation validity for the fact-check benchmark.
//
// Two kinds of citation are checked, both by fetching the cited page:
//   • LABEL authorities. Every claim in agents/fact-checker/benchmark/claims.json
//     cites the authority behind its label: { title, url, quote }. This proves
//     the ground truth is sourced rather than asserted.
//   • CHAIN citations. The evidence the fact-checker itself quoted for a verdict
//     (a stance-bearing source's `excerpt`). This is the product metric: does
//     the page the checker cites actually contain what it says it quoted?
//
// A citation is VALID only when the URL answers and its readable text contains
// the quoted evidence. A page that cannot be reached, or that answers with a
// body this module cannot read (a PDF), is UNREACHABLE: recorded as a
// degradation and left out of the validity ratio, because a network failure
// says nothing about whether the quote is real. A page that answers without the
// quote is INVALID.

const UA = 'three.ws-fact-check-benchmark/1.0 (+https://three.ws/fact-check)';
const MAX_BODY_CHARS = 4_000_000;
// The fact-check chain caps an excerpt at 200 characters (llm-verdict.js), so
// an excerpt that long probably ends mid-word.
const EXCERPT_CAP = 200;
// A fragment shorter than this is too generic to prove anything was quoted.
const MIN_FRAGMENT_WORDS = 4;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// One tag, with attribute values allowed to contain ">" (Wikipedia's data-mw
// JSON does, e.g. `&lt;/math>`), so a naive `<[^>]*>` cannot end the tag early.
const TAG = /<\/?([a-zA-Z][\w:-]*)(?:[^>"']|"[^"]*"|'[^']*')*>/g;
// Phrasing elements: removing them must not insert a space, or "H<sub>2</sub>O"
// reads as "H 2 O" and "vegetable</a>," as "vegetable ,". Every other element
// is treated as a block boundary and becomes a space.
const INLINE = new Set([
	'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'font', 'i', 'kbd', 'mark',
	'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr',
]);

function decodeEntities(s) {
	return s
		.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
		.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
		.replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

/**
 * The readable text of an HTML page (or plain text), case preserved: scripts,
 * styles and footnote markers removed, inline markup joined, blocks spaced.
 */
export function readableText(input) {
	const html = String(input ?? '')
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/<(script|style|noscript|template)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1>/gi, ' ')
		// Footnote references ([1], [c], [note 2]) are not part of the sentence.
		.replace(/<sup\b(?:[^>"']|"[^"]*"|'[^']*')*\breference\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*?<\/sup>/gi, '');
	return decodeEntities(html.replace(TAG, (_, name) => (INLINE.has(name.toLowerCase()) ? '' : ' ')))
		.replace(/\[\s*(?:\d+|[a-z]|note \d+|citation needed)\s*\]/gi, '')
		.replace(/\s+/g, ' ')
		.replace(/ ([,.;:!?)])/g, '$1')
		.replace(/\( /g, '(')
		.trim();
}

/** Lowercase readable text with quotes, dashes and whitespace unified. */
export function normalizeText(input) {
	return readableText(input)
		.replace(/[\u2018\u2019\u201b]/g, "'")
		.replace(/[\u201c\u201d]/g, '"')
		.replace(/[\u2010-\u2015\u2212]/g, '-')
		.toLowerCase();
}

/** True when the normalized page text contains the normalized quote. */
export function pageContainsQuote(pageText, quote) {
	const q = normalizeText(quote);
	return q.length > 0 && normalizeText(pageText).includes(q);
}

/**
 * The verifiable pieces of a quoted excerpt: split at elisions ("..." or "…"),
 * the cut-off last word dropped when the excerpt was truncated at the cap, and
 * fragments under four words discarded as too generic to prove a quote.
 */
export function excerptFragments(excerpt, { truncated = String(excerpt ?? '').length >= EXCERPT_CAP } = {}) {
	const parts = String(excerpt ?? '')
		.split(/\.{3}|\u2026/)
		.map((p) => normalizeText(p).replace(/^["'\s]+|["'\s]+$/g, ''));
	if (truncated && parts.length) {
		const last = parts.length - 1;
		parts[last] = parts[last].replace(/\s*\S+$/, '');
	}
	return parts.filter((p) => p.split(' ').filter(Boolean).length >= MIN_FRAGMENT_WORDS);
}

/** True when the page contains every verifiable fragment of the excerpt. */
export function pageContainsExcerpt(pageText, excerpt, opts) {
	const fragments = excerptFragments(excerpt, opts);
	if (!fragments.length) return false;
	const page = normalizeText(pageText);
	return fragments.every((f) => page.includes(f));
}

/**
 * Fetch one cited page and classify the quote.
 * `excerpt: true` matches with the elision-aware excerpt rules (the chain's
 * own quotes); otherwise the quote must appear verbatim (label authorities).
 * @returns {Promise<{status:'valid'|'invalid'|'unreachable', detail?:string}>}
 */
export async function verifyAuthority(citation, { fetchImpl = fetch, timeoutMs = 15_000 } = {}) {
	if (!citation?.url || !citation?.quote) return { status: 'invalid', detail: 'citation needs url and quote' };
	let res;
	try {
		res = await fetchImpl(citation.url, {
			redirect: 'follow',
			headers: { 'user-agent': UA, accept: 'text/html,text/plain' },
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (err) {
		return { status: 'unreachable', detail: String(err?.message || err) };
	}
	if (res.status >= 500 || res.status === 429 || res.status === 408) {
		return { status: 'unreachable', detail: `HTTP ${res.status}` };
	}
	if (!res.ok) return { status: 'invalid', detail: `HTTP ${res.status}` };
	const type = String(res.headers.get('content-type') || '');
	if (type && !/text\/|html|xml/i.test(type)) {
		return { status: 'unreachable', detail: `unreadable content type ${type.split(';')[0]}` };
	}
	let body;
	try {
		body = (await res.text()).slice(0, MAX_BODY_CHARS);
	} catch (err) {
		return { status: 'unreachable', detail: String(err?.message || err) };
	}
	const found = citation.excerpt ? pageContainsExcerpt(body, citation.quote) : pageContainsQuote(body, citation.quote);
	return found ? { status: 'valid' } : { status: 'invalid', detail: 'page does not contain the quoted evidence' };
}

/**
 * Verify citations ({ claim, url, quote, excerpt? }) with bounded concurrency.
 * A citation the deadline cut off is recorded as unreachable, never dropped.
 */
export async function verifyCitations(items, { concurrency = 8, deadlineMs = Infinity, ...opts } = {}) {
	const started = Date.now();
	const out = new Array(items.length);
	let next = 0;
	async function worker() {
		for (;;) {
			const i = next++;
			if (i >= items.length) return;
			const { claim, url, stance } = items[i];
			const base = { claim, url, ...(stance ? { stance } : {}) };
			const left = deadlineMs - (Date.now() - started);
			out[i] =
				left <= 0
					? { ...base, status: 'unreachable', detail: 'deadline exceeded before this citation was fetched' }
					: { ...base, ...(await verifyAuthority(items[i], { ...opts, timeoutMs: Math.min(opts.timeoutMs ?? 15_000, left) })) };
		}
	}
	await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
	return out;
}

/** Verify every claim's label authority. */
export function verifyAuthorities(claims, opts) {
	return verifyCitations(
		claims.map((c) => ({ claim: c.claim, url: c.authority?.url, quote: c.authority?.quote })),
		opts,
	);
}

const STANCE_BEARING = new Set(['supports', 'contradicts', 'partial']);

/**
 * The citations a fact-check result rests on: web sources whose stance moved
 * the verdict and that quote an excerpt, heaviest first, at most `perClaim`.
 */
export function chainCitationsOf(result, { perClaim = 2 } = {}) {
	return (result?.sources || [])
		.filter((s) => /^https?:\/\//i.test(String(s?.url || '')) && STANCE_BEARING.has(s.stance) && String(s.excerpt || '').trim())
		.sort((a, b) => (b.weight ?? 0) - (a.weight ?? 0))
		.slice(0, perClaim)
		.map((s) => ({ url: s.url, quote: s.excerpt, stance: s.stance, excerpt: true }));
}

/** Pure summary of verifyCitations output. */
export function scoreCitations(checks) {
	const valid = checks.filter((c) => c.status === 'valid').length;
	const invalid = checks.filter((c) => c.status === 'invalid');
	const unreachable = checks.filter((c) => c.status === 'unreachable');
	const reachable = valid + invalid.length;
	return {
		checked: checks.length,
		valid,
		invalid: invalid.length,
		unreachable: unreachable.length,
		validity_pct: reachable > 0 ? Math.round((valid / reachable) * 1000) / 10 : null,
		failures: [...invalid, ...unreachable].map((c) => ({ claim: c.claim, url: c.url, status: c.status, detail: c.detail })),
	};
}
