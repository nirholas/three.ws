#!/usr/bin/env node
// Drives /head-studio in headless Chromium against a running dev server and
// fails on any console error. It waits for the GNM Head model to download and
// build, checks the mesh is on screen, walks the Semantic, Blend and Advanced
// tabs (select, slider, seed, randomize), checks the share link round-trips,
// downloads the GLB and validates it, and saves screenshots.
//
//   npm run dev   (in another terminal)
//   node scripts/head-studio-browser-check.mjs [--base http://localhost:3000] [--out dir]

import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : fallback;
};
const BASE = opt('base', 'http://localhost:3000');
const OUT = resolve(opt('out', 'head-studio-check'));
mkdirSync(OUT, { recursive: true });

const problems = [];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, acceptDownloads: true });
page.setDefaultTimeout(180_000);
page.on('console', (msg) => {
	if (msg.type() === 'error') {
		problems.push(`console error: ${msg.text()}`);
		console.log(`    console error: ${msg.text().slice(0, 300)}`);
	}
});
page.on('pageerror', (err) => {
	problems.push(`pageerror: ${err.message}`);
	console.log(`    pageerror: ${err.stack}`);
});
page.on('response', (res) => {
	if (res.status() >= 400) console.log(`    HTTP ${res.status()} ${res.url()}`);
});

const step = async (name, fn) => {
	const t0 = Date.now();
	await fn();
	console.log(`ok  ${name} (${Date.now() - t0} ms)`);
};
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) });
const computeCount = () => page.evaluate(() => document.getElementById('hs-stat-time').textContent);
async function waitForNewResult(action) {
	const before = await page.evaluate(() => window.__hsResults || 0);
	await action();
	await page.waitForFunction((n) => (window.__hsResults || 0) > n, before);
}

// Count worker results so each step can wait for the head it caused.
await page.addInitScript(() => {
	const RealWorker = window.Worker;
	window.Worker = class extends RealWorker {
		constructor(...a) {
			super(...a);
			this.addEventListener('message', (e) => {
				if (e.data && e.data.type === 'result') window.__hsResults = (window.__hsResults || 0) + 1;
			});
		}
	};
});

/** Fraction of canvas pixels that differ from the stage background. */
const coverage = () =>
	page.evaluate(() => {
		const c = document.getElementById('hs-canvas');
		const off = document.createElement('canvas');
		off.width = 160;
		off.height = 120;
		const ctx = off.getContext('2d');
		ctx.drawImage(c, 0, 0, off.width, off.height);
		const d = ctx.getImageData(0, 0, off.width, off.height).data;
		let lit = 0;
		for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) lit++;
		return lit / (d.length / 4);
	});

await step('boot and download the model', async () => {
	await page.goto(`${BASE}/head-studio`, { waitUntil: 'domcontentloaded' });
	await page.waitForFunction(() => document.getElementById('hs-app').dataset.state === 'ready');
	await page.waitForTimeout(500);
	const lit = await coverage();
	if (!(lit > 0.03)) problems.push(`head not visible on the canvas (coverage ${lit.toFixed(3)})`);
	console.log(`    stats: ${await page.textContent('.hs-stats')}, coverage ${(lit * 100).toFixed(1)}%`);
	await shot('01-semantic-default');
});

await step('semantic: change expression and seed', async () => {
	await waitForNewResult(() => page.selectOption('#hs-panel-semantic select >> nth=2', 'smile_wide'));
	await waitForNewResult(async () => {
		const seed = page.locator('#hs-panel-semantic input[type="number"]');
		await seed.fill('2026');
		await seed.press('Enter');
	});
	if (!/expression=smile_wide/.test(page.url()) || !/seed=2026/.test(page.url())) problems.push(`hash not updated: ${page.url()}`);
	await shot('02-semantic-smile');
});

await step('semantic: head pose slider', async () => {
	await waitForNewResult(() => page.locator('#hs-panel-semantic input[type="range"]').first().fill('35'));
	await shot('03-semantic-yaw');
});

await step('blend tab: mix slider and randomize', async () => {
	await waitForNewResult(() => page.click('#hs-tab-blend'));
	await waitForNewResult(() => page.locator('#hs-panel-blend input[type="range"]').nth(2).fill('0.8'));
	await waitForNewResult(() => page.click('#hs-randomize'));
	await shot('04-blend');
});

await step('advanced tab: shape, jaw and gaze sliders', async () => {
	await waitForNewResult(() => page.click('#hs-tab-advanced'));
	await waitForNewResult(() => page.locator('#hs-panel-advanced input[type="range"]').first().fill('2.5'));
	await page.click('#hs-panel-advanced summary:has-text("Mouth and jaw")');
	await waitForNewResult(() => page.locator('#hs-panel-advanced details:has(summary:has-text("Mouth and jaw")) input[type="range"]').first().fill('2'));
	await page.click('#hs-panel-advanced summary:has-text("Eyes rotation")');
	await waitForNewResult(() => page.locator('#hs-panel-advanced details:has(summary:has-text("Eyes rotation")) input[type="range"]').first().fill('20'));
	await page.click('[data-view="wire"]');
	await page.waitForTimeout(300);
	await shot('05-advanced-wire');
	await page.click('[data-view="clay"]');
});

await step('share link reopens the same settings', async () => {
	const url = page.url();
	const fresh = await browser.newPage({ viewport: { width: 1000, height: 700 } });
	fresh.on('pageerror', (err) => problems.push(`pageerror (link): ${err.message}`));
	await fresh.goto(url);
	await fresh.waitForFunction(() => document.getElementById('hs-app').dataset.state === 'ready');
	const selected = await fresh.getAttribute('#hs-tab-advanced', 'aria-selected');
	const first = await fresh.locator('#hs-panel-advanced input[type="range"]').first().inputValue();
	if (selected !== 'true' || Number(first) !== 2.5) problems.push(`link did not restore advanced settings (tab ${selected}, shape 1 = ${first})`);
	await fresh.close();
});

await step('download GLB', async () => {
	const [download] = await Promise.all([page.waitForEvent('download'), page.click('#hs-download')]);
	const path = join(OUT, download.suggestedFilename());
	await download.saveAs(path);
	const glb = readFileSync(path);
	const magic = glb.toString('ascii', 0, 4);
	const jsonLen = glb.readUInt32LE(12);
	const gltf = JSON.parse(glb.toString('utf8', 20, 20 + jsonLen));
	const prim = gltf.meshes?.[0]?.primitives || [];
	const vertexCount = gltf.accessors[prim[0].attributes.POSITION].count;
	if (magic !== 'glTF') problems.push('download is not a GLB');
	// One primitive per part plus a transparent cornea shell per eye.
	if (prim.length !== 8) problems.push(`expected 8 material primitives, got ${prim.length}`);
	if (!JSON.stringify(gltf).includes('Apache-2.0')) problems.push('GLB extras miss the GNM attribution');
	console.log(`    ${download.suggestedFilename()}: ${(glb.length / 1e6).toFixed(2)} MB, ${prim.length} primitives, ${vertexCount} vertices`);
});

console.log(`last compute: ${await computeCount()}`);
await browser.close();
if (problems.length) {
	console.error(`\n${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`);
	process.exit(1);
}
console.log(`\nHead Studio browser check passed. Screenshots in ${OUT}`);
