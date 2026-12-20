#!/usr/bin/env node
// Record a launch-day demo of one Anatomy machine as a frame-accurate 1920x1080
// MP4: a slow turn of the whole machine, then chosen tour steps, each held long
// enough to read, with a caption per beat and a credit line.
//
//   node scripts/anatomy-demo-video.mjs --spec flight16.spec.json --base http://127.0.0.1:3016 \
//     --out public/x-media/anatomy-flight16/flight16-double-catch-grok.mp4 \
//     [--beats 1,8,9,10,12,13] [--beat 5.5] [--credit "Built by Grok · grok-4.7"] [--fps 30] [--preview]
//
// --spec renders a spec from disk on a localhost dev server (the page's
// GET /api/anatomy?id= is answered from the file, nothing is saved), so a
// machine can be filmed before it is published. Without --spec, pass --id of a
// saved design. Beat captions are in the labels table below (Flight 16 tour).
//
// Why frame stepping instead of a screen recording: this host has no GPU, so
// WebGL runs in SwiftShader at a few frames a second and a real-time capture
// stutters. The page's clocks are virtualized instead. performance.now,
// Date.now and requestAnimationFrame are replaced before any page script runs;
// once the cutaway has loaded, each video frame advances the clock by exactly
// 1/fps, runs the queued animation callbacks (the viewer's render loop, the
// explode tween, the camera tour tween, OrbitControls damping), and takes a
// screenshot. Every motion in the explorer is time based, so the result plays
// back smoothly at full rate no matter how long each frame took to render.
//
// --preview writes one PNG per scene to the output's folder instead of a video.

import { mkdirSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve, basename } from 'node:path';
import { chromium } from 'playwright';

const arg = (name, def = null) => {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 ? process.argv[i + 1] : def;
};
const flag = (name) => process.argv.includes(`--${name}`);

const specPath = arg('spec');
const credit = arg('credit', 'Built by Grok · grok-4.7');
const id = arg('id', '00000000-0000-4000-8000-000000000f16');
const localSpec = specPath ? JSON.parse(readFileSync(specPath, 'utf8')) : null;
const base = arg('base', 'https://three.ws');
const out = resolve(arg('out', `public/x-media/anatomy-${id}.mp4`));
const fps = Number(arg('fps', 30)) || 30;
const preview = flag('preview');
const keepFrames = flag('keep-frames');
const W = 1280;
const H = 720;
const SCALE = 1.5; // 1920x1080 output

const framesDir = join(dirname(out), `.${basename(out, '.mp4')}-frames`);
rmSync(framesDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });

// Installed before any page script. Real time runs until __vclock.start(), so
// the page loads, fetches and compiles shaders normally.
const clockScript = `(() => {
	const realNow = performance.now.bind(performance);
	const realDateNow = Date.now;
	const realRaf = window.requestAnimationFrame.bind(window);
	const realCancel = window.cancelAnimationFrame.bind(window);
	let virtual = null;
	let dateOffset = 0;
	let nextId = 1e6;
	const queue = new Map();
	performance.now = () => (virtual === null ? realNow() : virtual);
	Date.now = () => (virtual === null ? realDateNow() : Math.round(virtual + dateOffset));
	window.requestAnimationFrame = (cb) => {
		if (virtual === null) return realRaf(cb);
		const handle = nextId++;
		queue.set(handle, cb);
		return handle;
	};
	window.cancelAnimationFrame = (handle) => {
		if (!queue.delete(handle)) realCancel(handle);
	};
	window.__vclock = {
		start() {
			virtual = realNow();
			dateOffset = realDateNow() - virtual;
		},
		step(ms) {
			virtual += ms;
			const due = [...queue.values()];
			queue.clear();
			for (const cb of due) cb(virtual);
			return queue.size;
		},
	};
})();`;

