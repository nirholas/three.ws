#!/usr/bin/env node
// Builds a local research corpus of IBM's public quantum and cryptography
// material, for the IBM Quantum partnership research in
// docs/research/ibm-quantum-partnership-2026-12.md.
//
// Sources:
//   site   every page in https://www.ibm.com/quantum/sitemap.xml (platform,
//          network, quantum-safe, ~250 blog posts), plus IBM's quantum-safe
//          and cryptography pages elsewhere on ibm.com, plus one hop of
//          related links found on those pages.
//   docs   IBM Docs (ibm.com/docs) cryptography and quantum-safe topic trees:
//          IBM i 7.4 Cryptography, Quantum Safe Explorer, Guardium
//          Cryptography Manager, Guardium Quantum Safe. Crawled breadth-first
//          inside each tree.
//   qiskit the IBM Quantum Platform documentation itself, which IBM publishes
//          under Apache-2.0 at github.com/Qiskit/documentation (sparse clone).
//
// ibm.com/docs answers 403 to many datacenter IP ranges (this workstation
// included). Every page is tried direct first, then through the Internet
// Archive's raw snapshot. Anything neither reaches is listed as `blocked` in
// the manifest: rerun the script from a residential connection and it fills
// exactly those gaps (pages already saved are skipped unless --refresh).
//
// Output (gitignored, IBM copyright, local research use only):
//   datasets/ibm-quantum/raw/{site,docs}/*.md   one file per page, front matter
//   datasets/ibm-quantum/files/                 PDFs linked from crawled pages
//   datasets/ibm-quantum/qiskit-documentation/  sparse git clone
//   datasets/ibm-quantum/corpus/*.md            one concatenated volume per source
//   datasets/ibm-quantum/manifest.json          every URL, status, how it was fetched
//   datasets/ibm-quantum/x/                     drop exported IBM X posts here
//
//   node scripts/scrape-ibm-quantum.mjs [--only site,docs,qiskit] [--refresh]
//                                       [--concurrency 4] [--no-wayback]

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { JSDOM, VirtualConsole } from 'jsdom';
import TurndownService from 'turndown';
import { gfm } from '@joplin/turndown-plugin-gfm';
import pLimit from 'p-limit';

const root = process.cwd();
const outDir = join(root, 'datasets', 'ibm-quantum');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i > -1 ? args[i + 1] : fallback;
};
const only = new Set(opt('only', 'site,docs,qiskit').split(','));
const refresh = flag('refresh');
const useWayback = !flag('no-wayback');
const concurrency = Number(opt('concurrency', 4));

const UA =
	'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

// Pages on ibm.com outside /quantum that cover quantum-safe cryptography.
const SITE_SEEDS = [
	'https://www.ibm.com/quantum',
	'https://www.ibm.com/quantum/quantum-safe',
	'https://www.ibm.com/products/guardium-quantum-safe',
	'https://www.ibm.com/products/guardium-cryptography-manager',
	'https://www.ibm.com/think/topics/quantum-safe-cryptography',
	'https://www.ibm.com/think/topics/post-quantum-cryptography',
	'https://www.ibm.com/think/topics/cryptography',
	'https://www.ibm.com/think/topics/encryption',
	'https://www.ibm.com/think/topics/quantum-computing',
	'https://www.ibm.com/think/topics/crypto-agility',
	'https://www.ibm.com/think/topics/quantum-cryptography',
];

