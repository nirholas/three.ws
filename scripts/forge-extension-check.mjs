/* global chrome -- the extension APIs inside the service-worker evaluate() callbacks */
// scripts/forge-extension-check.mjs
//
// Live end-to-end check of the three.ws Forge browser extension
// (extensions/forge) in a real Chromium, against production three.ws. It builds
// the extension first (scripts/build-forge-extension.mjs) and loads the bundled
// output from extensions/forge/dist/unpacked, the same files the store zip holds.
// Nothing is stubbed:
//
//   1. The settings page connects a real API key (THREE_WS_API_KEY from .env),
//      which the extension verifies against GET /api/me.
//   2. The popup sends a text prompt; the service worker submits it to
//      POST /api/forge and polls until the real GLB is ready.
//   3. An image job goes through the same worker path the right-click menu uses.
//   4. Every finished GLB URL is fetched and checked for the glTF magic bytes.
//   5. The popup's bundled three.js viewer loads the real GLB and draws it.
//   6. Any console error from an extension page or the worker fails the run
//      (the one deliberate 401 from the wrong-key step is the only exception).
//
// With --shots it also writes the Chrome Web Store assets into
// extensions/forge/store-assets/ (1280x800 screenshots of the real popup and
// settings page, plus the 440x280 promo tile).
//
//   node scripts/forge-extension-check.mjs [--shots] [--prompt "..."] [--image <url>]
//
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(root, 'extensions', 'forge');
const EXT = join(SRC, 'dist', 'unpacked');
const OUT = join(root, 'extensions', 'forge', 'store-assets');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => {
	const i = args.indexOf(name);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const SHOTS = flag('--shots');
const PROMPT = opt('--prompt', 'a vintage brass telescope on a wooden tripod, polished metal');
const IMAGE = opt('--image', 'https://three.ws/cdn/forge/refs/e8dfbd08-78a9-4c1d-a867-886242529e7e.jpg');
const JOB_TIMEOUT_MS = 12 * 60 * 1000;

function readKey() {
	if (process.env.THREE_WS_API_KEY) return process.env.THREE_WS_API_KEY.trim();
	const envFile = join(root, '.env');
	if (existsSync(envFile)) {
		const line = readFileSync(envFile, 'utf8').split('\n').find((l) => l.startsWith('THREE_WS_API_KEY='));
		if (line) return line.slice('THREE_WS_API_KEY='.length).trim().replace(/^["']|["']$/g, '');
	}
	return '';
}

const apiKey = readKey();
if (!apiKey) {
	console.error('THREE_WS_API_KEY is not set (env or .env). Create one at https://three.ws/dashboard/api-keys.');
	process.exit(1);
}

const errors = [];
const log = (...m) => console.log('·', ...m);
// True only while the wrong-key step runs: GET /api/me answers 401 then on purpose.
let expectingBadKey = false;

execFileSync(process.execPath, [join(root, 'scripts', 'build-forge-extension.mjs')], { stdio: 'inherit' });

const userDataDir = mkdtempSync(join(tmpdir(), 'forge-ext-'));
const context = await chromium.launchPersistentContext(userDataDir, {
	channel: 'chromium',
	headless: true,
	viewport: { width: 1280, height: 800 },
	args: [
		`--disable-extensions-except=${EXT}`,
		`--load-extension=${EXT}`,
		'--no-sandbox',
		'--enable-unsafe-swiftshader',
		'--disable-dev-shm-usage',
	],
});

function watch(page, label) {
	page.on('console', (m) => {
		if (m.type() !== 'error') return;
		if (expectingBadKey && /status of 401/.test(m.text())) return;
		errors.push(`${label}: ${m.text()}`);
	});
	page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
}

// The viewer is done when the GLB loaded (no .loading, no status note) and its
// canvas has non-background pixels. A failed load leaves a warn note instead.
async function waitForModel(page) {
	await page.waitForSelector('.viewer canvas');
	await page.waitForFunction(
		() => {
			const v = document.querySelector('.viewer');
			const note = v?.querySelector('.viewer-note');
			return v && (note?.dataset.tone === 'warn' || (!v.classList.contains('loading') && (!note || note.hidden)));
		},
		null,
		{ timeout: 60000 },
	);
	const warn = await page.$eval('.viewer', (v) => v.querySelector('.viewer-note[data-tone="warn"]')?.textContent || '');
	if (warn) throw new Error(`viewer could not show the model: ${warn}`);
	const shot = await page.locator('.viewer').screenshot();
	const { data, info } = await sharp(shot).raw().toBuffer({ resolveWithObject: true });
	let lit = 0;
	for (let i = 0; i < data.length; i += info.channels) {
		if (Math.abs(data[i] - 0x0e) + Math.abs(data[i + 1] - 0x10) + Math.abs(data[i + 2] - 0x14) > 30) lit++;
	}
	const share = lit / (info.width * info.height);
	if (share < 0.02) throw new Error(`viewer canvas is blank (${(share * 100).toFixed(1)}% drawn)`);
	log(`viewer drew ${(share * 100).toFixed(0)}% of its area`);
}

try {
	let [worker] = context.serviceWorkers();
	if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 20000 });
	worker.on('console', (m) => {
		if (m.type() === 'error') errors.push(`worker: ${m.text()}`);
	});
	const extId = new URL(worker.url()).host;
	log('extension loaded', extId);

	// The install opens the settings page on its own when no key is stored.
	const deadline = Date.now() + 10000;
	let options = context.pages().find((p) => p.url().includes('/options.html'));
	while (!options && Date.now() < deadline) {
		await new Promise((r) => setTimeout(r, 250));
		options = context.pages().find((p) => p.url().includes('/options.html'));
	}
	if (!options) throw new Error('first install did not open the settings page');
	watch(options, 'options');
	await options.waitForLoadState('domcontentloaded');
	log('first install opened the settings page');

	// A wrong key is refused with a readable message.
	expectingBadKey = true;
	await options.fill('#key-input', 'sk_live_not_a_real_key_000000');
	await options.click('#key-save');
	await options.waitForFunction(() => document.getElementById('key-msg').classList.contains('warn'), null, { timeout: 30000 });
	expectingBadKey = false;
	log('bad key refused:', await options.textContent('#key-msg'));

	await options.fill('#key-input', apiKey);
	await options.click('#key-save');
	await options.waitForFunction(() => document.getElementById('key-msg').classList.contains('ok'), null, { timeout: 30000 });
	log('key connected:', await options.textContent('#acct-pill'));

	// Popup, opened as a page at the real popup width.
	const popup = await context.newPage();
	watch(popup, 'popup');
	await popup.setViewportSize({ width: 380, height: 640 });
	await popup.goto(`chrome-extension://${extId}/popup.html`);
	await popup.waitForSelector('#forge-form:not([hidden])');
	log('popup shows the prompt form:', await popup.textContent('#account'));

	// Too-short prompt is caught before any request.
	await popup.fill('#prompt', 'ab');
	await popup.click('#forge-btn');
	await popup.waitForFunction(() => document.getElementById('forge-msg').classList.contains('warn'));
	log('short prompt refused:', await popup.textContent('#forge-msg'));

	await popup.fill('#prompt', PROMPT);
	await popup.click('#forge-btn');
	log('prompt sent:', PROMPT);

	// The image job goes through the worker's startJob, the same path a right-click takes.
	const imageJob = await options.evaluate(
		(imageUrl) => chrome.runtime.sendMessage({ type: 'forge-image', imageUrl, pageUrl: 'https://three.ws/forge' }),
		IMAGE,
	);
	if (imageJob?.job?.status === 'failed') throw new Error(`image job refused: ${imageJob.job.error}`);
	log('image job sent:', IMAGE);

	// The data: URL guard answers without a request.
	const inline = await options.evaluate(() =>
		chrome.runtime.sendMessage({ type: 'forge-image', imageUrl: 'data:image/png;base64,AAAA', pageUrl: 'https://example.com/' }),
	);
	if (inline?.job?.status !== 'failed' || inline.job.errorCode !== 'invalid_image_url') {
		throw new Error('an inline data: image was not refused');
	}
	log('inline image refused:', inline.job.error);
	await options.evaluate((id) => chrome.runtime.sendMessage({ type: 'remove', id }), inline.job.id);

	// Watch the popup until both real jobs finish.
	const start = Date.now();
	let lastLine = '';
	for (;;) {
		const jobs = await popup.evaluate(async () => (await chrome.storage.local.get('jobs')).jobs || []);
		const line = jobs.map((j) => `${j.source}:${j.status}${j.etaRemainingSeconds ? `(${j.etaRemainingSeconds}s)` : ''}`).join(' ');
		if (line !== lastLine) log(line, `${Math.round((Date.now() - start) / 1000)}s`);
		lastLine = line;
		const failed = jobs.find((j) => j.status === 'failed');
		if (failed) throw new Error(`${failed.source} job failed: ${failed.error}`);
		if (jobs.length >= 2 && jobs.every((j) => j.status === 'done')) break;
		if (Date.now() - start > JOB_TIMEOUT_MS) throw new Error('jobs did not finish in time');
		await new Promise((r) => setTimeout(r, 3000));
	}

	const jobs = await popup.evaluate(async () => (await chrome.storage.local.get('jobs')).jobs);
	for (const job of jobs) {
		const res = await fetch(job.glbUrl);
		const buf = Buffer.from(await res.arrayBuffer());
		if (!res.ok || buf.subarray(0, 4).toString('latin1') !== 'glTF') {
			throw new Error(`${job.source} GLB is not a glTF binary (HTTP ${res.status})`);
		}
		log(`${job.source} GLB ok: ${(buf.length / 1024).toFixed(0)} KB`, job.glbUrl);
	}
	const badge = await worker.evaluate(() => chrome.action.getBadgeText({}));
	if (badge !== '') throw new Error(`badge still shows ${badge} with nothing running`);
	log('badge cleared');

	// The finished card's actions render, and the inline 3D viewer opens.
	await popup.waitForSelector('.job .btn.small');
	await popup.locator('.job').filter({ hasText: PROMPT.slice(0, 20) }).getByRole('button', { name: 'View in 3D' }).click();
	await waitForModel(popup);
	log('inline viewer drew the model');

	if (SHOTS) {
		mkdirSync(OUT, { recursive: true });
		await stage(popup, ['Describe it.', 'Get a real 3D model.'], 'Free text to 3D from your toolbar, saved to your three.ws account.', join(OUT, 'screenshot-1.png'));

		// Shot 2: the image card, with its viewer.
		await popup.reload();
		await popup.waitForSelector('.job');
		await popup.locator('.job').filter({ hasText: 'Image from' }).getByRole('button', { name: 'View in 3D' }).click();
		await waitForModel(popup);
		await popup.waitForTimeout(1500); // let auto-rotate turn the model off its straight-on first frame
		await stage(popup, ['Right-click any image.', 'Make it 3D.'], 'Photos of a single object become a textured GLB you can rotate, download and share.', join(OUT, 'screenshot-2.png'));

		// Shot 3: the settings page.
		await options.reload();
		await options.waitForSelector('#connected:not([hidden])');
		await options.setViewportSize({ width: 1280, height: 800 });
		await options.screenshot({ path: join(OUT, 'screenshot-3.png') });

		await promoTile(context, join(OUT, 'promo-tile-440x280.png'));
		await sharp(join(SRC, 'icons', 'icon-128.png')).toFile(join(OUT, 'icon-128.png'));
		log('store assets written to', OUT.replace(root + '/', ''));
	}

	if (errors.length) throw new Error(`console errors:\n  ${errors.join('\n  ')}`);
	console.log('\nPASS: the Forge extension made real models end to end.');
} catch (err) {
	console.error('\nFAIL:', err.message);
	if (errors.length) console.error('console errors:\n  ' + errors.join('\n  '));
	process.exitCode = 1;
} finally {
	await context.close();
	rmSync(userDataDir, { recursive: true, force: true });
}

/**
 * A 1280x800 store screenshot of the real popup: the popup page itself, shown at
 * 1.5x on a branded backdrop with a caption. Only presentation is added; the
 * popup's pixels are the running extension's.
 */
async function stage(page, titleLines, subtitle, path) {
	const shot = await popupWindow(page);
	const lines = wrap(subtitle, 40);
	const subtitleY = 330 + (titleLines.length - 1) * 54 + 54;
	const meta = await sharp(shot).metadata();
	const scale = Math.min(1.5, 700 / meta.height);
	const w = Math.round(meta.width * scale);
	const h = Math.round(meta.height * scale);
	const popupPng = await sharp(shot).resize(w, h).png().toBuffer();
	const rounded = await sharp(popupPng)
		.composite([{ input: Buffer.from(`<svg width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="18" ry="18"/></svg>`), blend: 'dest-in' }])
		.png()
		.toBuffer();
	const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
	const backdrop = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800">
		<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1b1640"/><stop offset="1" stop-color="#0d2f33"/></linearGradient></defs>
		<rect width="1280" height="800" fill="url(#g)"/>
		<text x="80" y="330" font-family="Inter, Helvetica, Arial, sans-serif" font-size="44" font-weight="700" fill="#ffffff">${titleLines.map((l, i) => `<tspan x="80" dy="${i ? 54 : 0}">${esc(l)}</tspan>`).join('')}</text>
		<text x="80" y="${subtitleY}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="24" fill="#c9cde6">${lines.map((l, i) => `<tspan x="80" dy="${i ? 35 : 0}">${esc(l)}</tspan>`).join('')}</text>
		<text x="80" y="${subtitleY + lines.length * 35 + 40}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="22" font-weight="600" fill="#21d4c2">three.ws/forge</text>
	</svg>`);
	await sharp(backdrop)
		.composite([{ input: rounded, left: 1280 - w - 90, top: Math.round((800 - h) / 2) }])
		.png()
		.toFile(path);
}

// Greedy word wrap for SVG text (librsvg has no foreignObject or text wrapping).
function wrap(text, width) {
	const lines = [];
	let line = '';
	for (const word of text.split(/\s+/)) {
		if (line && (line + ' ' + word).length > width) {
			lines.push(line);
			line = word;
		} else line = line ? `${line} ${word}` : word;
	}
	if (line) lines.push(line);
	return lines;
}

// A 380x600 window of the real popup (Chrome's popup height limit) that shows
// the card with the open viewer whole. It crops a
// full-page capture rather than scrolling, so the sticky heading never sits on
// top of a card title.
async function popupWindow(page) {
	await page.setViewportSize({ width: 380, height: 600 });
	await page.evaluate(() => window.scrollTo(0, 0));
	await page.waitForTimeout(300); // one more turn of the auto-rotating model after the resize
	// Start at the "Your models" heading when the card with the open viewer fits
	// under it, otherwise at that card's own top.
	const top = await page.evaluate(() => {
		const y = (el) => Math.floor(el.getBoundingClientRect().top + window.scrollY);
		const section = document.querySelector('#jobs-section');
		const card = document.querySelector('.viewer')?.closest('.job');
		if (!card) return Math.max(0, y(section) - 6);
		const cardBottom = y(card) + card.offsetHeight;
		return Math.max(0, cardBottom - y(section) + 6 <= 600 ? y(section) - 6 : y(card) - 8);
	});
	const full = await page.screenshot({ fullPage: true, scale: 'css' });
	const { width, height } = await sharp(full).metadata();
	const cropTop = Math.max(0, Math.min(top, height - 600));
	return sharp(full).extract({ left: 0, top: cropTop, width, height: Math.min(600, height - cropTop) }).png().toBuffer();
}

async function promoTile(ctx, path) {
	const icon = readFileSync(join(SRC, 'icon.svg'), 'utf8');
	const page = await ctx.newPage();
	await page.setViewportSize({ width: 440, height: 280 });
	await page.setContent(`<!doctype html><html><body style="margin:0;width:440px;height:280px;display:flex;align-items:center;gap:22px;padding:0 34px;box-sizing:border-box;background:linear-gradient(135deg,#1b1640,#0d2f33);font-family:Inter,Helvetica,Arial,sans-serif;color:#fff">
		<div style="width:112px;height:112px;flex:none">${icon.replace('<svg ', '<svg width="112" height="112" ')}</div>
		<div><div style="font-size:30px;font-weight:700;line-height:1.1">three.ws Forge</div>
		<div style="font-size:17px;color:#c9cde6;margin-top:8px;line-height:1.35">Any image or sentence into a free 3D model</div></div>
	</body></html>`);
	await page.screenshot({ path });
	await page.close();
}
