#!/usr/bin/env node
// Loads /app?bench&renderer=webgpu with a ?realism= value, prints the backend,
// console errors and the result of an optional in-page expression.
// Usage: node scripts/realism-probe-webgpu.mjs [--base http://localhost:4889] [--realism sss] [--eval "expr"] [--trace substring-of-a-warning]
//        [--capture prefix [--size 960x640]]  full cinematic frames (sss then off) via bench-hook captureFrame
//        [--backend webgl]  load the same page on WebGL2 instead
import { writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { launchBenchBrowser } from './lib/bench-browser.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => (args.indexOf(`--${n}`) >= 0 ? args[args.indexOf(`--${n}`) + 1] : d);
const base = opt('base', 'http://localhost:4889');
const realism = opt('realism', '');
const expr = opt('eval', '');
const browser = await launchBenchBrowser({ adapter: opt('adapter', 'swiftshader') });
const page = await (await browser.newContext({ viewport: { width: 640, height: 480 } })).newPage();
if (opt('trace', '')) await page.addInitScript(`(() => { Error.stackTraceLimit = 40; const w = console.warn; console.warn = function (...a) { if (String(a[0]).includes(${JSON.stringify(opt('trace', ''))})) w.call(console, 'TRACE ' + new Error().stack); return w.apply(console, a); }; })();`);
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(`console.${m.type()}: ${m.text().slice(0, 3500)}`));
page.on('pageerror', (e) => console.log(`pageerror: ${e.message.slice(0, 600)}`));
await page.goto(`${base}/app?bench&renderer=${opt('backend', 'webgpu')}${realism ? `&realism=${realism}` : ''}#model=/avatars/default.glb`, { waitUntil: 'domcontentloaded', timeout: 240000 });
await page.waitForFunction(() => window.__viewerBench?.loaded, null, { timeout: 240000 });
await page.waitForTimeout(3000);
console.log('backend', await page.evaluate(() => window.__viewerBench.backend));
if (expr) console.log(JSON.stringify(await page.evaluate(`(async()=>{${expr}})()`), null, 1));
// --capture <prefix> writes <prefix>-sss.png then switches the realism option at
// runtime and writes <prefix>-off.png, so both come from one device session.
const shot = opt('capture', '');
if (shot) {
	const [w, h] = opt('size', '960x640').split('x').map(Number);
	await page.setViewportSize({ width: w, height: h });
	await page.waitForTimeout(1500);
	await page.evaluate(() => window.__viewerBench.freeze());
	for (const variant of ['sss', 'off']) {
		await page.evaluate((v) => window.VIEWER.app.viewer.setRealism(v), variant);
		await page.waitForTimeout(1000);
		const px = await page.evaluate(([w, h]) => window.__viewerBench.captureFrame(w, h), [w, h]);
		const png = new PNG({ width: w, height: h });
		png.data = Buffer.from(px);
		writeFileSync(`${shot}-${variant}.png`, PNG.sync.write(png));
		console.log('captured', `${shot}-${variant}.png`, 'sssEnabled', await page.evaluate(() => window.VIEWER.app.viewer._cinematic?.sssEnabled));
	}
}
await browser.close();
