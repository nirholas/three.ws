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
//        [--interleave 6] [--backend webgl|webgpu]
//
// A variant is the value of ?realism= (`on` is the whole stack). Headless
// software adapters measure code paths, not GPU hardware: label the numbers with
// the adapter line this prints.
//
// --interleave N loads the page once and alternates the variants N times with
// viewer.setRealism, timing each one after a warm-up render (which compiles any
// new shader). The order reverses every round (ABBA). Reports the median per
// variant and, against `off`, the median of the per-round paired differences,
// which is the number to quote: a shared, loaded machine drifts by multiples
// between page loads and slowly within one, and pairing cancels both.
//
// --backend webgpu loads the page with ?renderer=webgpu and times the TSL
// RenderPipeline instead of the EffectComposer. The renderer line is then the
// WebGPU adapter the probe saw, and shots are read from a render target
// (headless WebGPU cannot present a canvas).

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
const interleave = Number(opt('interleave', '0'));
const backend = opt('backend', 'webgl');
if (!['webgl', 'webgpu'].includes(backend)) {
	console.error(`--backend must be "webgl" or "webgpu", got "${backend}"`);
	process.exit(2);
}
const rendererParam = backend === 'webgpu' ? '&renderer=webgpu' : '';
let adapterInfo = { webgpu: 'unknown', webgl2: 'unknown' };

// The renderer line printed beside a number: the WebGL2 unmasked renderer, or on
// the WebGPU backend the adapter the probe saw. Also asserts the page really got
// the backend that was asked for (the viewer falls back to WebGL2 when WebGPU
// is unavailable), so a fallback can never be reported as a WebGPU number.
async function rendererLine(page) {
	const got = await page.evaluate(() => {
		const v = window.VIEWER.app.viewer;
		if (v.backend === 'webgpu') return { backend: 'webgpu', name: '' };
		const gl = v.renderer.getContext?.();
		const dbg = gl?.getExtension?.('WEBGL_debug_renderer_info');
		return { backend: v.backend || 'webgl', name: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown' };
	});
	if (got.backend !== backend) throw new Error(`asked for --backend ${backend} but the viewer runs ${got.backend}`);
	return got.backend === 'webgpu' ? `WebGPU ${adapterInfo.webgpu}` : got.name;
}

const IGNORED = [
	/Outdated Optimize Dep/,
	/Failed to load resource: net::ERR_/,
	// Chromium's note that the bench's own pixel readback stalls the GPU queue.
	/GPU stall due to ReadPixels/,
];

const median = (xs) => {
	const s = [...xs].sort((a, b) => a - b);
	return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

async function runInterleaved(browser) {
	const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
	const page = await ctx.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
	page.on('console', (m) => {
		if (!['error', 'warning'].includes(m.type()) || IGNORED.some((re) => re.test(m.text()))) return;
		errors.push(`console.${m.type()}: ${m.text()}`);
	});
	await page.goto(`${base}/app?bench${rendererParam}#model=${model}`, { waitUntil: 'domcontentloaded', timeout: 240000 });
	await page.waitForFunction(() => window.__viewerBench?.loaded, null, { timeout: 240000 });
	await page.waitForTimeout(3500);
	await page.evaluate(() => window.__viewerBench.freeze());
	const samples = Object.fromEntries(variants.map((v) => [v, []]));
	const sssPass = {};
	for (let round = 0; round < interleave; round++) {
		// ABBA order: a fixed order lets the page's slow drift land on whichever
		// variant always runs second.
		for (const variant of round % 2 ? [...variants].reverse() : variants) {
			const r = await page.evaluate(
				async ([value, n]) => {
					const v = window.VIEWER.app.viewer;
					v.setRealism(value);
					await window.__viewerBench.postMs(2); // compiles shaders the switch added
					return { ms: await window.__viewerBench.postMs(n), sss: v._cinematic?.sssEnabled === true };
				},
				[variant, frames],
			);
			samples[variant].push(r.ms);
			sssPass[variant] = r.sss;
		}
	}
	const renderer = await rendererLine(page);
	await ctx.close();
	return variants.map((variant) => ({
		variant,
		sssPass: sssPass[variant],
		postMs: median(samples[variant]),
		samples: samples[variant].map((x) => Number(x.toFixed(4))),
		renderer,
		memory: { geometries: '-', textures: '-' },
		errors,
	}));
}

async function run(browser, variant) {
	const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
	const page = await ctx.newPage();
	const errors = [];
	page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
	page.on('console', (m) => {
		if (!['error', 'warning'].includes(m.type()) || IGNORED.some((re) => re.test(m.text()))) return;
		errors.push(`console.${m.type()}: ${m.text()}`);
	});
	await page.goto(`${base}/app?bench&realism=${encodeURIComponent(variant)}${rendererParam}#model=${model}`, {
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
	const info = {
		renderer: await rendererLine(page),
		memory: await page.evaluate(() => ({ ...window.VIEWER.app.viewer.renderer.info.memory })),
	};
	if (shotsDir) {
		mkdirSync(shotsDir, { recursive: true });
		const file = `${shotsDir}/${opt('name', 'skin')}-${variant.replace(/[^a-z0-9]+/gi, '_')}.png`;
		let png;
		if (backend === 'webgpu') {
			const px = await page.evaluate(([w, h]) => window.__viewerBench.captureFrame(w, h), [W, H]);
			const full = new PNG({ width: W, height: H });
			full.data = Buffer.from(px);
			png = PNG.sync.write(full);
		} else {
			// Read the canvas in the same task as the render: the drawing buffer is
			// cleared once the frame is presented.
			const dataUrl = await page.evaluate(() => {
				const v = window.VIEWER.app.viewer;
				v._cinematic.render(0);
				return v.renderer.domElement.toDataURL('image/png');
			});
			png = Buffer.from(dataUrl.split(',')[1], 'base64');
		}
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
adapterInfo = await probeAdapters(browser, base);
console.log(`adapter=${adapter} backend=${backend} webgl2="${adapterInfo.webgl2}" webgpu="${adapterInfo.webgpu}"`);
const rows = [];
if (interleave > 0) rows.push(...(await runInterleaved(browser)));
else for (const v of variants) rows.push(await run(browser, v));
await browser.close();
for (const r of rows) {
	console.log(
		`${r.variant.padEnd(12)} sssPass=${r.sssPass} post=${r.postMs.toFixed(2)}ms/frame renderer="${r.renderer}" ` +
			`geometries=${r.memory.geometries} textures=${r.memory.textures} errors=${r.errors.length}`,
	);
	if (r.samples) console.log(`    samples ${r.samples.map((x) => x.toFixed(2)).join(' ')}`);
	if (interleave === 0) for (const e of r.errors) console.log(`    ${e}`);
}
if (interleave > 0) for (const e of rows[0].errors) console.log(`    ${e}`);
const off = rows.find((r) => r.variant === 'off');
for (const r of rows) {
	if (!off || r === off) continue;
	r.deltaPct = ((r.postMs - off.postMs) / off.postMs) * 100;
	let line = `delta ${r.variant} vs off: ${r.deltaPct.toFixed(1)}%`;
	if (r.samples) {
		const paired = median(r.samples.map((x, i) => x - off.samples[i]));
		r.pairedDeltaPct = (paired / off.postMs) * 100;
		line += `, paired ${(paired * 1000).toFixed(1)} us/frame (${r.pairedDeltaPct.toFixed(1)}%)`;
	}
	console.log(line);
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ model, frames, size: [W, H], adapter, backend, adapterInfo, interleave, rows }, null, 2));
process.exit(rows.some((r) => r.errors.length) ? 1 : 0);
