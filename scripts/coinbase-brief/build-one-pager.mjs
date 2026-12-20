#!/usr/bin/env node
/**
 * Renders docs/partners/coinbase-meeting-brief.md (the source of truth) into
 * docs/partners/coinbase/one-pager.html, then prints one-pager.pdf (US Letter)
 * with headless Chromium and fails unless the PDF is exactly one page.
 *
 * Edit the Markdown, never the HTML: the HTML is overwritten on every run.
 * The Markdown must keep its shape: an H1, the intro paragraphs, then the H2
 * sections "Three demos", "Also built, not yet live", "What we build on",
 * "What we ask", "Contact" and "Sources". A demo paragraph opens with its
 * name in bold and its state in italics (Live. / Proven on a fork.).
 *
 * Usage: node scripts/coinbase-brief/build-one-pager.mjs [--html-only]
 */
import { marked } from 'marked';
import { chromium } from 'playwright';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const mdPath = join(root, 'docs/partners/coinbase-meeting-brief.md');
const outDir = join(root, 'docs/partners/coinbase');
const htmlPath = join(outDir, 'one-pager.html');
const pdfPath = join(outDir, 'one-pager.pdf');
const REPO_BLOB = 'https://github.com/nirholas/three.ws/blob/main/docs/partners/';

const SECTIONS = ['Three demos', 'Also built, not yet live', 'What we build on', 'What we ask', 'Contact', 'Sources'];

