// scripts/forge-perf-budget.mjs holds /forge's first-load script to a budget.
// These pin what it counts: script tags, modulepreload links and static imports
// followed transitively, never dynamic imports; and that a page loading a
// script the build lacks, or one over budget, fails the check.

import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
	FORGE_FIRST_LOAD_BUDGET_GZ,
	distReader,
	forgePageIn,
	gzipSize,
	measureFirstLoad,
	measureUrl,
} from '../scripts/forge-perf-budget.mjs';

function makeDist(files) {
	const dir = mkdtempSync(path.join(tmpdir(), 'forge-budget-'));
	for (const [rel, text] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		writeFileSync(path.join(dir, rel), text);
	}
	return dir;
}

const PAGE = `<!doctype html><html><head>
<script type="module" crossorigin src="/assets/forge-abc.js"></script>
<link rel="modulepreload" crossorigin href="/assets/shared-def.js">
</head><body><script src="/nav.js" defer></script></body></html>`;

const FILES = {
	'forge.html': PAGE,
	'assets/forge-abc.js': 'import"./shared-def.js";import{a}from"./util-1.js";const t=()=>import("./tools-xyz.js");console.log(a,t);',
	'assets/shared-def.js': 'export const s=1;',
	'assets/util-1.js': 'export const a=2;',
	'assets/tools-xyz.js': 'import"./three-core.js";export const heavy=1;',
	'assets/three-core.js': 'x'.repeat(5000),
	'nav.js': 'console.log("nav")',
};

describe('forge perf budget', () => {
	it('counts tags, preloads and static imports, never a dynamic import', () => {
		const dist = makeDist(FILES);
		const r = measureFirstLoad(FILES['forge.html'], distReader(dist));
		expect(r.files.map((f) => f.url).sort()).toEqual(
			['/assets/forge-abc.js', '/assets/shared-def.js', '/assets/util-1.js', '/nav.js'].sort(),
		);
		expect(r.gz).toBe(r.files.reduce((n, f) => n + gzipSize(FILES[f.url.slice(1)]), 0));
		expect(r.files.every((f) => !f.missing)).toBe(true);
	});

	it('flags a script the page loads that the build does not contain', () => {
		const { 'assets/util-1.js': _gone, ...rest } = FILES;
		const dist = makeDist(rest);
		const r = measureFirstLoad(rest['forge.html'], distReader(dist));
		expect(r.files.filter((f) => f.missing).map((f) => f.url)).toEqual(['/assets/util-1.js']);
	});

	it('finds the page in a full build or a single-page build', () => {
		expect(forgePageIn(makeDist({ 'forge.html': PAGE }))).toMatch(/forge\.html$/);
		expect(forgePageIn(makeDist({ 'pages/forge.html': PAGE }))).toMatch(/pages\/forge\.html$/);
		expect(forgePageIn(makeDist({ 'index.html': PAGE }))).toBeNull();
	});

	it('never reads outside the dist directory', () => {
		const dist = makeDist(FILES);
		expect(distReader(dist)('/../../etc/passwd')).toBeNull();
	});

	it('measures a live deployment over HTTP the same way', async () => {
		const fetchImpl = async (url) => {
			const rel = new URL(url).pathname.replace(/^\//, '');
			const text = rel === 'forge' ? FILES['forge.html'] : FILES[rel];
			return text == null ? new Response('missing', { status: 404 }) : new Response(text, { status: 200 });
		};
		const r = await measureUrl('https://three.ws.invalid/', { fetchImpl });
		expect(r.count).toBe(4);
		expect(r.files.some((f) => f.url.includes('tools-xyz'))).toBe(false);
	});

	it('carries a budget a real page can meet', () => {
		// Above the 213 KB measured after the deferrals, well under the 598 KB before.
		expect(FORGE_FIRST_LOAD_BUDGET_GZ).toBeGreaterThan(213 * 1024);
		expect(FORGE_FIRST_LOAD_BUDGET_GZ).toBeLessThan(300 * 1024);
	});
});
