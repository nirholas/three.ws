// Article extraction: the ladder behind the /markets/news reader.
// ---------------------------------------------------------------------------
// The reader quotes a bounded lead excerpt and analyses the story; it never
// hosts the publisher's body (api/_lib/news-rights.js). So the ladder only
// reads from places the publisher or the public record has already opened:
//
//   1. page     - fetch the publisher HTML directly and pull its <article> prose,
//                 but only as an honest three.ws-news client: a publisher on the
//                 no-read list is never fetched, robots.txt must allow the path,
//                 and a page that asks for noarchive/nosnippet (meta tag or
//                 X-Robots-Tag) yields nothing at all.
//   2. primary  - the SEC EDGAR filing of the company the headline names
//   3. siblings - other outlets' coverage of the same story (feed descriptions)
//   4. feed     - the publisher's own RSS content:encoded body (full for the
//                 WordPress-style feeds, a teaser for the rest)
//   5. preview  - honest metadata-only preview with a read-at-source CTA
//
// There is deliberately no third-party proxy rung (no reader service, no web
// archive): a publisher that blocks us has said no, and fetching the same page
// through someone else's IP is routing around that answer.
//
// Rungs 2-3 live in ./article-lanes.js.
//
// Every fetch is SSRF-guarded by the shared platform guard (./ssrf-guard.js):
// all DNS answers are validated (not just the first), the connection is pinned
// to the validated IP, and every redirect hop is re-validated before it is
// followed.

import { fetchSafePublicUrlPinned } from './ssrf-guard.js';
import { stripHtml } from './news.js';
import { fetchPrimaryFiling, fetchSiblings } from './article-lanes.js';
import { readRestriction } from './news-rights.js';

const FETCH_TIMEOUT_MS = 10_000;
const ROBOTS_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_ROBOTS_BYTES = 512 * 1024;

// The reader says who it is. The product token is what a publisher's robots.txt
// can address (`User-agent: three.ws-news`).
const ROBOTS_TOKEN = 'three.ws-news';
const READER_UA = `${ROBOTS_TOKEN}/1.0 (+https://three.ws/legal; news reader, honors robots.txt)`;

// ── Rung 1: direct HTML ────────────────────────────────────────────────────

/**
 * Fetch one publisher page and keep its `X-Robots-Tag` so the caller can honor a
 * noarchive/nosnippet request made in the response headers.
 */
async function fetchArticlePage(url) {
	// Pinned fetch: DNS is fully validated, the socket connects only to the
	// checked address, and redirect hops are re-validated, so a publisher (or
	// a hostile link submitted to /api/news/article?url=) cannot 302 us into
	// the metadata service or an internal address. maxBytes caps the stream.
	const resp = await fetchSafePublicUrlPinned(
		url,
		{
			headers: {
				'user-agent': READER_UA,
				accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
			},
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		},
		{ maxBytes: MAX_RESPONSE_BYTES },
	);
	if (!resp.ok) throw Object.assign(new Error(`source responded ${resp.status}`), { status: resp.status });
	const contentType = resp.headers.get('content-type') || '';
	if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
		throw new Error(`unsupported content type: ${contentType.split(';')[0] || 'unknown'}`);
	}
	return { html: await resp.text(), robotsTag: resp.headers.get('x-robots-tag') || '' };
}

export async function fetchArticleHtml(url) {
	return (await fetchArticlePage(url)).html;
}

// ── robots.txt ─────────────────────────────────────────────────────────────

const ROBOTS_TTL_MS = 60 * 60_000;
const ROBOTS_UNREACHABLE_TTL_MS = 5 * 60_000;
const ROBOTS_CACHE_MAX = 500;
const robotsCache = new Map(); // origin -> { rules, expiresAt }

/** Drop every cached robots.txt (tests, and a manual flush after a publisher edits theirs). */
export function resetRobotsCache() {
	robotsCache.clear();
}

/**
 * Parse robots.txt into the rule list that applies to this reader: the group
 * naming `three.ws-news` when there is one, otherwise the `*` group. Returns
 * `[{ allow, pattern }]`.
 */
