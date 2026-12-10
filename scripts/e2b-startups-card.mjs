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
// Output, 1200x675 at 2x, in public/x-media/e2b-startups/:
//   card.png  the acceptance card on the posted 2026-12-10 thread
//   hype.png  the grant amount as the hero, for the follow-up post

import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { dataUrl, esc, launchBrowser, shootCards } from './lib/x-card-kit.mjs';

const outDir = resolve('public/x-media/e2b-startups');
mkdirSync(outDir, { recursive: true });

const inter = dataUrl('public/fonts/inter-latin.woff2', 'font/woff2');
const lockup = dataUrl('public/brand/three-ws-lockup-on-dark.png', 'image/png');

const STYLE = `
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
	.pair.small img { height: 44px; }
	.pair.small { gap: 28px; }
	.pair.small .x { font-size: 30px; }
	.pair.small .e2b { font-size: 46px; }
	.hero { margin: 36px 0 0; font-weight: 800; font-size: 188px; letter-spacing: -0.045em; line-height: 0.9; }
	.hero-sub { margin: 22px 0 0; font-weight: 600; font-size: 40px; letter-spacing: -0.02em; color: #fff; }
	.hero-sub b { color: #ff3001; font-weight: 700; }
	.stats { margin-top: 34px; display: flex; gap: 14px; }
	.stat { padding: 12px 20px; border: 1px solid rgba(255,48,1,0.55); background: rgba(255,48,1,0.09);
		font-size: 21px; font-weight: 600; letter-spacing: -0.01em; }
	.stat b { color: #ff3001; font-weight: 800; }
	.hero-badge { margin-top: 36px; }
`;

const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><style>${STYLE}</style></head><body>${body}</body></html>`;
const pair = (cls = '') => `<div class="pair ${cls}"><img src="${lockup}" alt="three.ws"><span class="x">&times;</span><span class="e2b">E2B</span></div>`;
const badge = (cls = '') => `<div class="badge ${cls}"><span class="k">SPONSORED BY</span><span class="v">E2B FOR STARTUPS</span></div>`;

const cards = {
	'card.png': page(`
	${pair()}
	<h1>${esc('Accepted into E2B for Startups')}</h1>
	<p>${esc('$20K in E2B credits and Pro Tier for the three.ws agent sandbox')}</p>
	${badge()}`),
	'hype.png': page(`
	${pair('small')}
	<div class="hero">$20,000</div>
	<div class="hero-sub">in compute, plus <b>E2B Pro Tier</b></div>
	<div class="stats">
		<div class="stat"><b>100</b> sandboxes at once</div>
		<div class="stat"><b>24-hour</b> sessions</div>
		<div class="stat">A <b>microVM</b> per program</div>
	</div>
	${badge('hero-badge')}`),
};

const browser = await launchBrowser();
try {
	await shootCards(browser, outDir, cards);
} finally {
	await browser.close();
}