// Links found on crawled site pages are followed one hop when they match.
const SITE_FOLLOW =
	/^https:\/\/www\.ibm\.com\/(quantum(\/|$)|think\/topics\/[^/?#]*(quantum|crypt|pqc|encryption|key-management|hsm)|products\/guardium-(quantum-safe|cryptography-manager)|new\/announcements\/[^/?#]*quantum)/i;

// IBM Docs trees. `scope` keeps the crawl inside the tree.
const DOC_TREES = [
	{
		name: 'ibm-i-7.4-cryptography',
		seeds: [
			'https://www.ibm.com/docs/en/i/7.4.0?topic=cryptography-concepts',
			'https://www.ibm.com/docs/en/ssw_ibm_i_74/rzajc/rzajcoverview.htm',
			'https://www.ibm.com/docs/en/ssw_ibm_i_74/pdf/rzajcpdf.pdf',
		],
		scope: (u) =>
			/\/docs\/en\/ssw_ibm_i_74\/rzajc\//.test(u) ||
			(/\/docs\/en\/i\/7\.4(\.0)?\?topic=/.test(u) &&
				/crypt|coprocessor|keystore|key-|-key|master|cca|pin-|certificate|hash|cipher|random/i.test(u)),
	},
	{
		name: 'quantum-safe-explorer',
		seeds: ['https://www.ibm.com/docs/en/quantum-safe/quantum-safe-explorer/2.x?topic=quantum-safe-explorer-overview'],
		scope: (u) => /\/docs\/en\/quantum-safe\//.test(u),
	},
	{
		name: 'guardium-cryptography-manager',
		seeds: ['https://www.ibm.com/docs/en/guardium-cm/2.0.x?topic=profiles-quantum-safe-explorer-import'],
		scope: (u) => /\/docs\/en\/guardium-cm\//.test(u),
	},
	{
		name: 'guardium-quantum-safe',
		seeds: ['https://www.ibm.com/docs/en/gdsc/3.x?topic=protocols-guardium-quantum-safe'],
		scope: (u) => /\/docs\/en\/gdsc\/3\.x\?topic=.*quantum/i.test(u),
	},
];
const DOCS_MAX_PAGES_PER_TREE = Number(opt('docs-max', 400));

const QISKIT_REPO = 'https://github.com/Qiskit/documentation';
const QISKIT_PATHS = ['docs/guides', 'docs/tutorials', 'learning', 'README.md', 'LICENSE'];

// ---------------------------------------------------------------- fetching

const OFFLINE_MARKERS = ['Internet Archive: Temporarily Offline', 'IBM notice: The page you requested cannot be displayed'];

async function get(url, { binary = false } = {}) {
	let last;
	for (let attempt = 0; attempt < 3; attempt++) {
		try {
			const res = await fetch(url, {
				headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,application/pdf,*/*', 'accept-language': 'en-US,en;q=0.9' },
				redirect: 'follow',
				signal: AbortSignal.timeout(60_000),
			});
			if (res.status === 429 || res.status >= 500) {
				last = { status: res.status, finalUrl: res.url };
				await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
				continue;
			}
			const type = res.headers.get('content-type') || '';
			const body = binary || type.includes('pdf') ? Buffer.from(await res.arrayBuffer()) : await res.text();
			return { status: res.status, finalUrl: res.url, type, body };
		} catch (err) {
			last = { status: 0, error: err.message };
			await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
		}
	}
	return last;
}

function blockedBody(r) {
	return typeof r.body === 'string' && OFFLINE_MARKERS.some((m) => r.body.includes(m));
}

// Direct first, then the Internet Archive's raw (`id_`) snapshot nearest 2026.
async function fetchPage(url) {
	const direct = await get(url);
	if (direct?.status === 200 && !blockedBody(direct)) return { ...direct, via: 'direct' };
	if (!useWayback) return { ...(direct || {}), via: 'direct', failed: true };
	const wb = await get(`https://web.archive.org/web/2026id_/${url}`);
	if (wb?.status === 200 && !blockedBody(wb)) {
		const ts = wb.finalUrl?.match(/\/web\/(\d{14})id_\//)?.[1];
		return { ...wb, via: `wayback:${ts || 'unknown'}` };
	}
	return { status: direct?.status ?? 0, via: 'none', failed: true, waybackStatus: wb?.status ?? 0 };
}

// ---------------------------------------------------------------- extraction

const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' });
turndown.use(gfm);
turndown.remove(['script', 'style', 'noscript', 'iframe', 'svg', 'form', 'button']);

const quiet = new VirtualConsole();

// IBM Docs serves IBM i topics at /docs/en/i/7.4.0?topic=<slug>, but the article
// HTML links its siblings relative to the content folder
// /docs/en/ssw_ibm_i_74/<component>/. The folder is named after the component
// prefix of the tree's start page (<link rel="Start" href="rzajcoverview.htm">).
function docsBaseFor(html, url) {
	if (!/\/docs\/en\/i\/7\.4(\.0)?\?topic=/.test(url)) return null;
	const start = html.match(/<link[^>]+rel="Start"[^>]+href="(rz[a-z]{3})[a-z0-9]*\.htm"/i)?.[1];
	return start ? `https://www.ibm.com/docs/en/ssw_ibm_i_74/${start}/` : null;
}

function extract(html, url) {
	const base = docsBaseFor(html, url);
	if (base && !/<base\s/i.test(html)) html = html.replace(/<head[^>]*>/i, (h) => `${h}<base href="${base}">`);
	const dom = new JSDOM(html, { url, virtualConsole: quiet });
	const doc = dom.window.document;
	const title = (doc.querySelector('h1')?.textContent || doc.title || url).replace(/\s+/g, ' ').trim();
	const published =
		doc.querySelector('meta[property="article:published_time"]')?.content ||
		doc.querySelector('meta[name="dcterms.date"]')?.content ||
		doc.querySelector('time[datetime]')?.getAttribute('datetime') ||
		'';
	const description = doc.querySelector('meta[name="description"]')?.content || '';

	const links = new Set();
	for (const a of doc.querySelectorAll('a[href]')) {
		try {
			const abs = new URL(a.getAttribute('href'), url);
			abs.hash = '';
			if (abs.hostname.endsWith('web.archive.org')) {
				const inner = abs.pathname.match(/\/web\/\d+(?:id_)?\/(https?:\/\/.+)$/)?.[1];
				if (inner) links.add(inner + abs.search);
				continue;
			}
			links.add(abs.toString());
		} catch {
			// unparseable href: skip it
		}
	}

	for (const sel of ['header', 'footer', 'nav', '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]', '.ibm-masthead', '#ibm-footer-module', 'aside[aria-label*="Table of contents" i]']) {
		for (const el of doc.querySelectorAll(sel)) el.remove();
	}
	// Landing pages nest small <article> cards (testimonials, case studies)
	// inside <main>, so an article is only the content when it holds most of
	// the page's text. Blog posts and docs topics pass that test.
	const container = doc.querySelector('main') || doc.querySelector('[role="main"]') || doc.body;
	const textLen = (el) => (el?.textContent || '').replace(/\s+/g, ' ').length;
	const article = [...doc.querySelectorAll('article')].sort((a, b) => textLen(b) - textLen(a))[0];
	const main = article && textLen(article) >= 0.6 * textLen(container) ? article : container;
	const markdown = turndown
		.turndown(main?.innerHTML || '')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
	return { title, published, description, markdown, links: [...links] };
}

// ---------------------------------------------------------------- storage

function slugFor(url) {
	const u = new URL(url);
	const topic = u.searchParams.get('topic');
	const base = (u.pathname.replace(/^\/+|\/+$/g, '') || 'index').replace(/[^a-z0-9._-]+/gi, '_');
	const slug = topic ? `${base}__${topic.replace(/[^a-z0-9._-]+/gi, '_')}` : base;
	if (slug.length <= 140) return slug;
	return slug.slice(0, 120) + '_' + createHash('sha1').update(url).digest('hex').slice(0, 10);
}

function yamlString(s) {
	return JSON.stringify(String(s ?? ''));
}

function savePage(kind, url, page, extracted) {
	const dir = join(outDir, 'raw', kind);
	mkdirSync(dir, { recursive: true });
	const file = join(dir, `${slugFor(url)}.md`);
	const fm = [
		'---',
		`source_url: ${yamlString(url)}`,
		`title: ${yamlString(extracted.title)}`,
		`published: ${yamlString(extracted.published)}`,
		`description: ${yamlString(extracted.description)}`,
		`fetched_via: ${yamlString(page.via)}`,
		`fetched_at: ${yamlString(new Date().toISOString())}`,
		'copyright: "IBM Corp. Local research copy: do not redistribute or commit."',
		'---',
		'',
		`# ${extracted.title}`,
		'',
		extracted.markdown,
		'',
	].join('\n');
	writeFileSync(file, fm);
	return file.replace(root + '/', '');
}

function saveFile(url, page) {
	const dir = join(outDir, 'files');
	mkdirSync(dir, { recursive: true });
	const name = slugFor(url).replace(/(\.pdf)?$/i, '.pdf');
	const file = join(dir, name);
	writeFileSync(file, page.body);
	return file.replace(root + '/', '');
}

const manifestPath = join(outDir, 'manifest.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { pages: {} };

function alreadyHave(url) {
	const m = manifest.pages[url];
	return !refresh && m && m.status === 'saved' && m.file && existsSync(join(root, m.file));
}

// ---------------------------------------------------------------- crawl

async function crawl(kind, frontier, { follow, maxPages = Infinity, maxDepth = 1, label }) {
	const limit = pLimit(concurrency);
	const seen = new Set(frontier.map((f) => f.url));
	let processed = 0;
	let saved = 0;
	let blocked = 0;
	let queue = frontier;

	while (queue.length && processed < maxPages) {
		const next = [];
		const batch = queue.slice(0, maxPages - processed);
		await Promise.all(
			batch.map(({ url, depth }) =>
				limit(async () => {
					processed++;
					const isPdf = /\.pdf($|\?)/i.test(url);
					if (alreadyHave(url)) {
						saved++;
						return;
					}
					const page = await fetchPage(url);
					if (page.failed) {
						blocked++;
						manifest.pages[url] = { kind, tree: label, status: 'blocked', http: page.status, wayback: page.waybackStatus };
						return;
					}
					if (isPdf || (page.type || '').includes('pdf')) {
						const file = saveFile(url, page);
						manifest.pages[url] = { kind, tree: label, status: 'saved', via: page.via, file, bytes: page.body.length };
						saved++;
						return;
					}
					const ex = extract(page.body, page.finalUrl?.includes('web.archive.org') ? url : page.finalUrl || url);
					if (ex.markdown.length < 200) {
						manifest.pages[url] = { kind, tree: label, status: 'empty', via: page.via, title: ex.title };
						return;
					}
					const file = savePage(kind, url, page, ex);
					manifest.pages[url] = { kind, tree: label, status: 'saved', via: page.via, file, title: ex.title, published: ex.published, words: ex.markdown.split(/\s+/).length };
					saved++;
					if (depth < maxDepth) {
						for (const link of ex.links) {
							if (seen.has(link) || !follow(link)) continue;
							seen.add(link);
							next.push({ url: link, depth: depth + 1 });
						}
					}
				}),
			),
		);
		queue = next;
		writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
		console.log(`[${label}] processed ${processed}, saved ${saved}, blocked ${blocked}, queued ${next.length}`);
	}
	return { processed, saved, blocked };
}

async function crawlSite() {
	const sm = await get('https://www.ibm.com/quantum/sitemap.xml');
	if (sm?.status !== 200) throw new Error(`ibm.com/quantum sitemap answered ${sm?.status}`);
	const fromSitemap = [...sm.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
	const urls = [...new Set([...SITE_SEEDS, ...fromSitemap])];
	console.log(`[site] ${fromSitemap.length} sitemap URLs + ${SITE_SEEDS.length} seeds`);
	return crawl('site', urls.map((url) => ({ url, depth: 0 })), {
		follow: (u) => SITE_FOLLOW.test(u) || /^https:\/\/www\.ibm\.com\/(downloads\/documents|quantum)\/.*\.pdf$/i.test(u),
		maxDepth: 1,
		label: 'site',
	});
}

async function crawlDocs() {
	const results = {};
	for (const tree of DOC_TREES) {
		results[tree.name] = await crawl('docs', tree.seeds.map((url) => ({ url, depth: 0 })), {
			follow: tree.scope,
			maxDepth: 6,
			maxPages: DOCS_MAX_PAGES_PER_TREE,
			label: tree.name,
		});
	}
	return results;
}

function syncQiskit() {
	const dir = join(outDir, 'qiskit-documentation');
	if (!existsSync(join(dir, '.git'))) {
		execFileSync('git', ['clone', '--depth', '1', '--filter=blob:none', '--sparse', QISKIT_REPO, dir], { stdio: 'inherit' });
	} else {
		execFileSync('git', ['-C', dir, 'pull', '--ff-only'], { stdio: 'inherit' });
	}
	execFileSync('git', ['-C', dir, 'sparse-checkout', 'set', '--no-cone', ...QISKIT_PATHS.map((p) => `/${p}`)], { stdio: 'inherit' });
	const head = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
	const count = execFileSync('git', ['-C', dir, 'ls-files', '--', ...QISKIT_PATHS], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).split('\n').filter((f) => /\.(mdx?|ipynb)$/.test(f)).length;
	manifest.qiskit = { repo: QISKIT_REPO, commit: head, files: count, license: 'Apache-2.0', synced_at: new Date().toISOString() };
	console.log(`[qiskit] ${count} guide/tutorial/learning files at ${head.slice(0, 10)}`);
}

// One concatenated volume per source, so the corpus can be read, grepped or
// loaded into a notebook in a single file.
function buildCorpus() {
	const corpusDir = join(outDir, 'corpus');
	mkdirSync(corpusDir, { recursive: true });
	for (const kind of ['site', 'docs']) {
		const dir = join(outDir, 'raw', kind);
		if (!existsSync(dir)) continue;
		const files = readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
		const parts = files.map((f) => readFileSync(join(dir, f), 'utf8').replace(/^---[\s\S]*?---\n/, (fm) => {
			const src = fm.match(/source_url: "([^"]+)"/)?.[1] || f;
			const pub = fm.match(/published: "([^"]*)"/)?.[1];
			return `\n\n---\n\nSource: ${src}${pub ? ` (published ${pub})` : ''}\n`;
		}));
		const header = `# IBM ${kind === 'site' ? 'Quantum and quantum-safe web pages' : 'Docs: cryptography and quantum-safe'}\n\n${files.length} pages, built ${new Date().toISOString()}. IBM copyright, local research copy.\n`;
		writeFileSync(join(corpusDir, `ibm-${kind}.md`), header + parts.join('\n'));
		console.log(`[corpus] ibm-${kind}.md: ${files.length} pages`);
	}
}

function writeReadme() {
	const xDir = join(outDir, 'x');
	mkdirSync(xDir, { recursive: true });
	const readme = `# IBM quantum and cryptography research corpus

Local, gitignored research copy of IBM's public material. Built by
\`node scripts/scrape-ibm-quantum.mjs\`; the write-up it feeds is
\`docs/research/ibm-quantum-partnership-2026-12.md\`.

- \`raw/site/\`: ibm.com/quantum (sitemap), quantum-safe product and Think pages.
- \`raw/docs/\`: IBM Docs cryptography and quantum-safe trees.
- \`files/\`: PDFs linked from those pages.
- \`qiskit-documentation/\`: IBM Quantum Platform docs (Apache-2.0, sparse clone).
- \`corpus/\`: one concatenated Markdown volume per source.
- \`manifest.json\`: every URL with status \`saved\`, \`blocked\` or \`empty\`, and how it was fetched.
- \`x/\`: drop exported IBM X posts here (JSON, JSONL or CSV, any of @IBM,
  @IBMQuantum, @IBMResearch, @qiskit). Keep the export's own field names.

ibm.com/docs refuses many datacenter IPs. Pages marked \`blocked\` are retried
on the next run; run it from a residential connection to fill them.

Everything here except \`qiskit-documentation/\` is IBM copyright. Do not commit
or republish it.
`;
	writeFileSync(join(outDir, 'README.md'), readme);
}

mkdirSync(outDir, { recursive: true });
writeReadme();
const summary = {};
if (only.has('site')) summary.site = await crawlSite();
if (only.has('docs')) summary.docs = await crawlDocs();
if (only.has('qiskit')) syncQiskit();
buildCorpus();
manifest.last_run = { at: new Date().toISOString(), summary };
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
const all = Object.values(manifest.pages);
console.log(
	`done: ${all.filter((p) => p.status === 'saved').length} saved, ${all.filter((p) => p.status === 'blocked').length} blocked, ${all.filter((p) => p.status === 'empty').length} empty. Manifest: ${manifestPath.replace(root + '/', '')}`,
);