export function parseRobots(text) {
	const groups = [];
	let current = null;
	let lastWasAgent = false;
	for (const raw of String(text || '').split(/\r?\n/)) {
		const line = raw.replace(/#.*$/, '').trim();
		const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
		if (!m) continue;
		const field = m[1].toLowerCase();
		const value = m[2].trim();
		if (field === 'user-agent') {
			if (!current || !lastWasAgent) {
				current = { agents: [], rules: [] };
				groups.push(current);
			}
			current.agents.push(value.toLowerCase());
			lastWasAgent = true;
		} else if ((field === 'allow' || field === 'disallow') && current) {
			current.rules.push({ allow: field === 'allow', pattern: value });
			lastWasAgent = false;
		} else {
			lastWasAgent = false;
		}
	}
	const named = groups.filter((g) => g.agents.some((a) => a !== '*' && ROBOTS_TOKEN.includes(a)));
	const chosen = named.length ? named : groups.filter((g) => g.agents.includes('*'));
	return chosen.flatMap((g) => g.rules);
}

function robotsPatternRegex(pattern) {
	const anchored = pattern.endsWith('$');
	const body = (anchored ? pattern.slice(0, -1) : pattern).replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
	return new RegExp(`^${body}${anchored ? '$' : ''}`);
}

/** RFC 9309 matching: the longest matching rule wins, and Allow wins a tie. */
export function robotsAllowsPath(rules, pathAndQuery) {
	let best = null;
	for (const rule of rules) {
		if (!rule.pattern) continue; // an empty Disallow allows everything
		if (!robotsPatternRegex(rule.pattern).test(pathAndQuery)) continue;
		if (!best || rule.pattern.length > best.pattern.length || (rule.pattern.length === best.pattern.length && rule.allow)) best = rule;
	}
	return best ? best.allow : true;
}

async function loadRobots(origin) {
	const hit = robotsCache.get(origin);
	if (hit && hit.expiresAt > Date.now()) return hit.rules;
	let rules;
	let ttl = ROBOTS_TTL_MS;
	try {
		const resp = await fetchSafePublicUrlPinned(
			`${origin}/robots.txt`,
			{ headers: { 'user-agent': READER_UA, accept: 'text/plain,*/*;q=0.5' }, signal: AbortSignal.timeout(ROBOTS_TIMEOUT_MS) },
			{ maxBytes: MAX_ROBOTS_BYTES },
		);
		if (resp.ok) rules = parseRobots(await resp.text());
		else if (resp.status >= 500) rules = [{ allow: false, pattern: '/' }]; // unreachable: assume disallowed
		else rules = []; // no robots.txt (4xx): nothing is disallowed
		if (resp.status >= 500) ttl = ROBOTS_UNREACHABLE_TTL_MS;
	} catch {
		rules = [{ allow: false, pattern: '/' }];
		ttl = ROBOTS_UNREACHABLE_TTL_MS;
	}
	if (robotsCache.size >= ROBOTS_CACHE_MAX) robotsCache.delete(robotsCache.keys().next().value);
	robotsCache.set(origin, { rules, expiresAt: Date.now() + ttl });
	return rules;
}

async function robotsAllows(url) {
	const u = new URL(url);
	return robotsAllowsPath(await loadRobots(u.origin), `${u.pathname}${u.search}`);
}

const NO_QUOTE_DIRECTIVE = /\b(noarchive|nosnippet)\b|max-snippet\s*:\s*0\b/i;

/** Did the page ask not to be archived or quoted, in a robots meta tag or X-Robots-Tag? */
function pageForbidsQuoting(html, robotsTag) {
	if (NO_QUOTE_DIRECTIVE.test(robotsTag || '')) return true;
	for (const tag of String(html || '').matchAll(/<meta\b[^>]*>/gi)) {
		const name = tag[0].match(/\bname\s*=\s*["']?([\w.-]+)/i)?.[1]?.toLowerCase();
		if (!name || !['robots', 'googlebot', 'bingbot', ROBOTS_TOKEN].includes(name)) continue;
		const content = tag[0].match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
		if (NO_QUOTE_DIRECTIVE.test(content?.[1] ?? content?.[2] ?? content?.[3] ?? '')) return true;
	}
	return false;
}

export function extractParagraphs(html) {
	// Prefer semantic containers; fall back to the whole document.
	const scoped =
		html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] ||
		html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] ||
		html;
	const cleaned = scoped
		.replace(/<script[\s\S]*?<\/script>/gi, ' ')
		.replace(/<style[\s\S]*?<\/style>/gi, ' ')
		.replace(/<(nav|header|footer|aside|form|figure)[\s\S]*?<\/\1>/gi, ' ');
	const paragraphs = [];
	for (const m of cleaned.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
		const text = stripHtml(m[1]);
		// skip boilerplate fragments (share prompts, cookie banners, bylines-only)
		if (text.length < 40) continue;
		paragraphs.push(text);
		if (paragraphs.length >= 60) break;
	}
	// Some sites (notably CMS-rendered Chinese outlets) use <div> text blocks.
	if (!paragraphs.length) {
		const text = stripHtml(cleaned);
		if (text.length > 200) {
			for (let i = 0; i < text.length && paragraphs.length < 20; i += 400) {
				paragraphs.push(text.slice(i, i + 400));
			}
		}
	}
	return paragraphs;
}

// ── Publisher feed body ────────────────────────────────────────────

export function paragraphsFromFeed(contentText) {
	return String(contentText || '')
		.split(/(?<=[.!?。])\s+(?=[A-Z0-9"“【「])|\n+/)
		.reduce((acc, sentence) => {
			const last = acc[acc.length - 1];
			if (last && last.length + sentence.length < 420) acc[acc.length - 1] = `${last} ${sentence}`;
			else acc.push(sentence);
			return acc;
		}, [])
		.filter((p) => p.trim().length > 20);
}

// A feed body that is just the publisher's teaser + a "read the full story"
// stub is NOT the full article, so it is treated as thin and the ladder keeps going.
function feedBodyIsTeaser(paragraphs) {
	if (paragraphs.length >= 3) return false;
	const joined = paragraphs.join(' ');
	return joined.length < 600 || /read (the )?(full|more|rest)|continue reading|\[…\]|\.\.\.$/i.test(joined);
}

/**
 * Run the extraction ladder for one article URL.
 *
 * @param {string} url             the (already-validated-as-absolute) target
 * @param {object} [opts]
 * @param {string} [opts.feedContentText]  publisher feed body, if any
 * @param {string} [opts.title]            headline, used to find primary documents and sibling coverage
 * @param {string} [opts.publishedAt]      publish time, to window the EDGAR search
 * @returns {Promise<{ paragraphs: string[], extraction: 'page'|'primary'|'siblings'|'feed'|'preview', blocked_reason: string|null, html: string|null, lane_sources: Array<{label: string, url: string}> }>}
 */
export async function extractArticle(url, { feedContentText = null, title = null, publishedAt = null } = {}) {
	const preview = (blocked_reason) => ({ paragraphs: [], extraction: 'preview', blocked_reason, html: null, lane_sources: [] });

	// A publisher on the no-read list is never fetched, by any rung.
	if (readRestriction(url)) {
		return preview('This publisher does not permit automated reading, so its full text is not available here.');
	}

	let html = null;
	let fetchError = null;
	try {
		if (!(await robotsAllows(url))) {
			fetchError = new Error('the publisher robots.txt disallows automated reading of this page');
		} else {
			const page = await fetchArticlePage(url);
			if (pageForbidsQuoting(page.html, page.robotsTag)) {
				return preview('The publisher asks that this page not be archived or quoted (noarchive/nosnippet), so only the headline is shown.');
			}
			html = page.html;
		}
	} catch (err) {
		fetchError = err;
	}

	// Rung 1: direct page prose. Even a partial page (2 paragraphs) beats the
	// substitutes below.
	const paragraphs = html ? extractParagraphs(html) : [];
	if (paragraphs.length >= 2) {
		return { paragraphs, extraction: 'page', blocked_reason: null, html, lane_sources: [] };
	}

	let laneError = null;
	if (title) {
		// Rung 2: primary document: the SEC filing the headline's company made.
		try {
			const { paragraphs: filed, filing } = await fetchPrimaryFiling(title, publishedAt, extractParagraphs);
			if (filed.length >= 2) {
				return {
					paragraphs: filed,
					extraction: 'primary',
					blocked_reason: null,
					html,
					lane_sources: [{ label: `${filing.filer} ${filing.form} filed ${filing.filed}`, url: filing.url }],
				};
			}
		} catch (err) {
			laneError = err;
		}

		// Rung 3: sibling coverage from other outlets.
		try {
			const { paragraphs: sibling, siblings } = await fetchSiblings(title, url);
			if (siblings.length >= 2) {
				return {
					paragraphs: sibling,
					extraction: 'siblings',
					blocked_reason: null,
					html,
					lane_sources: siblings.map((s) => ({ label: s.source, url: s.link })),
				};
			}
		} catch (err) {
			laneError = laneError || err;
		}
	}

	// Rung 4: publisher feed body, when it is more than a teaser.
	if (feedContentText) {
		const feedParas = paragraphsFromFeed(feedContentText);
		if (feedParas.length && !feedBodyIsTeaser(feedParas)) {
			return { paragraphs: feedParas, extraction: 'feed', blocked_reason: null, html, lane_sources: [] };
		}
		// Even a teaser is better than nothing when the page itself was refused.
		if (feedParas.length && !html && fetchError) {
			return { paragraphs: feedParas, extraction: 'feed', blocked_reason: null, html, lane_sources: [] };
		}
	}

	// Rung 5: honest preview.
	const reason = fetchError
		? String(fetchError.message || 'fetch failed')
		: laneError
			? String(laneError.message || 'source lookup failed')
			: 'no extractable article body';
	return { paragraphs, extraction: 'preview', blocked_reason: reason, html, lane_sources: [] };
}
