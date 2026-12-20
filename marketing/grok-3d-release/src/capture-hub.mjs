#!/usr/bin/env node
/**
 * Screenshots the live three.ws/grok hub, the page the film and the thread point at.
 * The film animates this file; it never redraws the page.
 *
 *   node marketing/grok-3d-release/src/capture-hub.mjs [--origin=https://three.ws]
 */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const OUT = path.join(ROOT, 'marketing/grok-3d-release/assets/screens');
const arg = process.argv.find((a) => a.startsWith('--origin='));
const ORIGIN = (arg ? arg.slice(9) : 'https://three.ws').replace(/\/$/, '');

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
// Decline analytics up front so the consent banner never covers the page.
await ctx.addInitScript(() => {
	localStorage.setItem('threews:cookie-consent', JSON.stringify({ analytics: 'denied', v: 1, ts: Date.now() }));
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
const res = await page.goto(`${ORIGIN}/grok`, { waitUntil: 'networkidle', timeout: 60000 });
await page.evaluate(() => document.fonts.ready);
const file = path.join(OUT, 'grok-hub.png');
await page.screenshot({ path: file });
const manifest = {
	capturedAt: new Date().toISOString(),
	url: `${ORIGIN}/grok`,
	status: res?.status(),
	title: await page.title(),
	viewport: '1920x1080',
	file: path.relative(ROOT, file),
	pageErrors: errors,
};
writeFileSync(path.join(OUT, 'grok-hub.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify(manifest, null, 2));
await browser.close();
