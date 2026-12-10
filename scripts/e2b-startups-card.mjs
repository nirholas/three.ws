#!/usr/bin/env node
// The image for the E2B for Startups announcement thread
// (queue item e2b-startups in data/x-content/queue.json, docs/partners/e2b-startups-announcement.md):
// a pure black ground (#000000, the owner's chosen color), our lockup beside an
// E2B wordmark set in type, one headline, and the program badge drawn in E2B's
// published badge colors (black label, #ff3001 value), the same badge the README
// carries. No E2B logo file is used: the wordmark is plain text, so nothing here
// alters or recombines their mark.
//
//   node scripts/e2b-startups-card.mjs
//
// Output: public/x-media/e2b-startups/card.png, 1200x675 at 2x.

import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { dataUrl, esc, launchBrowser, shootCards } from './lib/x-card-kit.mjs';

const outDir = resolve('public/x-media/e2b-startups');
mkdirSync(outDir, { recursive: true });

const inter = dataUrl('public/fonts/inter-latin.woff2', 'font/woff2');
const lockup = dataUrl('public/brand/three-ws-lockup-on-dark.png', 'image/png');

const headline = 'Accepted into E2B for Startups';
const sub = '$20K in E2B credits and Pro Tier for the three.ws agent sandbox';

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
	@font-face { font-family: 'Inter'; font-weight: 100 900; src: url('${inter}') format('woff2'); }
	* { box-sizing: border-box; }
	body { margin: 0; width: 1200px; height: 675px; overflow: hidden; background: #000000; color: #fff;
		font-family: 'Inter', sans-serif; -webkit-font-smoothing: antialiased;
		display: flex; flex-direction: column; align-items: center; justify-content: center; }
	.pair { display: flex; align-items: center; gap: 40px; }
	.pair img { height: 64px; width: auto; display: block; }
	.x { font-weight: 300; font-size: 44px; color: rgba(255,255,255,0.45); line-height: 1; }
	.e2b { font-weight: 800; font-size: 66px; letter-spacing: -0.02em; line-height: 1; }
	h1 { margin: 76px 0 0; font-weight: 600; font-size: 54px; letter-spacing: -0.025em; }
	p { margin: 18px 0 0; font-weight: 400; font-size: 24px; color: rgba(255,255,255,0.62); }
	.badge { margin-top: 64px; display: flex; font-weight: 700; font-size: 15px; letter-spacing: 0.12em; }
	.badge span { padding: 10px 16px; }
	.badge .k { background: #000; border: 1px solid rgba(255,255,255,0.28); border-right: 0; }
	.badge .v { background: #ff3001; }
</style></head><body>
	<div class="pair"><img src="${lockup}" alt="three.ws"><span class="x">&times;</span><span class="e2b">E2B</span></div>
	<h1>${esc(headline)}</h1>
	<p>${esc(sub)}</p>
	<div class="badge"><span class="k">SPONSORED BY</span><span class="v">E2B FOR STARTUPS</span></div>
</body></html>`;

const browser = await launchBrowser();
try {
	await shootCards(browser, outDir, { 'card.png': html });
} finally {
	await browser.close();
}
