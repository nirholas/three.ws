#!/usr/bin/env node
// Local-only preview: open /anatomy/<id> on a localhost dev server, answer the
// page's GET /api/anatomy?id= with a spec from disk, and screenshot the main
// states (open, exploded, section/x-ray, every tour step). Nothing is saved.
//   node scripts/anatomy-local-preview.mjs --spec out/x.json --out shots/x [--base http://127.0.0.1:3016] [--model grok-4.7]
import { readFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const base = arg('base', 'http://127.0.0.1:3016');
const out = arg('out', 'shots');
const spec = JSON.parse(readFileSync(arg('spec'), 'utf8'));
const model = arg('model', 'grok-4.7');
const id = '00000000-0000-4000-8000-000000000f16';
mkdirSync(out, { recursive: true });

const design = { id, title: spec.title, subtitle: spec.subtitle, prompt: null, spec, stats: {}, source: 'grok', model: `xai:${model}`, views: 0, createdAt: new Date().toISOString() };
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1, colorScheme: 'dark' });
await page.addInitScript(() => localStorage.setItem('threews:cookie-consent', JSON.stringify({ analytics: 'denied', v: 1, ts: Date.now() })));
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.route('**/api/anatomy?*', (r) => {
	const u = new URL(r.request().url());
	if (u.searchParams.get('id') === id) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ design }) });
	return r.continue();
});
await page.goto(`${base}/anatomy/${id}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.anx canvas', { timeout: 120_000 });
await page.waitForTimeout(6000);
await page.screenshot({ path: `${out}/01-open.png` });
const press = async (k, wait = 4000) => { await page.evaluate(() => document.querySelector('.anx')?.focus()); await page.keyboard.press(k); await page.waitForTimeout(wait); };
await press('e', 5000); await page.screenshot({ path: `${out}/02-exploded.png` }); await press('e', 3000);
await press('x'); await page.screenshot({ path: `${out}/03-xray.png` }); await press('x', 1500);
const steps = spec.steps?.length || 0;
for (let i = 0; i < steps; i++) {
	await press('ArrowRight', 4500);
	await page.screenshot({ path: `${out}/step-${String(i + 1).padStart(2, '0')}.png` });
}
console.log(JSON.stringify({ steps, errors: errors.slice(0, 8) }));
await browser.close();
