#!/usr/bin/env node
// Render the graphs from scripts/material-graph-eval.mjs into one contact
// sheet (rows are prompts, columns are lanes), with the product's compiler and
// the Nodes tab preview stage, so the lanes can be compared by eye.
//
// Needs the Vite dev server running WITHOUT any xAI key (it only serves
// modules), bound to 127.0.0.1:
//
//   node scripts/material-graph-render.mjs --base http://127.0.0.1:5038 \
//     --out /tmp/mg-eval /tmp/mg-eval/results-*.json
//
// Writes <out>/contact-sheet.html (every prompt) and <out>/contact-sheet-<n>.png
// (pages of --per-page prompts, default 6).

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

function arg(name, fallback) {
	const i = process.argv.indexOf(`--${name}`);
	return i === -1 ? fallback : process.argv[i + 1];
}

const base = arg('base', 'http://127.0.0.1:5038');
const outDir = arg('out', 'tmp/material-graph-eval');
const files = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !all[i - 1]?.startsWith('--'));
const records = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')));
const lanes = [...new Set(records.map((r) => r.lane))];
const prompts = [...new Set(records.map((r) => r.prompt))];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
	const page = await browser.newPage();
	page.on('pageerror', (e) => process.stderr.write(`page error: ${e.message}\n`));
	await page.goto(`${base}/scripts/lib/material-graph-render-page.js`, { waitUntil: 'load', timeout: 300_000 });
	await page.setContent('<!doctype html><body style="margin:0;background:#111"></body>');
	const { backend, out } = await page.evaluate(
		async ({ url, graphs }) => (await import(url)).renderGraphs(graphs),
		{ url: `${base}/scripts/lib/material-graph-render-page.js`, graphs: records.map((r) => r.graph || null) },
	);
	records.forEach((r, i) => Object.assign(r, { render: out[i] }));

	const cell = (r) => {
		if (!r) return '<td class="miss">not run</td>';
		const meta = `${r.ok ? '' : 'INVALID '}${r.repaired ? 'repaired ' : ''}${(r.ms / 1000).toFixed(1)}s $${r.usd.toFixed(4)} ${r.nodes ?? '-'}n`;
		const img = r.render?.png ? `<img src="${r.render.png}">` : `<div class="err">${esc(r.render?.error || r.errors?.[0]?.message || 'failed')}</div>`;
		return `<td>${img}<div class="m">${esc(meta)}</div></td>`;
	};
	const sheet = (rows) => `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#111;color:#ddd;font:12px system-ui}table{border-collapse:collapse}
td,th{border:1px solid #333;padding:4px;vertical-align:top;text-align:center}th{background:#1b1b1b}
td.p{max-width:150px;text-align:left}img{width:160px;height:160px;display:block;background:repeating-conic-gradient(#555 0 25%,#2a2a2a 0 50%) 0 0/20px 20px}.m{color:#999;font-size:11px}
.err{width:160px;height:160px;color:#f88;font-size:11px;overflow:hidden}</style>
<p style="padding:4px 8px">Backend: ${esc(backend)}. Rows are prompts, columns are lanes.</p>
<table><tr><th>prompt</th>${lanes.map((l) => `<th>${esc(l)}</th>`).join('')}</tr>
${rows.map((p) => `<tr><td class="p">${esc(p)}</td>${lanes.map((l) => cell(records.find((r) => r.lane === l && r.prompt === p))).join('')}</tr>`).join('\n')}
</table>`;
	writeFileSync(join(outDir, 'contact-sheet.html'), sheet(prompts));
	await page.setViewportSize({ width: 180 + lanes.length * 172, height: 800 });
	// One PNG per page of prompts, small enough to read at full size.
	const perPage = Number(arg('per-page', 6));
	for (let i = 0; i * perPage < prompts.length; i++) {
		await page.setContent(sheet(prompts.slice(i * perPage, (i + 1) * perPage)));
		await page.screenshot({ path: join(outDir, `contact-sheet-${i + 1}.png`), fullPage: true });
	}
	const failed = records.filter((r) => r.graph && !r.render?.png);
	console.log(`rendered ${records.filter((r) => r.render?.png).length}/${records.length} on ${backend}; ${records.filter((r) => !r.graph).length} had no valid graph, ${failed.length} failed to compile`);
	for (const r of failed) console.log(`  ${r.lane} | ${r.prompt}: ${r.render?.error}`);
	console.log(`wrote ${join(outDir, 'contact-sheet.html')} and contact-sheet-<n>.png`);
} finally {
	await browser.close();
}