// Full-bleed stage: hide the page chrome and the explorer's side panels and
// toolbar, keep the tour card, and add a caption and brand mark of our own.
const STAGE_CSS = `
	body > *:not(main):not(#vidOverlay), .site-header, .anp-bar, .anp-asked, .anp-notice, .anx-side, .anx-toolbar, .anx-hint, .anx-header, .anx-legend, .anp-toast { display: none !important; }
	html, body { overflow: hidden !important; background: #07080b !important; }
	#anpStage { position: fixed !important; inset: 0 !important; height: 100vh !important; width: 100vw !important; margin: 0 !important; border: 0 !important; border-radius: 0 !important; z-index: 10; }
	.anx { display: block !important; outline: none !important; box-shadow: none !important; }
	.anx, .anx-stage { position: absolute !important; inset: 0 !important; width: 100% !important; height: 100% !important; border-radius: 0 !important; }
	.anx-tour { left: auto !important; right: 28px !important; bottom: 28px !important; width: 380px !important; animation: none !important; }
	.anx-tour-foot, .anx-tour-tools { display: none !important; }
	#vidOverlay { position: fixed; inset: 0; z-index: 20; pointer-events: none; color: #f4f6fa; font-family: 'Geist', 'Inter', system-ui, sans-serif; }
	#vidOverlay::before { content: ''; position: absolute; left: 0; top: 0; width: 760px; height: 170px; background: radial-gradient(ellipse 760px 150px at 0 0, rgba(7,8,11,0.92) 40%, rgba(7,8,11,0) 100%); }
	#vidOverlay .brand { position: absolute; left: 36px; top: 30px; font-size: 26px; font-weight: 800; letter-spacing: -0.01em; }
	#vidOverlay .brand span { margin-left: 12px; font: 600 15px/1 ui-monospace, 'Geist Mono', monospace; letter-spacing: 0.2em; color: #8fa3c7; }
	#vidOverlay .title { position: absolute; left: 36px; top: 68px; font-size: 17px; color: #b9c4d8; max-width: 560px; }
	#vidOverlay .credit { position: absolute; left: 36px; top: 96px; font: 600 14px/1 ui-monospace, 'Geist Mono', monospace; letter-spacing: 0.14em; color: #f4f6fa; opacity: 0.85; }
	#vidOverlay .caption { position: absolute; left: 36px; bottom: 34px; font-size: 44px; font-weight: 800; letter-spacing: -0.02em; transition: none; }
	#vidOverlay .caption small { display: block; margin-top: 8px; font: 600 15px/1 ui-monospace, 'Geist Mono', monospace; letter-spacing: 0.18em; text-transform: uppercase; color: #4fd1ff; }
`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE, colorScheme: 'dark' });
await context.addInitScript(clockScript);
await context.addInitScript(() => localStorage.setItem('threews:cookie-consent', JSON.stringify({ analytics: 'denied', v: 1, ts: Date.now() })));
if (localSpec) {
	const design = { id, title: localSpec.title, subtitle: localSpec.subtitle, prompt: null, spec: localSpec, stats: {}, source: 'grok', model: 'xai:grok-4.7', views: 0, createdAt: new Date().toISOString() };
	await context.route('**/api/anatomy?*', (r) => (new URL(r.request().url()).searchParams.get('id') === id ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ design }) }) : r.continue()));
}
const page = await context.newPage();
page.setDefaultTimeout(300_000);
const problems = [];
page.on('pageerror', (err) => problems.push(err.message));
page.on('console', (msg) => {
	if (msg.type() === 'error' && !/GPU stall|ReadPixels|WebGL-|swiftshader|favicon/i.test(msg.text())) problems.push(msg.text());
});

