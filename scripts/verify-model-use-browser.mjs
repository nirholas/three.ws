// Drive the "Use it anywhere" studio (/m/:id/use) in a real browser against a
// real public creation and prove every destination works. See docs/use-anywhere.md.
//
//   node scripts/verify-model-use-browser.mjs [--base http://localhost:3000] [--model <uuid>]
//        [--out <dir, default: OS temp>] [--skip-video]
//
// Checks, in order: the page hydrates with the model's title; every tab opens
// its panel; the live embed preview loads; each snippet chip changes the code;
// a GIF, a wallpaper and the sticker pack render from the real GLB and come
// back as real files (magic bytes checked); the QR canvas paints; an MP4
// renders when the browser has an encoder (or the "Make a GIF instead" path is
// offered when it has none); and no console error or failed same-origin
// request happened along the way. Nothing is shared: window.open is stubbed and
// the share funnel beacon is answered locally with 204.
//
// Writes one screenshot per tab plus results.json, and exits 1 on any failure.

import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

function arg(name, fallback) {
	const i = process.argv.indexOf(`--${name}`);
	return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const BASE = arg('base', 'http://localhost:3000');
const OUT = resolve(arg('out', join(tmpdir(), 'three-ws-model-use')));
const SKIP_VIDEO = process.argv.includes('--skip-video');

async function pickModel() {
	const given = arg('model', '');
	if (given) return given;
	// The newest public community creation: real, current, and keyless to read.
	const res = await fetch('https://three.ws/api/forge-gallery?scope=community&limit=1');
	if (!res.ok) throw new Error(`forge-gallery answered ${res.status}; pass --model <uuid>`);
	const { creations } = await res.json();
	if (!creations?.length) throw new Error('forge-gallery returned no creations; pass --model <uuid>');
	return creations[0].id;
}

function stubPopups() {
	window.__popups = [];
	window.open = (url) => {
		window.__popups.push(String(url));
		return { closed: false, focus() {}, close() {} };
	};
}

const MAGIC = {
	gif: (b) => b.slice(0, 6).toString('latin1') === 'GIF89a',
	png: (b) => b[0] === 0x89 && b.slice(1, 4).toString('latin1') === 'PNG',
	webp: (b) => b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP',
	mp4: (b) => b.slice(4, 8).toString('latin1') === 'ftyp',
};

const results = { base: BASE, checks: [] };
function check(name, ok, detail = '') {
	results.checks.push({ name, ok: Boolean(ok), detail });
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

async function blobBytes(page, selector) {
	const b64 = await page.$eval(selector, async (el) => {
		const r = await fetch(el.src);
		const buf = new Uint8Array(await r.arrayBuffer());
		let s = '';
		for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
		return btoa(s);
	});
	return Buffer.from(b64, 'base64');
}

async function main() {
	mkdirSync(OUT, { recursive: true });
	const id = await pickModel();
	results.model = id;
	const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
	const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
	await context.addInitScript(stubPopups);
	const page = await context.newPage();

	const consoleErrors = [];
	const failedRequests = [];
	page.on('console', (m) => {
		if (m.type() === 'error') consoleErrors.push(m.text());
	});
	page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
	page.on('requestfailed', (r) => {
		const u = r.url();
		const why = r.failure()?.errorText || '';
		// ERR_ABORTED is the browser cancelling in-flight loads on navigation (the reload check), not a failure.
		if (u.startsWith(BASE) && why !== 'net::ERR_ABORTED') failedRequests.push(`${u} ${why}`);
	});
	page.on('response', (r) => {
		const u = r.url();
		if (u.startsWith(BASE) && r.status() >= 400) failedRequests.push(`${u} ${r.status()}`);
	});
	await page.route('**/api/share-event**', (route) => route.fulfill({ status: 204, body: '' }));

	await page.goto(`${BASE}/m/${id}/use`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#mu-tab-website', { timeout: 60_000 });
	const h1 = (await page.textContent('.mu-title'))?.trim() || '';
	check('hydrates with the model title', h1.length > 0, h1.slice(0, 60));
	const canonical = await page.getAttribute('link[rel="canonical"]', 'href');
	check('canonical points at the model page', canonical?.endsWith(`/m/${id}`), canonical);

	// Website
	await page.waitForSelector('#mu-embed-iframe');
	const embedSrc = await page.getAttribute('#mu-embed-iframe', 'src');
	const embedFrame = await (await page.$('#mu-embed-iframe')).contentFrame();
	const embedReady = await embedFrame
		.waitForFunction(() => document.querySelector('model-viewer')?.loaded === true, null, { timeout: 90_000 })
		.then(() => true, () => false);
	check('live embed preview loads the model', embedReady, embedSrc);
	const embedBanner = await embedFrame.evaluate(() => /Cookies and analytics/.test(document.body.innerText));
	check('embed shows no cookie banner inside a host page', !embedBanner);
	const chips = await page.$$eval('[data-snippet]', (els) => els.map((e) => e.dataset.snippet));
	const codes = new Set();
	for (const chip of chips) {
		await page.click(`[data-snippet="${chip}"]`);
		codes.add(await page.textContent('#mu-snippet-code'));
	}
	check('every snippet chip produces distinct code', codes.size === chips.length, `${chips.length} chips`);
	await page.screenshot({ path: join(OUT, 'website.png'), fullPage: true });

	// Social: GIF (and video unless skipped)
	await page.click('#mu-tab-social');
	await page.waitForSelector('#mu-gif-go');
	await page.click('#mu-gif-go');
	await page.waitForSelector('#mu-gif-out img, #mu-gif-out .mu-error', { timeout: 240_000 });
	const gifErr = await page.$('#mu-gif-out .mu-error');
	if (gifErr) check('renders a GIF', false, await gifErr.textContent());
	else {
		const bytes = await blobBytes(page, '#mu-gif-out img');
		check('renders a GIF', MAGIC.gif(bytes), `${bytes.length} bytes`);
	}
	if (!SKIP_VIDEO) {
		await page.click('[data-value="square"]');
		await page.click('#mu-video-go');
		await page.waitForSelector('#mu-video-out video, #mu-video-out .mu-error', { timeout: 420_000 });
		const vErr = await page.$('#mu-video-out .mu-error');
		if (vErr) {
			const offered = Boolean(await page.$('#mu-video-out [data-to-gif]'));
			check('video: no encoder, GIF fallback offered', offered, (await vErr.textContent()).trim());
		} else {
			const bytes = await blobBytes(page, '#mu-video-out video');
			check('renders an MP4', MAGIC.mp4(bytes), `${bytes.length} bytes`);
		}
	}
	await page.screenshot({ path: join(OUT, 'social.png'), fullPage: true });

	// Phone: QR, wallpaper, stickers
	await page.click('#mu-tab-phone');
	await page.waitForSelector('#mu-qr');
	await page.waitForFunction(() => {
		const c = document.querySelector('#mu-qr');
		const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
		let dark = 0;
		for (let i = 0; i < d.length; i += 4) if (d[i] < 60) dark++;
		return dark > 1000;
	}, null, { timeout: 15_000 }).then(() => check('QR code paints', true), () => check('QR code paints', false));
	await page.selectOption('#mu-wall-size', 'pixel');
	await page.click('#mu-wall-go');
	await page.waitForSelector('#mu-wall-out img, #mu-wall-out .mu-error', { timeout: 120_000 });
	const wErr = await page.$('#mu-wall-out .mu-error');
	if (wErr) check('renders a wallpaper', false, await wErr.textContent());
	else {
		const bytes = await blobBytes(page, '#mu-wall-out img');
		const dims = await page.$eval('#mu-wall-out img', (img) => `${img.naturalWidth}x${img.naturalHeight}`);
		check('renders a wallpaper PNG at the preset size', MAGIC.png(bytes) && dims === '1080x2424', dims);
	}
	await page.click('#mu-stickers-go');
	await page.waitForSelector('#mu-stickers-out img, #mu-stickers-out .mu-error', { timeout: 120_000 });
	const sErr = await page.$('#mu-stickers-out .mu-error');
	if (sErr) check('renders the sticker pack', false, await sErr.textContent());
	else {
		const n = await page.$$eval('#mu-stickers-out img', (els) => els.length);
		const bytes = await blobBytes(page, '#mu-stickers-out img');
		check('renders 4 stickers as WebP or PNG', n === 4 && (MAGIC.webp(bytes) || MAGIC.png(bytes)), `${n} stickers, first ${bytes.length} bytes`);
	}
	await page.screenshot({ path: join(OUT, 'phone.png'), fullPage: true });

	// Apps and Games: panels hydrate with their actions
	await page.click('#mu-tab-apps');
	check('apps tab shows slides and README actions', Boolean(await page.waitForSelector('#mu-pptx').catch(() => null)) && Boolean(await page.$('#mu-readme')));
	await page.screenshot({ path: join(OUT, 'apps.png'), fullPage: true });
	await page.click('#mu-tab-games');
	check('games tab shows GLB and Minecraft actions', Boolean(await page.waitForSelector('#mu-glb').catch(() => null)) && Boolean(await page.$('#mu-minecraft')));
	await page.screenshot({ path: join(OUT, 'games.png'), fullPage: true });

	// Hash routing: a reload lands on the tab in the URL.
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#mu-tab-games[aria-selected="true"]', { timeout: 60_000 }).then(
		() => check('reload restores the tab from the hash', true),
		() => check('reload restores the tab from the hash', false),
	);

	check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
	check('no failed same-origin requests', failedRequests.length === 0, failedRequests.slice(0, 5).join(' | '));

	await browser.close();
	writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
	console.log(`\nScreenshots and results.json in ${OUT}`);
	if (results.checks.some((c) => !c.ok)) process.exit(1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
