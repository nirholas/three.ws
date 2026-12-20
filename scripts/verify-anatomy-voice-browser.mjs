#!/usr/bin/env node
// Drive the Grok Voice tour guide on /anatomy in a real browser, with a fake
// microphone that plays a WAV file (silence, a spoken question, silence).
// Checks that Grok connects, narrates the first step out loud (caption text
// arrives while the panel says Speaking), and that the spoken question moves
// the tour through Grok's go_to_step tool.
//
// Internal verification only: localhost servers bound to 127.0.0.1.
//   --lane own       pastes XAI_API_KEY (or XAI_INTERNAL_KEY) into the panel as
//                    a visitor's own key; the browser mints at api.x.ai.
//   --lane platform  clicks "Use the free guide"; the local API server must run
//                    with ANATOMY_XAI_KEY set.
//
//   node scripts/verify-anatomy-voice-browser.mjs --base http://127.0.0.1:3027 \
//     --lane own --mic /path/to/mic.wav --out /tmp/anatomy-voice [--id <uuid>] [--seconds 110]
//
// The mic WAV must be 48 kHz mono PCM; put the question about 40 s in so Grok
// has finished narrating step 1. Prints the state timeline, captions, steps
// and an estimated cost; exits 1 on any problem (console errors included).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const arg = (k, d) => {
	const i = process.argv.indexOf(`--${k}`);
	return i > 0 ? process.argv[i + 1] : d;
};
const base = arg('base', 'http://127.0.0.1:3000');
const lane = arg('lane', 'own');
const mic = arg('mic', '');
const out = arg('out', 'anatomy-voice-shots');
const id = arg('id', '85160213-4c15-4b00-ba96-5990b9385249');
const seconds = Number(arg('seconds', '110'));
const key = process.env.XAI_API_KEY || process.env.XAI_INTERNAL_KEY;
if (!mic) throw new Error('--mic <wav> is required (48 kHz mono PCM).');
if (lane === 'own' && !key) throw new Error('XAI_API_KEY is not set. Load ~/.config/xai/env first.');

mkdirSync(out, { recursive: true });
const problems = [];
const timeline = [];
const t0 = Date.now();
const at = () => ((Date.now() - t0) / 1000).toFixed(1);

const browser = await chromium.launch({
	args: [
		'--use-fake-ui-for-media-stream',
		'--use-fake-device-for-media-stream',
		`--use-file-for-fake-audio-capture=${mic}`,
		'--autoplay-policy=no-user-gesture-required',
		'--enable-unsafe-swiftshader',
	],
});
const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, permissions: ['microphone'] });
const page = await context.newPage();
page.on('console', (m) => {
	if (m.type() === 'error') problems.push(`console: ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));

await page.goto(`${base}/anatomy/${id}`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.anx', { timeout: 90_000 });
await page.getByRole('button', { name: 'Reject' }).click({ timeout: 3_000 }).catch(() => {});
await page.getByRole('tab', { name: 'How it works' }).click();
await page.locator('.anx-cta-guide').click();
await page.waitForSelector('.anp-voice:not([hidden])');

if (lane === 'own') {
	await page.fill('.anp-voice__key', key);
	await page.getByRole('button', { name: 'Start on my key' }).click();
} else {
	const free = page.getByRole('button', { name: 'Use the free guide' });
	await free.waitFor({ timeout: 15_000 });
	await free.click();
}
const started = Date.now();

let lastState = '';
let lastStep = '';
let lastCaption = '';
let spokeStep1 = false;
let moved = false;
const captions = [];
while (Date.now() - started < seconds * 1000) {
	const snap = await page.evaluate(() => {
		const panel = document.querySelector('.anp-voice');
		return {
			state: panel?.dataset.state || '',
			caption: panel?.querySelector('.anp-voice__caption')?.textContent || '',
			you: panel?.querySelector('.anp-voice__you')?.textContent || '',
			meter: panel?.querySelector('.anp-voice__meter')?.textContent || '',
			error: panel?.querySelector('.anp-voice__error')?.textContent || '',
			step: document.querySelector('.anx-tour:not([hidden]) .anx-eyebrow')?.textContent || '',
		};
	});
	if (snap.error) {
		problems.push(`panel error: ${snap.error}`);
		break;
	}
	if (snap.state !== lastState) {
		timeline.push(`${at()}s state ${snap.state}`);
		lastState = snap.state;
	}
	if (snap.step !== lastStep) {
		timeline.push(`${at()}s tour ${snap.step || '(closed)'}`);
		if (lastStep.startsWith('Step 1 ') && snap.step.startsWith('Step 2 ')) moved = true;
		lastStep = snap.step;
		await page.screenshot({ path: join(out, `step-${captions.length}-${at()}s.png`) });
	}
	if (snap.caption && snap.caption !== lastCaption && snap.caption.length < lastCaption.length) captions.push(lastCaption);
	if (snap.state === 'speaking' && snap.caption.length > 40 && lastStep.startsWith('Step 1 ')) spokeStep1 = true;
	lastCaption = snap.caption;
	if (snap.you && !timeline.some((l) => l.includes(snap.you))) timeline.push(`${at()}s heard ${snap.you}`);
	if (moved && snap.state === 'listening' && Date.now() - started > 20_000) break;
	await page.waitForTimeout(400);
}
captions.push(lastCaption);
const meter = await page.locator('.anp-voice__meter').textContent().catch(() => '');
await page.screenshot({ path: join(out, 'final.png') });
await page.getByRole('button', { name: 'End' }).click().catch(() => {});
const minutes = (Date.now() - started) / 60_000;
await browser.close();

if (!spokeStep1) problems.push('Grok never spoke a caption on step 1');
if (!moved) problems.push('the spoken question did not move the tour from step 1 to step 2');

const report = { lane, minutes: Number(minutes.toFixed(2)), est_usd: Number((minutes * 0.08).toFixed(3)), meter, timeline, captions: captions.filter(Boolean), problems };
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(problems.length ? 1 : 0);