// Links in the Markdown are relative to docs/partners/. The HTML lives one
// level down and is also read as a printout, so docs links become absolute
// GitHub links and the image path drops its folder.
function rewriteHref(href) {
	if (/^(https?:|mailto:|#)/.test(href)) return href;
	if (href.startsWith('coinbase/')) return href.slice('coinbase/'.length);
	return REPO_BLOB + href;
}


const STATUS = { 'Live.': 'live', 'Proven on a fork.': 'fork' };
function withStatus(html) {
	return html.replace(/<em>(Live\.|Proven on a fork\.)<\/em>/g, (_, label) => `<span class="status ${STATUS[label]}">${label.replace(/\.$/, '')}</span>`);
}

const md = await readFile(mdPath, 'utf8');
const tokens = marked.lexer(md);
marked.walkTokens(tokens, (t) => {
	if (t.type === 'link' || t.type === 'image') t.href = rewriteHref(t.href);
});

const title = tokens.find((t) => t.type === 'heading' && t.depth === 1)?.text;
if (!title) throw new Error('the brief needs an H1 title');

const intro = [];
const sections = new Map();
let current = null;
for (const t of tokens) {
	if (t.type === 'heading' && t.depth === 1) continue;
	if (t.type === 'heading' && t.depth === 2) {
		current = t.text;
		sections.set(current, []);
		continue;
	}
	if (t.type === 'space') continue;
	(current ? sections.get(current) : intro).push(t);
}
const missing = SECTIONS.filter((name) => !sections.has(name));
if (missing.length) throw new Error(`the brief is missing sections: ${missing.join(', ')}`);

const html = (list) => withStatus(marked.parser(list));
const [dateLine, ...introRest] = intro;

// Each demo is one paragraph. An image paragraph becomes the section's shot,
// captioned with its alt text.
const demos = [];
let shot = '';
for (const t of sections.get('Three demos')) {
	const image = t.type === 'paragraph' && t.tokens.length === 1 && t.tokens[0].type === 'image' ? t.tokens[0] : null;
	if (image) shot = `<figure><img src="${image.href}" alt="${image.text}"><figcaption>${image.text}</figcaption></figure>`;
	else demos.push(`<article class="demo">${html([t])}</article>`);
}
const demoCards = demos.join('\n\t\t\t\t');

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>three.ws: Coinbase meeting brief</title>
<!--
	Generated from docs/partners/coinbase-meeting-brief.md. Do not edit by hand.
	Rebuild: node scripts/coinbase-brief/build-one-pager.mjs
	Every number carries its source and date in the Sources list of the Markdown.
-->
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
	@page { size: Letter; margin: 0; }
	:root {
		--bg: #08090d;
		--ink: #f2f3f5;
		--ink-dim: #a3a9b6;
		--paper: #ffffff;
		--paper-ink: #0d0f14;
		--paper-dim: #545b69;
		--rule: #e3e5ea;
		--green: #15803d;
		--blue: #1d4ed8;
		--display: 'Space Grotesk', 'Segoe UI', system-ui, sans-serif;
		--body: 'Inter', 'Segoe UI', system-ui, sans-serif;
		--mono: 'JetBrains Mono', 'Cascadia Code', Consolas, monospace;
	}
	* { box-sizing: border-box; }
	html, body { margin: 0; background: #d9dbe0; }
	body { font-family: var(--body); color: var(--paper-ink); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
	.page { width: 8.5in; height: 11in; margin: 0 auto; background: var(--paper); display: flex; flex-direction: column; overflow: hidden; }
	@media screen { .page { margin: 24px auto; box-shadow: 0 8px 40px rgba(0,0,0,.18); } }
	a { color: inherit; text-decoration: none; border-bottom: 1px solid #b9bec9; }
	a:hover, a:focus-visible { border-bottom-color: currentColor; outline: none; }
	code { font-family: var(--mono); font-size: 0.92em; }
	p { margin: 0; }

	header { background: var(--bg); color: var(--ink); padding: 0.4in 0.5in 0.32in; }
	header .lockup { height: 26px; display: block; margin-bottom: 14px; }
	header h1 { font-family: var(--display); font-weight: 700; font-size: 25px; line-height: 1.12; letter-spacing: -0.01em; margin: 0 0 6px; }
	header .date { font-size: 10px; color: var(--ink-dim); margin-bottom: 10px; }
	header .intro p { font-size: 12px; line-height: 1.55; color: #d0d4dc; max-width: 6.6in; }
	header a { border-bottom-color: rgba(255,255,255,.35); }
	header code { color: var(--ink); }

	h2 { font-family: var(--display); font-size: 12px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; margin: 0 0 7px; }
	sup { font-size: 0.7em; line-height: 0; color: var(--paper-dim); }

	.demos { padding: 0.22in 0.5in 0.16in; border-bottom: 1px solid var(--rule); }
	.demo-grid { display: grid; grid-template-columns: 2.35in 1fr; gap: 0.26in; align-items: start; }
	.demo-list { display: grid; gap: 9px; }
	.demo { font-size: 11px; line-height: 1.52; padding-top: 9px; border-top: 1px solid var(--rule); }
	.demo:first-child { padding-top: 0; border-top: 0; }
	.demo strong { font-family: var(--display); font-size: 13px; font-weight: 700; display: inline-block; margin-right: 4px; }
	.demos figure { margin: 0; }
	.demos figure img { width: 100%; aspect-ratio: 487 / 520; object-fit: cover; border-radius: 10px; display: block; background: #181b24; }
	.demos figcaption { font-size: 8.4px; color: var(--paper-dim); margin-top: 4px; }
	.status { font-family: var(--mono); font-size: 7.8px; letter-spacing: 0.04em; text-transform: uppercase; padding: 1px 5px; border-radius: 3px; white-space: nowrap; vertical-align: 2px; }
	.status.live { color: var(--green); background: #e9f8ef; }
	.status.fork { color: var(--blue); background: #e8eefc; }

	main { padding: 0.26in 0.5in 0; display: grid; grid-template-columns: 1fr 1fr; gap: 0.32in; flex: 1; }
	main section + section { margin-top: 14px; }
	main p { font-size: 10.8px; line-height: 1.5; }
	main ul, main ol { margin: 0; padding: 0; }
	main ul { list-style: none; }
	main li { font-size: 10.8px; line-height: 1.45; padding: 6px 0; border-top: 1px solid var(--rule); }
	main ol { list-style: none; counter-reset: ask; }
	main ol li { counter-increment: ask; padding-left: 20px; position: relative; }
	main ol li::before { content: counter(ask); position: absolute; left: 0; top: 5px; font-family: var(--mono); font-size: 8.6px; color: var(--paper-dim); }
	.asks > p { margin-bottom: 7px; color: var(--paper-dim); }

	footer { padding: 0.16in 0.5in 0.3in; display: grid; grid-template-columns: 1fr 1.6fr; gap: 0.32in; align-items: end; }
	.contact { background: var(--bg); color: var(--ink); border-radius: 10px; padding: 12px 16px; }
	.contact h2 { margin-bottom: 4px; }
	.contact p { font-size: 9.8px; line-height: 1.6; color: #d0d4dc; }
	.contact a { color: var(--ink); border-bottom-color: rgba(255,255,255,.35); }
	.sources h2 { font-size: 9px; color: var(--paper-dim); margin-bottom: 3px; }
	.sources ol { margin: 0; padding-left: 14px; }
	.sources li { font-size: 7.8px; line-height: 1.45; color: var(--paper-dim); }

	@media screen and (max-width: 860px) {
		html, body { background: var(--paper); }
		.page { width: auto; height: auto; margin: 0; box-shadow: none; }
		header, .demos, main, footer { padding-left: 16px; padding-right: 16px; }
		header h1 { font-size: 22px; }
		header .intro p, .demo, main p, main li { font-size: 14px; }
		.demo strong { font-size: 16px; }
		.sources li { font-size: 12px; }
		.contact p { font-size: 14px; }
		.demo-grid, main, footer { grid-template-columns: 1fr; gap: 18px; }
		.demos figure img { aspect-ratio: 4 / 3; }
		main { padding-top: 18px; }
		footer { padding-bottom: 24px; }
	}
</style>
</head>
<body>
<div class="page">
	<header>
		<img class="lockup" src="../../../public/brand/three-ws-lockup-on-dark.png" alt="three.ws">
		<h1>${marked.parseInline(title)}</h1>
		<div class="date">${marked.parseInline(dateLine.text)}</div>
		<div class="intro">${html(introRest)}</div>
	</header>

	<section class="demos">
		<h2>Three demos</h2>
		<div class="demo-grid">
			${shot}
			<div class="demo-list">
				${demoCards}
			</div>
		</div>
	</section>

	<main>
		<div>
			<section>
				<h2>Also built, not yet live</h2>
				${html(sections.get('Also built, not yet live'))}
			</section>
			<section>
				<h2>What we build on</h2>
				${html(sections.get('What we build on'))}
			</section>
		</div>
		<section class="asks">
			<h2>What we ask</h2>
			${html(sections.get('What we ask'))}
		</section>
	</main>

	<footer>
		<div class="contact">
			<h2>Contact</h2>
			${html(sections.get('Contact'))}
		</div>
		<div class="sources">
			<h2>Sources</h2>
			${html(sections.get('Sources'))}
		</div>
	</footer>
</div>
</body>
</html>
`;

await mkdir(outDir, { recursive: true });
await writeFile(htmlPath, page);
console.log(`one-pager.html -> ${htmlPath}`);
if (process.argv.includes('--html-only')) process.exit(0);

const browser = await chromium.launch();
try {
	const tab = await browser.newPage();
	const failed = [];
	tab.on('requestfailed', (r) => failed.push(`${r.url()} (${r.failure()?.errorText})`));
	tab.on('response', (r) => {
		if (r.status() >= 400) failed.push(`${r.url()} (HTTP ${r.status()})`);
	});
	await tab.goto(pathToFileURL(htmlPath).href, { waitUntil: 'networkidle' });
	await tab.evaluate(() => document.fonts.ready);
	const broken = await tab.evaluate(() =>
		[...document.images].filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src),
	);
	if (broken.length || failed.length) throw new Error(`one-pager has missing resources:\n${[...broken, ...failed].join('\n')}`);
	const overflow = await tab.evaluate(() => {
		const box = document.querySelector('.page');
		return box.scrollHeight - box.clientHeight;
	});
	if (overflow > 0) throw new Error(`content overflows the Letter page by ${overflow}px; cut words in the Markdown`);
	await tab.emulateMedia({ media: 'print' });
	await tab.pdf({ path: pdfPath, format: 'Letter', printBackground: true, preferCSSPageSize: true });
} finally {
	await browser.close();
}

const pdf = (await readFile(pdfPath)).toString('latin1');
const pages = (pdf.match(/\/Type\s*\/Page(?!s)/g) || []).length;
const { size } = await stat(pdfPath);
console.log(`one-pager.pdf: ${pages} page(s), ${(size / 1024).toFixed(0)} KB -> ${pdfPath}`);
if (pages !== 1) {
	console.error(`expected exactly 1 page, got ${pages}`);
	process.exit(1);
}