await page.addInitScript((c) => { window.__credit = c; }, credit);
await page.goto(`${base}/anatomy/${id}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.anx canvas');
await page.waitForFunction(() => !document.querySelector('#anpSkeleton') || document.querySelector('#anpSkeleton').hidden);
await page.waitForTimeout(3000);
const meta = await page.evaluate(() => ({
	title: (document.querySelector('.anx-title')?.textContent?.trim() || document.title).replace(/\s*·\s*Anatomy\s*·\s*three\.ws\s*$/i, ''),
	steps: document.querySelectorAll('.anx-steps li, .anx-tour-step, [data-step]').length,
	axes: [...(document.querySelector('.anx select[aria-label="Section cut axis"]')?.options || [])].map((o) => o.value),
	sectionOn: document.querySelector('.anx select[aria-label="Section cut axis"]')?.value || '',
}));
console.log(`loaded: ${meta.title} (section axes ${meta.axes.join(',') || 'none'}, opening section ${meta.sectionOn || 'off'})`);

await page.addStyleTag({ content: STAGE_CSS });
await page.evaluate((title) => {
	const el = (cls, html) => Object.assign(document.createElement('div'), { className: cls, innerHTML: html });
	const overlay = el('', '');
	overlay.id = 'vidOverlay';
	const brand = el('brand', 'three.ws');
	brand.append(Object.assign(document.createElement('span'), { textContent: 'ANATOMY' }));
	const t = el('title', '');
	t.textContent = title;
	const cr = el('credit', '');
	cr.textContent = window.__credit || '';
	overlay.append(brand, t, cr, el('caption', ''));
	document.body.append(overlay);
	window.dispatchEvent(new Event('resize'));
}, meta.title);
await page.waitForFunction((w) => document.querySelector('.anx canvas')?.clientWidth >= w, W - 2);
await page.waitForTimeout(1500);

// Close the opening section so the first shot shows the whole machine.
const setSection = (axis) =>
	page.evaluate((value) => {
		const sel = document.querySelector('.anx select[aria-label="Section cut axis"]');
		if (!sel) return;
		sel.value = value;
		sel.dispatchEvent(new Event('change', { bubbles: true }));
	}, axis);
const setCaption = (text, sub = '') =>
	page.evaluate(
		([t, s]) => {
			const c = document.querySelector('#vidOverlay .caption');
			c.textContent = t;
			if (s) c.append(Object.assign(document.createElement('small'), { textContent: s }));
		},
		[text, sub],
	);
const key = async (k) => {
	await page.evaluate(() => document.querySelector('.anx').focus());
	await page.keyboard.press(k);
};
if (meta.sectionOn) await setSection('');

await page.evaluate(() => window.__vclock.start());
const box = await page.locator('.anx canvas').boundingBox();
const cx = box.x + box.width * 0.5;
const cy = box.y + box.height * 0.5;

let frame = 0;
const stepMs = 1000 / fps;
async function capture(n, { dragPx = 0, wheel = 0, wheelFrames = 0 } = {}) {
	for (let i = 0; i < n; i++) {
		if (dragPx) await page.mouse.move(dragX += dragPx, cy, { steps: 1 });
		if (wheel && i < wheelFrames) await page.mouse.wheel(0, wheel);
		await page.evaluate((ms) => window.__vclock.step(ms), stepMs);
		if (!preview) await page.screenshot({ path: join(framesDir, `${String(frame).padStart(5, '0')}.png`) });
		frame++;
	}
}
async function still(name) {
	if (preview) await page.screenshot({ path: join(dirname(out), `${basename(out, '.mp4')}-${name}.png`) });
}
let dragX = cx;
const startDrag = async () => {
	dragX = cx - 200;
	await page.mouse.move(dragX, cy);
	await page.mouse.down();
};
const endDrag = () => page.mouse.up();
const sec = (s) => Math.round(s * fps);
const scene = async (s, opts) => capture(preview ? Math.min(sec(s), 20) : sec(s), opts);

// 1. The whole double catch, turning slowly.
await setCaption('Both stages, one tower', 'Flight 16 plan');
// Swing out and back so the tour starts from the explorer's own isometric
// view, the angle the machine was laid out for.
await startDrag();
await scene(2.6, { dragPx: 1.4 });
await still('1-hero');
await scene(2.6, { dragPx: -1.4 });
await endDrag();
await key('r');
await scene(0.8);

// 2. The tour's key moments, each framed by the explorer's own camera.
const beats = (arg('beats', '1,8,9,10,12,13')).split(',').map(Number);
const labels = { 1: ['The plan', 'Double catch'], 4: ['Liftoff', '33 Raptor 3s'], 5: ['Cutoff with reserve', 'T+2:18'], 6: ['Hot staging', ''], 7: ['Boostback', ''], 8: ['Booster catch', 'About T+6.5 min'], 9: ['Orbit', '24 Starlink V3'], 10: ['Reentry', 'Heat shield'], 11: ['Belly-flop and flip', ''], 12: ['Ship catch', 'About T+22 h 32 min'], 13: ['Full reuse', 'Why both catches matter'] };
let at = 0;
for (const n of beats) {
	await setCaption(...(labels[n] || ['', '']));
	while (at < n) { await key('ArrowRight'); at++; }
	await scene(Number(arg('beat', 5.5)));
	await still(`2-step-${n}`);
}

await browser.close();
if (problems.length) console.warn(`page reported ${problems.length} problem(s):\n${problems.slice(0, 8).join('\n')}`);

if (preview) {
	rmSync(framesDir, { recursive: true, force: true });
	console.log(`preview stills written next to ${out}`);
} else {
	const count = readdirSync(framesDir).length;
	execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', join(framesDir, '%05d.png'), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart', out], { stdio: 'inherit' });
	if (!keepFrames) rmSync(framesDir, { recursive: true, force: true });
	console.log(`video: ${out} (${count} frames, ${(count / fps).toFixed(1)}s at ${fps} fps)`);
}
