// The one rule for which parts of docs/ stay off the public website.
//
// docs/ lives in the public repo, but the build also republishes it three ways:
// vite's copy-static-docs plugin copies the tree into dist/docs (served at
// /docs/<path>), scripts/combine-docs.mjs concatenates it into /docs/ALL.md, and
// scripts/build-docs-search-index.mjs indexes headings, snippets and terms into
// /docs-search-index.json. All three must agree, so they all ask isPrivateDoc().
// Before this module each kept its own copy of the list and the search index
// kept none, so the security reviews and ops runbooks the copy step withheld
// were still searchable on the live site.
//
// Private means written for the operator, not the reader: runbooks naming the
// GCP project, service accounts and private Cloud Run URLs; security reviews
// describing attacks on live code; partner, prospect and fundraising material;
// unsent post and outreach drafts; agent work orders; internal research and
// benchmarks. These stay in the repo and off the website.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';

/** Whole subtrees of docs/ (first path segment, or a nested prefix). */
export const PRIVATE_DOC_DIRS = Object.freeze([
	'internal',
	'ops',
	'security',
	'partners',
	'fundraising',
	'event-readiness',
	'agent-tasks',
	'prompts',
	'agora/tasks',
	'x-posts',
	'x-archive',
	'marketing',
	'research',
	'github-benchmark',
	'x402-loop-breakdown',
	// The bench inputs (third-party photos, see photos/SOURCES.md) and bench
	// output. The screenshots in forge-photo-prep/screens are the public
	// article's figures and are published with it.
	'forge-photo-prep/photos',
	'forge-photo-prep/bench',
	// Local, gitignored copy of a third party's copyrighted docs.
	'vendor',
]);

/** Individual files, relative to docs/. */
export const PRIVATE_DOC_FILES = Object.freeze([
	'money-map.md',
	'incident-response.md',
	'issue-resolution-2026-09-15.md',
	'grok-roadmap.md',
	'microsoft-marketplace-offer-plan.md',
	'oracle-trading-mcp-plan.md',
	'open-source-friday-plan.md',
	'openusd-export/bench-results.json',
	// Owner and outreach material that was being copied to dist/docs and served
	// live (found by the 2026-12-18 hygiene audit): an account appeal with the
	// owner's personal X account, replies naming a vendor's staff, drafts to a
	// city official, credit applications, and program and event maps.
	'x-account-appeal.md',
	'nvidia-reply-2026-11-jiyeon.md',
	'education-pilot-bucharest.md',
	'startup-credit-applications.md',
	'big-tech-recognition-week.md',
	'nvidia-apps-catalog-listing.md',
	'nvidia-apps-catalog-request.md',
	'nvidia-inception-benefits.md',
	'nvidia-visibility-map.md',
	'ibm-visibility-map.md',
	'ibm-event-offer-map.md',
	'microsoft-channel-drafts.md',
	'publishing-program-2026-09.md',
	'grok-ecosystem-opportunities.md',
	'z-axis-awards-submission.md',
]);

const FILES = new Set(PRIVATE_DOC_FILES);

/**
 * True when a path relative to docs/ (either separator) must not be published.
 * The empty path (docs/ itself) is public so tree copies can descend into it.
 * @param {string} rel
 */
export function isPrivateDoc(rel) {
	const p = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
	if (!p) return false;
	if (FILES.has(p)) return true;
	return PRIVATE_DOC_DIRS.some((dir) => p === dir || p.startsWith(`${dir}/`));
}

// Markdown image embeds: ![alt](target "optional title").
const IMAGE_EMBED = /!\[[^\]]*\]\(\s*<?([^)\s>]+)/g;

const safeDecode = (s) => {
	try {
		return decodeURI(s);
	} catch {
		return s;
	}
};

/**
 * Images a public doc embeds from inside docs/ that the build withholds. The
 * dev server serves docs/ straight from disk, so a figure under a private
 * folder renders locally and 404s on the live site (docs/forge-photo-prep.md,
 * 2026-12-08). Only relative targets that resolve inside docs/ to a file that
 * exists are judged; site-absolute and remote URLs are another audit's job.
 * @param {string} docsDir absolute path of docs/
 * @returns {{doc: string, asset: string, line: number}[]}
 */
export function withheldDocAssets(docsDir) {
	const out = [];
	const walk = (dir) => {
		for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
			const full = join(dir, e.name);
			const rel = relative(docsDir, full).split(sep).join('/');
			if (isPrivateDoc(rel)) continue;
			if (e.isDirectory()) {
				walk(full);
				continue;
			}
			if (!e.name.endsWith('.md')) continue;
			readFileSync(full, 'utf8')
				.split('\n')
				.forEach((text, i) => {
					for (const m of text.matchAll(IMAGE_EMBED)) {
						const ref = m[1].split(/[?#]/)[0];
						if (!ref || /^([a-z][a-z0-9+.-]*:|\/)/i.test(ref)) continue;
						const asset = posix.normalize(posix.join(posix.dirname(rel), safeDecode(ref)));
						if (asset.startsWith('../') || !existsSync(join(docsDir, asset))) continue;
						if (isPrivateDoc(asset)) out.push({ doc: rel, asset, line: i + 1 });
					}
				});
		}
	};
	walk(docsDir);
	return out;
}
