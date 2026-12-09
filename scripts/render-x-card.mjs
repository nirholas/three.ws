#!/usr/bin/env node
// Render a self-contained HTML post card (docs/x-posts/media/*.html) to a PNG
// beside it, at 2x for a crisp image on X.
//
// Usage: node scripts/render-x-card.mjs <card.html> [out.png]
// The card's <html>/<body> size sets the viewport (e.g. 1080x1350 for 4:5).
import { chromium } from 'playwright';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [input, output] = process.argv.slice(2);
if (!input) {
	console.error('Usage: node scripts/render-x-card.mjs <card.html> [out.png]');
	process.exit(1);
}
const src = resolve(input);
const out = resolve(output || src.replace(/\.html?$/i, '.png'));

const browser = await chromium.launch();
try {
	const page = await browser.newPage({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 2, colorScheme: 'dark' });
	await page.goto(pathToFileURL(src).href, { waitUntil: 'load' });
	await page.evaluate(() => document.fonts.ready);
	const size = await page.evaluate(() => {
		const r = document.body.getBoundingClientRect();
		return { width: Math.round(r.width), height: Math.round(r.height) };
	});
	await page.setViewportSize(size);
	const overflow = await page.evaluate(() => document.body.scrollHeight - document.body.clientHeight);
	if (overflow > 0) console.warn(`warning: content overflows the card by ${overflow}px`);
	await page.screenshot({ path: out, clip: { x: 0, y: 0, ...size } });
	console.log(`wrote ${out} (${size.width * 2}x${size.height * 2})`);
} finally {
	await browser.close();
}
