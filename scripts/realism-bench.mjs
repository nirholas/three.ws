#!/usr/bin/env node
// Frame-time and screenshot harness for the render-realism stack
// (src/shared/realism, docs/realism/). Loads /app?bench with the same avatar
// under several ?realism= values and records, per variant, the mean ms per full
// cinematic frame (composer render, GPU drained by a pixel readback) and an
// optional canvas screenshot.
//
// Usage: node scripts/realism-bench.mjs [--base http://localhost:4888]
//        [--model /avatars/default.glb] [--frames 40] [--variants off,sss]
//        [--shots docs/realism/img] [--json out.json] [--adapter swiftshader|hardware]
//        [--size 960x640] [--crop x,y,w,h] [--light key|back] [--name skin]
//        --crop takes fractions of the frame (0 to 1) and saves that region only;
//        render at a larger --size for a sharp close-up of the face.
//
// A variant is the value of ?realism=. Headless software adapters measure code
// paths, not GPU hardware: label the numbers with the adapter line this prints.

import { writeFileSync, mkdirSync } from 'node:fs';
import { PNG } from 'pngjs';
import { launchBenchBrowser, probeAdapters } from './lib/bench-browser.mjs';

const args = process.argv.slice(2);
const opt = (name, dflt) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : dflt;
};
const base = opt('base', 'http://localhost:4888');
const model = opt('model', '/avatars/default.glb');
const frames = Number(opt('frames', '40'));
const variants = opt('variants', 'off,sss').split(',');
const shotsDir = opt('shots', '');
const jsonOut = opt('json', '');
const adapter = opt('adapter', 'swiftshader');
const [W, H] = opt('size', '960x640').split('x').map(Number);
const crop = opt('crop', '').split(',').map(Number);
const light = opt('light', 'key');

const IGNORED = [
	/Outdated Optimize Dep/,
	/Failed to load resource: net::ERR_/,
	// Chromium's note that the bench's own pixel readback stalls the GPU queue.
	/GPU stall due to ReadPixels/,
];

async function run(browser, variant) {
	const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
	const page = await ctx.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
	page.on('console', (m) => {
		if (!['error', 'warning'].includes(m.type()) || IGNORED.some((re) => re.test(m.text()))) return;
		errors.push(`console.${m.type()}: ${m.text()}`);
	});
	await page.goto(`${base}/app?bench&realism=${encodeURIComponent(variant)}#model=${model}`, {
		waitUntil: 'domcontentloaded',
		timeout: 240000,
	});
	await page.waitForFunction(() => window.__viewerBench?.loaded, null, { timeout: 240000 });
	await page.waitForTimeout(3500);
	await page.evaluate(() => window.__viewerBench.freeze());
	await page.evaluate(
		([lightMode]) => {
			const v = window.VIEWER.app.viewer;
			if (lightMode === 'back') {
				for (const l of v.lights) {
					if (l.name === 'main_light' || l.name === 'fill_light') l.intensity = 0.05;
					if (l.name === 'ambient_light') l.intensity = 0.1;
					if (l.name === 'rim_light') {
						l.intensity = 6;
						l.position.set(-1.2, 1.2, -2);
					}
				}
			}
			v.activeCamera.updateMatrixWorld(true);
		},
		[light],
	);
	const sss = await page.evaluate(() => window.VIEWER.app.viewer._cinematic?.sssEnabled === true);
	const postMs = await page.evaluate((n) => window.__viewerBench.postMs(n), frames);
	const info = await page.evaluate(() => {
		const v = window.VIEWER.app.viewer;
		v._cinematic.render(0);
		const gl = v.renderer.getContext();
		const dbg = gl.getExtension('WEBGL_debug_renderer_info');
		return {
			renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown',
			memory: { ...v.renderer.info.memory },
		};
	});
	if (shotsDir) {
		mkdirSync(shotsDir, { recursive: true });
		// Read the canvas in the same task as the render: the drawing buffer is
		// cleared once the frame is presented.
		const dataUrl = await page.evaluate(() => {
			const v = window.VIEWER.app.viewer;
			v._cinematic.render(0);
			return v.renderer.domElement.toDataURL('image/png');
		});
		const file = `${shotsDir}/${opt('name', 'skin')}-${variant.replace(/[^a-z0-9]+/gi, '_')}.png`;
		let png = Buffer.from(dataUrl.split(',')[1], 'base64');
		if (crop.length === 4 && crop.every(Number.isFinite)) {
			const src = PNG.sync.read(png);
			const [fx, fy, fw, fh] = crop;
			const out = new PNG({ width: Math.round(fw * src.width), height: Math.round(fh * src.height) });
			PNG.bitblt(src, out, Math.round(fx * src.width), Math.round(fy * src.height), out.width, out.height, 0, 0);
			png = PNG.sync.write(out);
		}
		writeFileSync(file, png);
	}
	await ctx.close();
	return { variant, sssPass: sss, postMs, errors, ...info };
}

const browser = await launchBenchBrowser({ adapter });
const adapterInfo = await probeAdapters(browser, base);
console.log(`adapter=${adapter} webgl2="${adapterInfo.webgl2}"`);
const rows = [];
for (const v of variants) rows.push(await run(browser, v));
await browser.close();
for (const r of rows) {
	console.log(
		`${r.variant.padEnd(12)} sssPass=${r.sssPass} post=${r.postMs.toFixed(2)}ms/frame renderer="${r.renderer}" ` +
			`geometries=${r.memory.geometries} textures=${r.memory.textures} errors=${r.errors.length}`,
	);
	for (const e of r.errors) console.log(`    ${e}`);
}
const off = rows.find((r) => r.variant === 'off');
const on = rows.find((r) => r.variant === 'sss' || r.variant === 'on');
if (off && on) console.log(`delta on vs off: ${(((on.postMs - off.postMs) / off.postMs) * 100).toFixed(1)}%`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ model, frames, size: [W, H], adapter, adapterInfo, rows }, null, 2));
process.exit(rows.some((r) => r.errors.length) ? 1 : 0);
