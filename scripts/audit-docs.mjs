#!/usr/bin/env node
/**
 * Documentation-integrity guard.
 *
 * Docs rot silently: a page gets renamed, a script gets dropped, a directory
 * gets refactored, and the doc that pointed at it keeps shipping a dead link.
 * This audit catches all four classes mechanically, so a broken doc fails a
 * command instead of failing a reader.
 *
 * What it checks:
 *   1. Relative links in Markdown resolve to a real file on disk (URL-decoded,
 *      so api/users/%5Busername%5D.js correctly resolves to the bracket file).
 *   2. Site-absolute links (/create, /docs/x) resolve to a real route: declared
 *      in data/pages.json, matched by a vercel.json route, or backed by a file
 *      under pages/ or public/.
 *   3. `npm run <script>` references name a script that exists in the relevant
 *      package.json, and `node scripts/<x>` references an existing file.
 *   4. Every packages/* and workers/* directory carries a README.md.
 *   5. Every public doc under docs/*.md is registered in data/pages.json, so it
 *      reaches the sitemap, llms.txt and features.json instead of being live at
 *      200 and invisible to every crawler. Docs that are deliberately not
 *      published carry an entry in UNPUBLISHED_DOCS below with the reason.
 *   6. The mirror of 5: every /docs/<slug> declared in data/pages.json has an
 *      article to serve. A declared slug with no Markdown behind it answers 404
 *      while the sitemap, llms.txt and the changelog all advertise it.
 *   7. packages/README.md lists every packages/* directory, in the table that
 *      matches whether it publishes (scripts/lib/packages-index.mjs).
 *
 * Usage:
 *   node scripts/audit-docs.mjs              # audit the whole repo, exit 1 on findings
 *   node scripts/audit-docs.mjs --advisory   # report findings, always exit 0
 *   node scripts/audit-docs.mjs docs/x.md    # audit specific files
 *
 * Deliberately excluded: fenced code blocks and inline code spans (both show
 * the reader templates and examples, not links that must resolve), external
 * URLs (network-dependent), generated aggregates (docs/ALL.md, EVERYTHING.md)
 * whose links are rewritten by their generator, and the internal work-order
 * packs under prompts/ and data/reports/. Those packs delete work orders as they are
 * completed (an owner directive, recorded by the retirement notes in each
 * pack's index), so dangling index links there are the documented convention
 * rather than rot. Pass an explicit path to audit them anyway:
 *   node scripts/audit-docs.mjs prompts/finish/_context/roadmap-00-README.md
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { declaredPrivateDocs, unregisteredDocs } from './lib/docs-registry.mjs';
import { resolve, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropGitIgnored } from './lib/git-ignored.mjs';
import { packagesIndexGaps } from './lib/packages-index.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const advisory = args.includes('--advisory');
const explicitFiles = args.filter((a) => !a.startsWith('--'));

const SKIP_DIRS = new Set([
	'node_modules',
	'dist',
	'dist-lib',
	'.git',
	'test-results',
	'character-studio',
	'coverage',
	'playwright-report',
	'.deploy-wt',
	// Gitignored build output (scripts/build-notebook-corpus.mjs bundles every
	// repo Markdown file into NotebookLM-sized volumes there). Its relative
	// links are lifted verbatim from files that live elsewhere, so auditing it
	// reports thousands of "missing" targets that exist at their real paths.
	'exports',
	// Vendored third-party source trees (vendor/). Their Markdown is upstream's,
	// its relative links resolve against the upstream repo layout, and we never
	// edit it, so auditing it reports the vendor's own docs as our drift. The
	// three.ws docs that point INTO vendor/ are still audited from this side.
	'vendor',
	// Complete upstream trees kept as reference material (third_party/). Same
	// reasoning as `vendor` above: the Markdown is upstream's, its relative
	// links resolve against the upstream repo layout, and we never edit it.
	// See third_party/README.md.
	'third_party',
]);
// Generated aggregates: their links are produced by a generator, not authored.
const SKIP_FILES = new Set(['docs/ALL.md', 'docs/EVERYTHING.md', 'EVERYTHING.md', 'CHANGELOG.md']);
// Internal work-order packs: completed orders are deleted by design (see the
// retirement notes in each pack index), so their indexes intentionally list
// files that no longer exist. Audited only when named explicitly.
const SKIP_TREES = ['prompts', 'data/reports'];

// Drafts written for another repository: their relative links are meant to
// resolve against that repo's layout once the file is copied there, exactly
// like vendor/ above. Keyed by the draft's path; each value lists the relative
// link prefixes that point into the upstream tree. Every other link in the
// draft is still audited.
const UPSTREAM_DRAFT_LINKS = new Map([
	// coinbase/agents skills/wallet-mcp/plugins/three-ws.md (see listing.md there).
	['docs/partners/coinbase-wallet-mcp-plugin/three-ws.md', ['../references/']],
]);

// Link targets a build step writes rather than git tracking. .gitignore excludes
// them on purpose (marketing/*/kit/*.png and its images/ are rebuilt by
// `npm run build:x-grid`), so they are absent in a fresh clone or deploy worktree
// and present only where someone has already run the generator. Requiring them on
// disk makes this audit pass on build state instead of on the docs, and the doc
// that links one already tells the reader which command regenerates it.
const GENERATED_LINK_TARGETS = [/^marketing\/[^/]+\/kit\/(images\/)?[^/]+\.(png|jpg|jpeg|webp|gif|mp4)$/];

const readJson = (p) => JSON.parse(readFileSync(resolve(root, p), 'utf8'));

// ---------------------------------------------------------------- route table
const vercel = readJson('vercel.json');
const routeMatchers = (vercel.routes || [])
	// A rule that answers with an error status is proof the path does NOT
	// resolve, so error handlers (notably the catch-all `/(?!_vercel/).*` to
	// 404.html) must never count as evidence that a link is good. Redirects
	// (3xx) do count: they land the reader somewhere real.
	.filter((r) => !(typeof r.status === 'number' && r.status >= 400))
	.map((r) => r.src)
	.filter(Boolean)
	.filter((s) => s !== '/(.*)') // the catch-all matches everything, proving nothing
	.map((s) => {
		try {
			return new RegExp(`^${s}$`);
		} catch {
			return null;
		}
	})
	.filter(Boolean);

const declaredPages = new Set();
(function collect(node) {
	if (!node || typeof node !== 'object') return;
	if (typeof node.path === 'string') declaredPages.add(node.path.split('?')[0]);
	for (const key of Object.keys(node)) collect(node[key]);
})(readJson('data/pages.json'));

const routeExists = (sitePath) => {
	const clean = sitePath.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
	if (declaredPages.has(clean) || declaredPages.has(`${clean}/`)) return true;
	if (routeMatchers.some((rx) => rx.test(clean))) return true;
	const rel = clean.replace(/^\//, '');
	return [
		`public/${rel}`,
		`public/${rel}.html`,
		`pages/${rel}.html`,
		`public/${rel}/index.html`,
		`docs/${rel}.md`,
		// Trees copied into dist/ verbatim at build time (blog/ is the main one),
		// where the filesystem phase serves the file directly. Verified live:
		// /blog/<slug> and /blog/<slug>.html both return 200.
		rel,
		`${rel}.html`,
	].some((candidate) => existsSync(resolve(root, candidate)));
};

// -------------------------------------------------------------- npm scripts
// A doc may legitimately cite a script from its own package, from the root, or
// from a sibling package it tells the reader to cd into (the character-studio
// docs do exactly that). Collecting every script name declared anywhere in the
// repo keeps this check conservative: it still catches a genuinely deleted
// script, without crying wolf over a valid cross-package instruction. A checker
// that reports false positives gets switched off, which is worse than no check.
const allScriptNames = new Set();
(function collectScripts(dir, depth = 0) {
	if (depth > 4) return;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name.startsWith('.')) continue;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (SKIP_DIRS.has(entry.name) && entry.name !== 'character-studio') continue;
			collectScripts(full, depth + 1);
		} else if (entry.name === 'package.json') {
			try {
				for (const name of Object.keys(JSON.parse(readFileSync(full, 'utf8')).scripts || {})) {
					allScriptNames.add(name);
				}
			} catch {
				// An unparseable package.json is a different problem; not this audit's.
			}
		}
	}
})(root);

// ------------------------------------------------------------ file discovery
const markdownFiles = (dir, acc = []) => {
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name.startsWith('.') && entry.name !== '.github') continue;
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (SKIP_DIRS.has(entry.name)) continue;
			markdownFiles(full, acc);
		} else if (entry.name.endsWith('.md')) {
			acc.push(full);
		}
	}
	return acc;
};

const findings = [];
const report = (file, line, kind, detail) =>
	findings.push({ file: relative(root, file), line, kind, detail });

// ------------------------------------------------------------------- the scan
const auditFile = (file) => {
	const relPath = relative(root, file);
	if (SKIP_FILES.has(relPath)) return;
	const text = readFileSync(file, 'utf8');
	const dir = dirname(file);
	let inFence = false;

	text.split('\n').forEach((line, i) => {
		const lineNo = i + 1;
		if (/^\s*(```|~~~)/.test(line)) {
			inFence = !inFence;
			return;
		}
		if (inFence) return;
		// Strip inline code spans: `[Title](file.md)` inside backticks is a format
		// template being shown to the reader, not a link that should resolve.
		const scannable = line.replace(/`[^`]*`/g, '');

		for (const match of scannable.matchAll(/\]\(([^)\s]+?)(#[^)\s]*)?\)/g)) {
			const target = match[1];
			if (!target || target.startsWith('#')) continue; // same-page anchor, nothing to resolve
			if (/^([a-z][a-z0-9+.-]*:)/i.test(target)) continue; // external or mailto
			// GitHub resolves ../../issues/new from a README to the repo's issue tracker, a
			// platform route rather than a file. The hub READMEs are published as their own repos.
			if (/^(\.\.\/)+(issues|pulls|discussions)(\/|\?|$)/.test(target)) continue;
			if (target.startsWith('/')) {
				if (target.startsWith('/api/')) continue; // API paths are verified by audit:routes
				if (!routeExists(target)) report(file, lineNo, 'dead-route', target);
				continue;
			}
			let decoded;
			try {
				decoded = decodeURIComponent(target);
			} catch {
				continue; // malformed escape, not our business to guess
			}
			if ((UPSTREAM_DRAFT_LINKS.get(relPath) || []).some((prefix) => decoded.startsWith(prefix))) continue;
			const fromRoot = relative(root, resolve(dir, decoded));
			if (GENERATED_LINK_TARGETS.some((rx) => rx.test(fromRoot))) continue; // built, not tracked
			if (!existsSync(resolve(dir, decoded))) report(file, lineNo, 'dead-link', target);
		}

		for (const match of scannable.matchAll(/npm run ([a-zA-Z0-9:_-]+)/g)) {
			if (!allScriptNames.has(match[1])) report(file, lineNo, 'dead-script', `npm run ${match[1]}`);
		}
		for (const match of scannable.matchAll(/\bnode (scripts\/[A-Za-z0-9._/-]+)/g)) {
			// Resolve against the doc's own directory first: a skill or package
			// doc means its own scripts/ folder, not the repo root's.
			const local = resolve(dir, match[1]);
			if (!existsSync(local) && !existsSync(resolve(root, match[1]))) {
				report(file, lineNo, 'dead-script', `node ${match[1]}`);
			}
		}
	});
};

const targets = explicitFiles.length
	? explicitFiles.map((f) => resolve(root, f))
	: dropGitIgnored(
			root,
			markdownFiles(root)
				.map((f) => relative(root, f))
				.filter((rel) => !SKIP_TREES.some((tree) => rel === tree || rel.startsWith(`${tree}/`))),
		).map((rel) => resolve(root, rel));

for (const file of targets) {
	if (existsSync(file) && statSync(file).isFile()) auditFile(file);
}

// ------------------------------------------------- required directory READMEs
if (!explicitFiles.length) {
	for (const parent of ['packages', 'workers']) {
		const parentDir = resolve(root, parent);
		if (!existsSync(parentDir)) continue;
		for (const entry of readdirSync(parentDir, { withFileTypes: true })) {
			if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
			if (!existsSync(join(parentDir, entry.name, 'README.md'))) {
				findings.push({
					file: `${parent}/${entry.name}`,
					line: 0,
					kind: 'missing-readme',
					detail: 'directory has no README.md',
				});
			}
		}
	}
	for (const gap of packagesIndexGaps(resolve(root, 'packages'))) {
		findings.push({ file: 'packages/README.md', line: gap.line, kind: 'packages-index', detail: `${gap.name}: ${gap.detail}` });
	}
}

// --------------------------------------------- public docs must be registered
// A doc under docs/*.md is served at /docs/<slug> by the generic route in
// vercel.json, so it answers 200 whether or not anyone declared it. Only
// data/pages.json makes it discoverable: the sitemap, llms.txt, features.json
// and the human sitemap all read from there and nothing else. An unregistered
// doc is therefore live and invisible at the same time, which is the failure
// this check exists to make loud.
//
// Each slug below is deliberately not published, with the reason. Two kinds:
//   internal    operational, strategic or single-use material written for us,
//               not for a reader arriving from search.
//   owner-gated content referencing a crypto project other than $THREE.
//               CLAUDE.md requires explicit owner approval before that lands in
//               a commit, so registering one is a decision, never a default.
const UNPUBLISHED_DOCS = new Map([
	['motion-network-plan', 'internal: plan for connecting the motion surfaces, mostly not built yet, not a reader-facing doc'],
	['ar-tree-fit-demo', 'internal: dated notes from the iPhone AR tree experiment, not a reader-facing doc'],
	['grokipedia', 'internal: research on getting a three.ws article into Grokipedia and the suggestion submitted, tracked in the listings registry, not a reader-facing doc'],
	['seo-serp-check-2026-12-19', 'internal: dated snapshot of what search engines show for three.ws, input to the Grokipedia listing, not a reader-facing doc'],
	['aibase-mcp-listing', 'internal: paste-ready directory submission kit the owner files by hand, not a reader-facing doc'],
	['launch-directories-kit', 'internal: launch-board submission plan and copy the owner files by hand, not a reader-facing doc'],
	['grok-ecosystem-opportunities', 'internal: Grok for Startups research sweep that feeds docs/grok-roadmap.md, not a reader-facing doc'],
	['grok-showcase-and-tools', 'internal: second Grok research pass ranking demos and giveaway tools, not a reader-facing doc'],
	['grok-sdk', 'internal: reference for agents mapping the official @grok/sdk against what three.ws already has, read with grok-roadmap, not a reader-facing doc'],
	['grokipedia', 'internal: status and research for the owner-submitted Grokipedia suggestion, tracked in listings-registry, not a reader-facing doc'],
	['x-timeline-ideas', 'internal: third Grok research pass on X-native ideas, with unverified sources flagged, not a reader-facing doc'],
	['x-demo-playbook', 'internal: study of how other accounts post demos, input to our own posting, not a reader-facing doc'],
	['digital-human-booth', 'internal: booth staff and on-call runbook for the /audio2face kiosk (booth key setup, drills, the monitor called with the cron secret), not a reader-facing doc'],
	['nvidia-showcase-research', 'internal: partner co-marketing research, companion to the unpublished NVIDIA visibility maps'],
	['nvidia-ai-infra-benchmark-play', 'internal: owner-gated partner outreach plan (nothing in it is posted), like the other visibility maps'],
	['x-content-relaunch-checklist', 'internal: owner-gated relaunch steps for @trythreews auto-publishing, not a reader-facing doc'],
	['orphaned-avatar-campaign', 'owner-gated: landing copy and post drafts awaiting owner wording approval before anything is published'],
	['x402-server-facilitator-release', 'internal: owner-gated release checklist for the @three-ws/x402-server package, prepared but not executed'],
	['x-mention-bot', 'internal: operator runbook for the dry-run X mention bot safety rules, public once the bot goes live'],
	['x-mention-image3d', 'internal: operator notes for the dry-run X image-to-3D reply, public once the bot goes live'],
	['agora', 'internal: strategy framing, not a reader-facing product doc'],
	['announce-voice', 'internal: the voice contract announcement packs are written and gated against'],
	['announcement-factory', 'internal: the marketing machinery that fills the X content queue, like x-content-pipeline'],
	['announcement-coverage', 'internal: X announcement coverage matrix for marketing planning'],
	['announcement-coverage-telegram', 'internal: paste-ready holders-channel post drafted from the coverage matrix'],
	['avatar-cli', 'internal: in-flight, register when the CLI ships'],
	['uniswap-v4-hooks', 'internal: registry survey, prior-art review and concept ranking; the reader-facing doc is contracts/v4-hooks/README.md'],
	['fee-bridge', 'held by the owner until launch is approved (2026-09-17); register in data/pages.json when /fee-bridge ships'],
	['growth-programs', 'held until the owner arms a program: ops runbook for the disarmed big-win X poster, first-rug softener and early-leader bonus; register in data/pages.json when one goes live'],
	['avatar-fidelity-program', 'internal: program goals and competitive targets'],
	['grok-roadmap', 'internal: ranked plan for unused xAI capabilities and the key blocker, written for planning rather than for a reader arriving from search'],
	['grok-sdk', 'internal: map of @grok/sdk capabilities to the files that use them, written for agents working on Grok in this repo; the reader-facing Grok doc is docs/grok.md'],
	['ai-charges', 'internal: operator reference for the file and the AI_CHARGES override that decide who pays for each AI model; the reader-facing prices are on /pricing'],
	['pq-eip8130-authenticator', 'owner-gated: testnet-only Base contract experiment; registering it would announce it on the changelog lanes, so it waits for the live Base Sepolia run and the owner choosing to publish it'],
	['coinbase-business', 'held until a Coinbase Business key is set in production, since the option is off without one; register in data/pages.json when it goes live'],
	['grokipedia', 'internal: listing research and submission status, tracked in docs/listings-registry.md, not a reader-facing doc'],
	['seo-serp-check-2026-12-19', 'internal: dated search results check written for planning rather than for a reader arriving from search'],
	['3d-studio-roadmap', 'internal: capability gap map and to-do list for the 3D studio, written for planning rather than for a reader arriving from search'],
	['github-trending-patterns', 'internal: growth research comparing three.ws with the GitHub trending repos, written for planning rather than for a reader arriving from search'],
	['aws-marketplace-listing-kit', 'internal: paste-ready listing copy and portal steps'],
	['google-cloud-marketplace-listing-kit', 'internal: ordered owner steps and paste-ready Producer Portal values'],
	['muse-connector', 'internal: paste-ready Meta Muse connector form answers and owner submission steps'],
	['microsoft-marketplace-offer-plan', 'internal: owner-gated Partner Center offer plan and priority map, written for planning rather than for a reader arriving from search'],
	['huggingface-audio2face-any-rig', 'internal: Hugging Face community article draft, owner approval required before posting'],
	['aws-builder-center-before-the-signature', 'internal: draft prepared for the AWS Builder Center'],
	['aws-builder-center-agent-commerce-spine', 'internal: draft prepared for the AWS Builder Center'],
	['aws-builder-center-claims-ledger', 'internal: draft prepared for the AWS Builder Center'],
	['aws-builder-center-immutable-embed-releases', 'internal: draft prepared for the AWS Builder Center'],
	['aws-builder-center-universal-retargeting', 'internal: draft prepared for the AWS Builder Center'],
	['aws-builder-center-open-weight-3d-forge', 'internal: draft prepared for the AWS Builder Center'],
	['big-tech-recognition-week', 'internal: outreach dispatch board naming unsent asks and unclaimed program benefits'],
	['bnb-babt-findings', 'owner-gated: names a crypto project other than $THREE'],
	['bnb-vault', 'owner-gated: names a crypto project other than $THREE'],
	['bnb-world', 'owner-gated: names a crypto project other than $THREE'],
	['btn-pill-migration', 'internal: one-time component migration map'],
	['product-demo', 'internal: the runbook for recording the marketing demo film, not a reader-facing product doc'],
	['vendored-design-libraries', 'internal: orientation for the third_party/ reference trees, which ship to no reader-facing surface'],
	['build', 'internal: build and deploy integrity runbook'],
	['clip-director', 'internal: content strategy'],
	['coin-launches', 'owner-gated: names a crypto project other than $THREE'],
	['coin-pages', 'owner-gated: names a crypto project other than $THREE'],
	['coingecko-listing-update-2026-08', 'internal: dated listing-update notes prepared for an external venue'],
	['coinmarketcap-article', 'internal: draft prepared for an external publisher'],
	['coinmarketcap-article-2026-09-agent-economy', 'internal: draft prepared for an external publisher'],
	['coinmarketcap-article-2026-10-copy-trading', 'internal: draft prepared for an external publisher'],
	['coinmarketcap-article-2026-10-radar-strategy-lab', 'internal: draft prepared for an external publisher'],
	['coinmarketcap-article-2026-10-sniper-oracle', 'internal: draft prepared for an external publisher'],
	['coinmarketcap-article-2026-10-solana-reputation', 'internal: draft prepared for an external publisher'],
	['coinmarketcap-article-2026-10-vanity-mints', 'internal: draft prepared for an external publisher'],
	['coinmarketcap-article-2026-10-x402-failure-paths', 'internal: draft prepared for an external publisher'],
	['home-assistant-community-post', 'internal: forum post drafted for the Home Assistant community'],
	['threejs-forum-post', 'internal: forum post drafted for the three.js forum'],
	['nvidia-forum-gpu-fleet-post', 'internal: forum post drafted for the NVIDIA developer forums'],
	['nvidia-forum-model-retirement-post', 'internal: forum post drafted for the NVIDIA developer forums'],
	['nvidia-forum-cosmos3-worlds-post', 'internal: forum post drafted for the NVIDIA Developer Forums, owner-gated until posted'],
	['nvidia-gtc-2027-poster', 'internal: poster submissions drafted for the NVIDIA GTC 2027 call'],
	['huggingface-agent-feedback-loop', 'internal: article drafted for the Hugging Face community blog'],
	['devto-mcp-fleet-post', 'internal: article drafted for dev.to'],
	['google-cloud-community-post', 'internal: article drafted for the Google Cloud community'],
	['short-form-venue-kit-2026-09', 'internal: paste-ready copy for short-form external venues'],
	['publishing-program-2026-09', 'internal: venue matrix and running order for the external writing push'],
	['huggingface-3d-ai-agent-platform', 'internal: draft prepared for an external publisher (Hugging Face community article)'],
	['coinmarketcap-live-article', 'internal: draft prepared for an external publisher'],
	['coinmarketcap-article-play', 'internal: draft prepared for an external publisher'],
	['demo-routes', 'internal: dated route inventory'],
	['education-pilot-bucharest', 'internal: partnership draft (reply copy + pilot brief), not a reader-facing product doc'],
	['economy-heartbeat', 'internal: scheduled-job operations'],
	['economy-master', 'internal: funding-root wallet operations'],
	['financial-controls', 'internal: audit-grade money-flow register'],
	['free-crypto-apis', 'internal: engineering research catalog of external free APIs'],
	['google-x-accounts', 'internal: outreach directory of external X accounts'],
	['ibm-community-article', 'internal: source draft of an IBM Community post'],
	['ibm-community-governed-agents-post', 'internal: source draft of an IBM Community post'],
	['ibm-community-defi-3d-sperax', 'internal: source draft of an IBM Community post'],
	['ibm-community-defi-3d-sperax-post', 'internal: generated paste-ready body of an IBM Community post'],
	['ibm-community-defi-3d-sperax-publishing-kit', 'internal: form values and publishing sequence for an IBM Community post'],
	['ibm-community-live-reaction-jessica', 'internal: source draft of an IBM Community post'],
	['ibm-community-recap-jessica', 'internal: source draft of an IBM Community post'],
	['ibm-community-recap-nichxbt', 'internal: source draft of an IBM Community post'],
	['ibm-community-blog-meetup-jessica', 'internal: source draft of an IBM Community post'],
	['ibm-community-thread', 'internal: source draft of an IBM Community post'],
	['microsoft-co-marketing', 'internal: Microsoft co-marketing strategy, proof points and owner-gated outreach drafts'],
	['microsoft-channel-drafts', 'owner-gated: unposted Tech Community, GitHub and X drafts for Microsoft channels'],
	['ibm-community-doc-freshness-post', 'internal: source draft of an IBM Community post'],
	['ibm-community-long-running-mcp-tools-post', 'internal: source draft of an IBM Community post'],
	['ibm-community-any-skeleton-animation-post', 'internal: source draft of an IBM Community post'],
	['ibm-community-post-quantum-post', 'internal: source draft of an IBM Community post'],
	['ibm-community-any-skeleton-animation-thread', 'internal: discussion-thread draft for the IBM Community user group, companion to its post'],
	['ibm-community-doc-freshness-thread', 'internal: discussion-thread draft for the IBM Community user group, companion to its post'],
	['ibm-community-long-running-mcp-tools-thread', 'internal: discussion-thread draft for the IBM Community user group, companion to its post'],
	[
		'ibm-community-governed-agents-thread',
		'internal: discussion-thread draft for the IBM Community user group, held until POST /api/guardian/assess answers on production',
	],
	['ibm-next-event', 'internal: partner event proposal, prize budget and engineering plan'],
	['ibm-event-offer-map', 'internal: partner event inventory naming readiness gaps and unsent asks'],
	['ibm-visibility-map', 'internal: outreach map naming unsent asks and unclaimed Partner Plus benefits'],
	['issue-resolution-2026-09-15', 'internal: point-in-time repository and production incident record'],
	['launch-usecases', 'owner-gated: names a crypto project other than $THREE'],
	['memetic-launcher', 'owner-gated: names a crypto project other than $THREE'],
	['meta-allocator', 'owner-gated: names a crypto project other than $THREE'],
	['money-map', 'internal: revenue-share and treasury routing'],
	['nvidia-nemotron-ask-the-experts-questions', 'internal: paste-ready live-chat copy drafted for an external stream'],
	['native-launchpad', 'owner-gated: names a crypto project other than $THREE'],
	['openai-community-3d-studio-post', 'internal: forum post drafted for an external developer community'],
	['chatgpt-app-announcement', 'internal: social and community copy announcing /chatgpt, posted by the owner'],
	['openai-community-physical-world-post', 'internal: forum post drafted for an external developer community'],
	['open-source-friday-plan', 'internal: program application plan and stream runsheet, not a reader-facing product doc'],
	['oss-adoption-2026-09', 'internal: engineering adoption plan naming unshipped lanes, sibling of popular-3d-github-repos'],
	['oracle-trading-mcp-plan', 'internal: build order for the Oracle and trading-agent MCP servers, not a reader-facing product doc'],
	['nvidia-apps-catalog-listing', 'internal: paste-ready listing copy and portal steps for the NVIDIA Inception catalog'],
	['nvidia-apps-catalog-request', 'internal: outbound email asking NVIDIA to publish the catalog listing'],
	['nvidia-reply-2026-11-jiyeon', 'internal: owner-gated draft reply to NVIDIA App Publishing with a pre-send checklist and claim verification'],
	['nvidia-inception-benefits', 'internal: member portal benefits with our claim order, companion to the visibility map'],
	['startup-credit-applications', 'internal: owner checklist and paste-ready answers for startup credit programs'],
	['nvidia-visibility-map', 'internal: outreach priorities and unclaimed program benefits across every NVIDIA surface'],
	['nvidia-opportunities', 'internal: NVIDIA contest and event tracker with entry decisions, fed by the opportunity-watch cron'],
	['nvidia-ngc-listing', 'internal: prerequisite audit and paste-ready listing copy for the NVIDIA NGC catalog submission'],
	['nvidia-forum-browser-digital-human', 'internal: forum post drafted for the NVIDIA Developer Forums, owner-gated until posted'],
	['nvidia-nemoclaw-community-pr', 'internal: owner-gated pull request text and maintainer discussion drafted for the NVIDIA nemoclaw-community repository'],
	['nvidia-voice-agent-face-post', 'internal: forum post drafted for the NVIDIA Developer Forums, owner-gated until posted'],
	['openai-listing-channels', 'internal: submission strategy and a candid post-mortem of our own stalled Cookbook PR'],
	['okx-marketplace', 'owner-gated: names a crypto project other than $THREE'],
	['pay-skills-listing', 'internal: listing metadata, not prose'],
	['play-boot-performance', 'internal: performance runbook for the /play boot path'],
	['popular-3d-github-repos', 'internal: one-off ecosystem research sweep'],
	['pump-fun-mcp-edge', 'owner-gated: names a crypto project other than $THREE'],
	['pump-launch-repos', 'owner-gated: names a crypto project other than $THREE'],
	['pump-platform-fee', 'owner-gated: names a crypto project other than $THREE'],
	['pons-launch', 'owner-gated: names a crypto project other than $THREE'],
	['paired-coins', 'owner-gated: names a crypto project other than $THREE'],
	['robinhood-chain-markets', 'owner-gated: names a crypto project other than $THREE'],
	['solana-pumpfun', 'owner-gated: names a crypto project other than $THREE'],
	['syndication', 'internal: distribution mechanics for the announcements feed'],
	['threews-avatar-veo-script', 'internal: unposted text-to-video prompts and X drafts for a marketing video'],
	['trading-experiment', 'owner-gated: names a crypto project other than $THREE'],
	['trading-hub', 'in-flight: landed mid-session, register with its /trading page'],
	['x402-solana-july-roundup-response', 'internal: ready-to-paste X reply draft; posting is owner-gated'],
	['x402-server-facilitator-release', 'internal: owner-gated release checklist for the @three-ws/x402-server package, prepared but not executed'],
	['x-mention-bot', 'internal: operator runbook for the @-mention reply bot; public once the bot goes live (order 928)'],
	['x-content-pipeline', 'internal: owner-gated @trythreews publishing queue runbook'],
	['x-story-authoring', 'internal: how a post for the @trythreews queue is written and filmed, like x-content-pipeline'],
	['x-story-author-brief', 'internal: the brief handed to a story author, like x-story-authoring'],
	['x-article-author-brief', 'internal: the brief handed to an X Article author, like x-story-author-brief'],
	['x-archive', 'internal: marketing analytics over our own X timeline, not a reader-facing product doc'],
	['x-accounts', 'internal: which X handle is live and what the unposted drafts do about it; account operations, not a reader-facing product doc'],
	['x-account-appeal', 'internal: the founder account suspension appeal packet; account operations, not a reader-facing product doc'],
	['x-mention-avatar', 'internal: operator notes for the dry-run X mention bot avatar reply, public once the bot goes live'],
	['x-partner-series', 'internal: the daily partner spotlight format and rotation, like announcement-factory'],
	['x-reply-playbook', 'internal: the recipe for answering a basic question with a reply thread plus an X Article, like announcement-factory'],
	['run-receipts-x-reply-and-thread', 'internal: unposted draft reply and thread, public once the linked production deploy ships the /runs links it depends on'],
	['ui-lint', 'internal: operator guide for the lintapple design-system QA script, not a reader-facing product doc'],
	['standalone-repo-playbook', 'internal: the checklist for making a mirrored package discoverable by humans and LLM crawlers, written for whoever runs the mirror-promotion work'],
	['listings-registry', 'internal: generated operator tracker of every listing surface and its status; the reader-facing record is docs/listings.md'],
	['z-axis-awards-submission', 'internal: owner-gated awards entry plan with a third-party contact address, nothing in it is submitted or posted'],
	['awesome-solana-ai-submission', 'internal: one-time PR packet for the solana-foundation/awesome-solana-ai README, owner-gated to post; register in data/pages.json only if it becomes an ongoing reader-facing page'],
]);
const GENERATED_DOCS = new Set(['ALL', 'EVERYTHING', 'README']);

if (!explicitFiles.length) {
	const skip = new Set([...GENERATED_DOCS, ...UNPUBLISHED_DOCS.keys()]);
	for (const slug of unregisteredDocs(root, { declaredPages, skip })) {
		findings.push({
			file: `docs/${slug}.md`,
			line: 0,
			kind: 'unregistered-doc',
			detail: `served at /docs/${slug} but absent from data/pages.json, so no crawler can find it. Add an entry there, or add the slug to UNPUBLISHED_DOCS in this script with the reason it stays unpublished.`,
		});
	}
}

// ------------------------------------- declared docs must not be operator-only
// The build withholds every doc isPrivateDoc() names, so declaring one in
// data/pages.json advertises a page that 404s. /docs/incident-response shipped
// that way on 2026-11-25 and smoke:prod caught it after the deploy.
if (!explicitFiles.length) {
	for (const declared of declaredPrivateDocs(declaredPages)) {
		findings.push({
			file: 'data/pages.json',
			line: 0,
			kind: 'declared-private-doc',
			detail: `declares ${declared} but scripts/lib/private-docs.mjs marks that doc operator-only, so the build withholds it and the route 404s. Remove the entry, or take the doc off the private list if it is meant for readers.`,
		});
	}
}

// ------------------------------------------- declared docs must have an article
// The mirror of the check above, and the one that actually shipped a 404. Every
// /docs/<slug> route rewrites to one shell that fetches /docs/<slug>.md at
// runtime, so declaring a page in data/pages.json without writing its Markdown
// puts the slug in the sitemap, llms.txt, features.json and the changelog while
// the live route answers 404 (server/shell-pages.mjs refuses to serve a shell
// whose article is missing). That is exactly what happened to
// /docs/economy-health-dashboard: it documented the admin panel deleted in the
// security cleanup, the doc went with the panel, and the pages.json entry stayed
// behind advertising a dead page for a week.
if (!explicitFiles.length) {
	// Mirror the server's own resolution order (server/index.mjs walks
	// vercel.json top to bottom): only a slug whose FIRST matching route lands on
	// the shared docs shell needs an article. A path claimed earlier by a
	// dedicated route (/docs/world, /docs/walk/*, /docs/widgets) is a real page
	// with its own HTML and is none of this check's business.
	const orderedRoutes = (vercel.routes || [])
		// Only rewriting rules decide where a path lands. Header-only rules (the
		// leading `/(.*)` security-header pass) and `continue: true` rules match
		// everything and resolve nothing, so counting them would make the first
		// match always be the catch-all.
		.filter((r) => r.src && r.dest && !r.continue && !(typeof r.status === 'number' && r.status >= 400))
		.map((r) => {
			try {
				return { re: new RegExp(`^${r.src}$`), dest: r.dest || '' };
			} catch {
				return null;
			}
		})
		.filter(Boolean);
	// server/shell-pages.mjs: the shell probes dist/docs/<slug>.md. Two source
	// trees land there, docs/ and public/docs/ (which is copied verbatim), so an
	// article in either satisfies the route. A dot is excluded from the slug
	// there, so it can never name an article here.
	const ARTICLE_SLUG = /^[A-Za-z0-9][A-Za-z0-9_-]*(\/[A-Za-z0-9][A-Za-z0-9_-]*)*$/;
	const ARTICLE_ROOTS = ['docs', 'public/docs'];
	for (const declared of declaredPages) {
		if (!declared.startsWith('/docs/')) continue;
		const slug = declared.slice('/docs/'.length).replace(/\/+$/, '');
		if (!slug || !ARTICLE_SLUG.test(slug)) continue;
		const first = orderedRoutes.find((r) => r.re.test(declared));
		if (!first || !first.dest.startsWith('/docs/index.html')) continue;
		if (ARTICLE_ROOTS.some((base) => existsSync(resolve(root, `${base}/${slug}.md`)))) continue;
		findings.push({
			file: 'data/pages.json',
			line: 0,
			kind: 'declared-doc-without-article',
			detail: `declares ${declared} but neither docs/${slug}.md nor public/docs/${slug}.md exists, so the route 404s while the sitemap and llms.txt advertise it. Write the doc, or remove the entry.`,
		});
	}
}

// ---------------------------------------------------------------- the verdict
const byKind = findings.reduce((acc, f) => {
	(acc[f.kind] = acc[f.kind] || []).push(f);
	return acc;
}, {});

const LABEL = {
	'dead-link': 'Relative links pointing at files that do not exist',
	'dead-route': 'Site links pointing at routes that do not resolve',
	'dead-script': 'Commands naming scripts that do not exist',
	'missing-readme': 'Directories required to carry a README.md',
	'packages-index': 'packages/README.md out of step with packages/',
	'unregistered-doc': 'Public docs missing from data/pages.json (live but undiscoverable)',
	'declared-doc-without-article': 'Docs pages declared in data/pages.json with no article to serve (404)',
	'declared-private-doc': 'Docs pages declared in data/pages.json whose article is operator-only (404)',
};

if (!findings.length) {
	console.log(`docs audit: clean (${targets.length} markdown files checked).`);
	process.exit(0);
}

for (const [kind, items] of Object.entries(byKind)) {
	console.log(`\n${LABEL[kind] || kind} (${items.length}):`);
	for (const item of items) {
		console.log(`  ${item.file}${item.line ? `:${item.line}` : ''}  ${item.detail}`);
	}
}
console.log(`\ndocs audit: ${findings.length} finding(s) across ${targets.length} files.`);
process.exit(advisory ? 0 : 1);
