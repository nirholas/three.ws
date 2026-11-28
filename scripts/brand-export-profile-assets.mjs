#!/usr/bin/env node
// Renders public/brand/three-full.svg into the image sizes third-party team profiles ask for
// (Postman team settings, and any directory with the same slots).
//
// The SVG draws its mark through luminance masks over embedded PNGs (feColorMatrix filters),
// which simple rasterizers drop, so this renders it in real Chromium.
//
// Usage:
//   node scripts/brand-export-profile-assets.mjs [--out <dir>] [--bg "#0a0a0f"]
//
// Writes to public/brand/profile/ by default:
//   three-ws-profile-512.png   square profile photo, transparent background
//   three-ws-profile-400.png   square profile photo, solid background (for slots that reject alpha)
//   three-ws-cover-1600x400.png cover photo, mark centered on the solid background
//   three-ws-banner-1500x504.png text-only banner ("three.ws" in Inter) for ~3:1 banner slots
//   three-ws-favicon-32.ico    single-size 32x32 ICO (Postman rejects multi-size icons)
//   three-ws-favicon-16.ico    single-size 16x16 ICO
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SVG = path.join(ROOT, 'public/brand/three-full.svg');
const arg = (name, fallback) => {
	const i = process.argv.indexOf(name);
	return i > -1 ? process.argv[i + 1] : fallback;
};
const OUT = path.resolve(arg('--out', path.join(ROOT, 'public/brand/profile')));
const BG = arg('--bg', '#0a0a0f');

const svgUri = `data:image/svg+xml;base64,${readFileSync(SVG).toString('base64')}`;
const interUri = `data:font/woff2;base64,${readFileSync(path.join(ROOT, 'public/fonts/inter-latin.woff2')).toString('base64')}`;

// The wordmark set in the site's font, white on the solid background.
function bannerHtml({ width, height, fontSize, background }) {
	return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:Inter;src:url(${interUri}) format('woff2');font-weight:100 900;}
html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:${background};}
body{display:flex;align-items:center;justify-content:center;}
span{font-family:Inter,sans-serif;font-weight:600;font-size:${fontSize}px;letter-spacing:-0.03em;color:#fff;line-height:1;}
</style></head><body><span id="t">three.ws</span></body></html>`;
}

async function renderBanner(page, opts) {
	await page.setViewportSize({ width: opts.width, height: opts.height });
	await page.setContent(bannerHtml(opts), { waitUntil: 'load' });
	await page.evaluate(() => document.fonts.ready);
	const loaded = await page.evaluate(() => document.fonts.check('600 16px Inter'));
	if (!loaded) throw new Error('Inter did not load for the banner');
	return page.screenshot({ type: 'png' });
}

// One render: a viewport of width x height, the mark drawn at markSize px, centered.
function html({ width, height, markSize, background }) {
	return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:${background};}
body{display:flex;align-items:center;justify-content:center;}
img{width:${markSize}px;height:${markSize}px;display:block;image-rendering:auto;}
</style></head><body><img id="m" src="${svgUri}" alt=""></body></html>`;
}

async function render(page, { width, height, markSize, background = 'transparent' }) {
	await page.setViewportSize({ width, height });
	await page.setContent(html({ width, height, markSize, background }), { waitUntil: 'load' });
	await page.waitForFunction(() => {
		const img = document.getElementById('m');
		return img.complete && img.naturalWidth > 0;
	});
	return page.screenshot({ type: 'png', omitBackground: background === 'transparent' });
}

// ICO container holding one PNG-compressed image (valid since Windows Vista, accepted by browsers).
function icoFromPng(png, size) {
	const header = Buffer.alloc(22);
	header.writeUInt16LE(0, 0); // reserved
	header.writeUInt16LE(1, 2); // type: icon
	header.writeUInt16LE(1, 4); // image count
	header.writeUInt8(size >= 256 ? 0 : size, 6);
	header.writeUInt8(size >= 256 ? 0 : size, 7);
	header.writeUInt8(0, 8); // palette
	header.writeUInt8(0, 9); // reserved
	header.writeUInt16LE(1, 10); // color planes
	header.writeUInt16LE(32, 12); // bits per pixel
	header.writeUInt32LE(png.length, 14);
	header.writeUInt32LE(22, 18); // image offset
	return Buffer.concat([header, png]);
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
try {
	const page = await browser.newPage({ deviceScaleFactor: 1 });
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

	const outputs = {
		'three-ws-profile-512.png': await render(page, { width: 512, height: 512, markSize: 512 }),
		'three-ws-profile-400.png': await render(page, { width: 400, height: 400, markSize: 340, background: BG }),
		'three-ws-cover-1600x400.png': await render(page, { width: 1600, height: 400, markSize: 300, background: BG }),
		'three-ws-banner-1500x504.png': await renderBanner(page, { width: 1500, height: 504, fontSize: 168, background: BG }),
		'three-ws-favicon-32.ico': icoFromPng(await render(page, { width: 32, height: 32, markSize: 32 }), 32),
		'three-ws-favicon-16.ico': icoFromPng(await render(page, { width: 16, height: 16, markSize: 16 }), 16),
	};
	if (errors.length) throw new Error(`render errors:\n${errors.join('\n')}`);

	for (const [name, buf] of Object.entries(outputs)) {
		writeFileSync(path.join(OUT, name), buf);
		console.log(`${path.relative(ROOT, path.join(OUT, name))}  ${buf.length} bytes`);
	}
} finally {
	await browser.close();
}
