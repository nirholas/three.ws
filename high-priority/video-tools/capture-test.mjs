// Loads a page in real time, then freezes its clock and draws exactly one frame per step.
// It also counts how many distinct frames a real-time recording gets, for comparison.
// Usage: node high-priority/video-tools/capture-test.mjs /globe 24   (PNG frames go to your temp folder)
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import { createHash } from 'node:crypto';

const [, , path = '/globe', n = '24', realSecs = '6'] = process.argv;
const FPS = 24;
const N = +n;
const out = os.tmpdir() + '/capture-test' + path.replace(/\W+/g, '_');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
	channel: 'chromium',
	args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-compositing', '--disable-gpu-rasterization', '--hide-scrollbars'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.setDefaultTimeout(120000);

await page.addInitScript(() => {
	const raf = window.requestAnimationFrame.bind(window);
	const perfNow = performance.now.bind(performance);
	const dateNow = Date.now.bind(Date);
	let frozen = false;
	let t = 0;
	let t0 = 0;
	let d0 = 0;
	let id = 1e6;
	let loops = 0;
	const queue = new Map();
	performance.now = () => (frozen ? t : perfNow());
	Date.now = () => (frozen ? d0 + (t - t0) : dateNow());
	window.requestAnimationFrame = (cb) => {
		const i = ++id;
		queue.set(i, cb);
		if (!frozen) raf((ts) => { if (!frozen && queue.delete(i)) { loops++; cb(ts); } });
		return i;
	};
	window.cancelAnimationFrame = (i) => queue.delete(i);
	window.__loops = () => loops;
	window.__freeze = () => { frozen = true; t = t0 = perfNow(); d0 = dateNow(); };
	window.__step = (ms) => {
		t += ms;
		const due = [...queue.values()];
		queue.clear();
		for (const cb of due) { try { cb(t); } catch { /* a page error must not stop the capture */ } }
		for (const a of document.getAnimations()) { a.pause(); a.currentTime = (+a.currentTime || 0) + ms; }
		return due.length;
	};
});

await page.goto('https://three.ws' + path, { waitUntil: 'domcontentloaded', timeout: 120000 });
await page.waitForTimeout(20000);

// Real time first: count distinct screencast frames over a few seconds.
const cdp = await page.context().newCDPSession(page);
const live = new Set();
cdp.on('Page.screencastFrame', (e) => {
	live.add(createHash('md5').update(e.data).digest('hex'));
	cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 1920, maxHeight: 1080 });
const r0 = Date.now();
await page.waitForTimeout(+realSecs * 1000);
const realElapsed = (Date.now() - r0) / 1000;
const realDistinct = live.size;
await cdp.send('Page.stopScreencast');

await page.evaluate(() => window.__freeze());
const canvases = await page.evaluate(() => [...document.querySelectorAll('canvas')].map((c) => c.width + 'x' + c.height).slice(0, 4));
const hashes = [];
const t0 = Date.now();
for (let i = 0; i < N; i++) {
	await page.evaluate((ms) => window.__step(ms), 1000 / FPS);
	const png = await page.screenshot({ path: `${out}/${String(i).padStart(4, '0')}.png`, timeout: 120000 });
	hashes.push(createHash('md5').update(png).digest('hex'));
}
const wall = (Date.now() - t0) / 1000;
await browser.close();
console.log(JSON.stringify({ path, realSeconds: +realElapsed.toFixed(1), realDistinct, stepped: N, steppedDistinct: new Set(hashes).size, secPerFrame: +(wall / N).toFixed(2), canvases, load: os.loadavg()[0].toFixed(1) }));
