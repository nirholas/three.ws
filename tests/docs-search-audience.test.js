// What search_docs answers a newcomer with.
//
// Newcomer tests on 2026-12-20 asked the free studio and Grok servers plain
// questions. "how do I embed a catalog item on my site" came back with a DeFi
// planning doc first, and "account limits on the free tier" with an internal
// AEO run report second. Internal reports never answer search_docs on any
// server; the studio and Grok servers also leave out sections about coins,
// tokens, prices, trading or wallets. These run against the real docs corpus.

import { describe, it, expect } from 'vitest';
import { isCryptoSection, isInternalReport, searchDocs } from '../api/_lib/docs-search.js';
import { CATALOG_TOOLS } from '../api/_mcp-studio/catalog-tools.js';

const NEWCOMER_QUESTIONS = [
	'how do I embed a catalog item on my site',
	'what are the account limits on the free tier',
	'account limits free tier',
	'how do I sign in',
	'how much does it cost',
	'embed a 3d model on my website',
];

describe('search_docs audiences', () => {
	it('knows an internal report from a doc', () => {
		for (const slug of ['aeo/runs/2026-12-05/report', 'aeo/findings', 'audit/console-sweep-2026-09-04', 'evals/grok-4-7-on-three-ws', 'seo-serp-check-2026-12-19', 'accessibility/reports/axe-latest', 'nvidia/evals/cosmos-2026-11-16']) {
			expect(isInternalReport(slug), slug).toBe(true);
		}
		for (const slug of ['mcp-studio', '3d-api', 'tutorials/embed-on-website', 'grok', 'cli']) expect(isInternalReport(slug), slug).toBe(false);
	});

	it('knows a crypto section from a 3D one', () => {
		expect(isCryptoSection({ slug: 'some-defi-plan', title: 'Hooks', heading: 'Embed-to-earn', text: 'a hook that pays creators in tokens' })).toBe(true);
		expect(isCryptoSection({ slug: 'image-to-3d', title: 'Image to 3D', heading: 'Limits', text: 'The High tier is $THREE hold-or-pay gated.' })).toBe(true);
		expect(isCryptoSection({ slug: 'mcp-studio', title: '3D Studio', heading: 'Quality tiers', text: 'draft, standard and high; minting install tokens never multiplies a budget' })).toBe(false);
	});

	it('never answers with an internal report, on any server', async () => {
		for (const q of NEWCOMER_QUESTIONS) {
			const results = await searchDocs(q, { limit: 10 });
			expect(results.length, q).toBeGreaterThan(0);
			for (const r of results) expect(isInternalReport(r.doc), `${q} -> ${r.doc}`).toBe(false);
		}
	}, 60_000);

	it('answers the studio and Grok servers with no crypto section', async () => {
		for (const q of NEWCOMER_QUESTIONS) {
			const out = await CATALOG_TOOLS.search_docs.handler({ query: q, limit: 10 }, {}, { headers: { host: 'three.ws' } });
			const results = out.structuredContent.results;
			expect(results.length, q).toBeGreaterThan(0);
			for (const r of results) {
				expect(isInternalReport(r.doc), `${q} -> ${r.doc}`).toBe(false);
				expect(isCryptoSection({ slug: r.doc, title: r.title, text: r.snippet }), `${q} -> ${r.doc}: ${r.title}`).toBe(false);
			}
		}
	}, 60_000);
});
