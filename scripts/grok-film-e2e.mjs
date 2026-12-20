#!/usr/bin/env node
// Drives "Describe a move" on /video-to-motion in a real browser, end to end:
// Grok plans the shot, Grok Imagine films it, the page captures the motion and
// Grok checks it. Spends real money on the key it is given (about $0.15 on
// lite, about $0.90 on full), so it only runs with --live.
//
//   node scripts/grok-film-e2e.mjs --base http://127.0.0.1:3000 --out <dir>             # UI states and a bad key, free
//   XAI_BYOK_KEY=xai-... node scripts/grok-film-e2e.mjs --live --move "jumping jacks" --quality full --out <dir>
//
// The key is read from XAI_BYOK_KEY and typed into the page like a visitor
// would; it is never printed. Pass --remember to tick "Remember on this device".

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);

const BASE = opt('base', 'http://127.0.0.1:3000');
const OUT = opt('out', 'grok-film-e2e');
const MOVE = opt('move', 'jumping jacks');
const QUALITY = opt('quality', 'lite');
const LIVE = flag('live');
const KEY = process.env.XAI_BYOK_KEY || '';

if (LIVE && !/^xai-/.test(KEY)) {
	console.error('--live needs XAI_BYOK_KEY set to an xAI key.');
	process.exit(2);
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1360, height: 1000 } });
const problems = [];
const xai = [];
page.on('console', (m) => {
	if (m.type() === 'error' || m.type() === 'warning') problems.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('request', (r) => {
	const url = r.url();
	if (url.startsWith('https://api.x.ai/')) xai.push(`${r.method()} ${new URL(url).pathname}`);
	// The key must only ever travel to xAI.
	const auth = r.headers().authorization || '';
	if (KEY && auth.includes(KEY) && !url.startsWith('https://api.x.ai/')) problems.push(`KEY LEAK: sent to ${new URL(url).origin}`);
	if (KEY && url.includes(KEY)) problems.push(`KEY LEAK: in a URL to ${new URL(url).origin}`);
	const body = r.postData() || '';
	if (KEY && body.includes(KEY)) problems.push(`KEY LEAK: in a request body to ${new URL(url).origin}`);
});

// Keep the clip Grok made, as proof and for replaying the capture offline.
page.on('response', async (r) => {
	if (!r.url().includes('/api/grok-film-video') || r.status() !== 200) return;
	try {
		await writeFile(join(OUT, 'grok-video.mp4'), await r.body());
		console.log('saved grok-video.mp4');
	} catch (err) {
		console.log('could not save the clip:', err.message);
	}
});

const shot = async (name) => {
	await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
	console.log(`screenshot ${name}.png`);
};

await page.goto(`${BASE}/video-to-motion`, { waitUntil: 'networkidle' });
// The analytics banner covers the lower part of the page until it is answered.
await page.click('.tw-consent button[data-act="reject"]', { timeout: 5000 }).catch(() => {});
await shot('01-upload-tab');
await page.click('#vtm-tab-grok');
await page.waitForSelector('#vtm-source-grok:not([hidden])');
await page.waitForTimeout(400);
await shot('02-grok-tab');

// Empty submit, then a key that is not an xAI key: both stop before any call.
await page.click('#vtm-grok-go');
console.log('empty move:', await page.textContent('#vtm-grok-error'));
await page.click('#vtm-grok-samples button:first-child');
await page.fill('#vtm-grok-key', 'sk-not-an-xai-key');
await page.click('#vtm-grok-go');
console.log('wrong key shape:', await page.textContent('#vtm-grok-error'));
await shot('03-key-shape-error');

// A well-formed key xAI rejects: one free 4xx from api.x.ai.
await page.fill('#vtm-grok-key', 'xai-thisisnotarealkeyatall000000000000000000');
await page.click('#vtm-grok-go');
await page.waitForSelector('#vtm-stage-failed:not([hidden])', { timeout: 60_000 });
console.log('rejected key:', await page.textContent('#vtm-fail-reason'));
await shot('04-rejected-key');
await page.click('#vtm-retry');
await page.click('#vtm-grok-forget').catch(() => {});

if (LIVE) {
	await page.fill('#vtm-grok-move', MOVE);
	await page.fill('#vtm-grok-key', KEY);
	if (flag('remember')) await page.check('#vtm-grok-remember');
	await page.selectOption('#vtm-grok-quality', QUALITY);
	const t0 = Date.now();
	await page.click('#vtm-grok-go');
	const seen = new Set();
	let note = '';
	let noteSince = Date.now();
	// Plan, film, download, capture: follow the overlay until the stage is ready.
	for (;;) {
		if (await page.isVisible('#vtm-stage-failed')) {
			console.log('FAILED:', await page.textContent('#vtm-fail-reason'));
			await shot('09-failed');
			break;
		}
		// The result is on stage once the playback controls show. (#vtm-stage-ready
		// is an empty marker element, so Playwright never counts it as visible.)
		if (await page.isVisible('#vtm-controls')) break;
		const title = (await page.textContent('#vtm-processing-title').catch(() => '')) || '';
		if (title && !seen.has(title)) {
			seen.add(title);
			console.log(`${Math.round((Date.now() - t0) / 1000)}s  ${title}`);
			await shot(`05-${seen.size}-${title.toLowerCase().replace(/[^a-z]+/g, '-').slice(0, 30)}`);
		}
		const now = (await page.textContent('#vtm-processing-note').catch(() => '')) || '';
		if (now !== note) {
			note = now;
			noteSince = Date.now();
		} else if (Date.now() - noteSince > 4 * 60_000) {
			console.log(`STALLED for 4 minutes at: ${title} | ${note}`);
			await shot('09-stalled');
			break;
		}
		if (Date.now() - t0 > 25 * 60_000) throw new Error('the run took more than 25 minutes');
		await page.waitForTimeout(1500);
	}
	if (await page.isVisible('#vtm-controls')) {
		console.log(`${Math.round((Date.now() - t0) / 1000)}s  on stage`);
		await page.waitForFunction(() => !document.querySelector('#vtm-grok-verdict')?.hasAttribute('aria-busy'), null, { timeout: 180_000 });
		await page.waitForTimeout(1200);
		await shot('06-result');
		const card = await page.locator('#vtm-grok-card').screenshot({ path: join(OUT, '07-grok-card.png') }).then(() => true).catch(() => false);
		if (card) console.log('screenshot 07-grok-card.png');
		console.log('verdict:', (await page.textContent('#vtm-grok-verdict')).replace(/\s+/g, ' ').slice(0, 600));
		console.log('costs:', (await page.textContent('#vtm-grok-costs')).replace(/\s+/g, ' '), '|', await page.textContent('#vtm-grok-total'));
		console.log('plan:', (await page.textContent('#vtm-grok-prompt')).slice(0, 600));
		const [glb] = await Promise.all([page.waitForEvent('download'), page.click('#vtm-export-glb')]);
		const path = join(OUT, await glb.suggestedFilename());
		await glb.saveAs(path);
		console.log('downloaded', path);
	}
	console.log(`total ${Math.round((Date.now() - t0) / 1000)}s`);
}

console.log('xAI calls:', xai.join(', ') || 'none');
console.log(problems.length ? `console problems:\n  ${problems.join('\n  ')}` : 'console: clean');
await writeFile(join(OUT, 'console.txt'), problems.join('\n'));
await browser.close();
process.exit(problems.some((p) => p.startsWith('KEY LEAK') || p.startsWith('pageerror')) ? 1 : 0);
