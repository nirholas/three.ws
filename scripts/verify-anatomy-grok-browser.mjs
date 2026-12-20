#!/usr/bin/env node
// Drive Grok on /anatomy in a real browser: pick Grok, paste a key, watch the
// machine draw while Grok writes it, then ask Grok about it and check that the
// explorer frames the parts it named. Internal verification only: run it
// against a localhost dev server with the internal key standing in as a
// visitor's own key (XAI_API_KEY from ~/.config/xai/env). The key goes into the
// page exactly as a visitor's would and leaves this machine only toward api.x.ai.
//
//   set -a; . ~/.config/xai/env; set +a
//   node scripts/verify-anatomy-grok-browser.mjs --base http://localhost:3017 --out /tmp/anatomy-grok \
//     [--prompt "A V8 engine"] [--ask "What drives the valves?"] [--bad-key]
//
// Prints timings, the answer, the parts shown and the xAI cost; exits 1 on any
// problem (console errors included).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const arg = (k, d) => {
	const i = process.argv.indexOf(`--${k}`);
	return i > 0 ? process.argv[i + 1] : d;
};
const base = arg('base', 'http://localhost:3000');
const out = arg('out', 'anatomy-grok-shots');
const prompt = arg('prompt', 'A V8 engine: pistons, crankshaft, cams and valves in time');
const questions = [arg('ask', 'How do the cams know when to open the valves?'), 'Which part takes the most force?'];
const badKey = process.argv.includes('--bad-key');
// --no-webgl: the page's still-drawing fallback, for checking the flow on a
// machine whose software GL is too slow to keep up with the stream.
const noWebgl = process.argv.includes('--no-webgl');
// --id <uuid>: skip the build and ask Grok about a saved or featured machine.
const designId = arg('id', '');
const key = process.env.XAI_API_KEY;
if (!key && !badKey) throw new Error('XAI_API_KEY is not set. Load ~/.config/xai/env first.');
const timeout = 240_000;

mkdirSync(out, { recursive: true });
const problems = [];
const report = { prompt, questions: [] };
const browser = await chromium.launch({ args: noWebgl ? ['--disable-webgl', '--disable-webgl2', '--disable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(timeout);
page.on('console', (msg) => {
	if (msg.type() !== 'error' && msg.type() !== 'warning') return;
	const text = msg.text();
	if (/favicon|GPU stall|ReadPixels|WebGL-|swiftshader|\[vite\]/i.test(text)) return;
	// No database on a local dev server: the publish answers 503 and the page says so.
	if (/status of 503/.test(text)) return;
	problems.push(`[${msg.type()}] ${text}`);
});
page.on('pageerror', (err) => problems.push(`[pageerror] ${err.message}`));
const xaiCalls = [];
page.on('request', (req) => {
	if (req.url().startsWith('https://api.x.ai/')) xaiCalls.push(req.url());
	// The key must never travel to three.ws.
	if (req.url().startsWith(base) && key && (req.postData() || '').includes(key)) problems.push(`key sent to three.ws: ${req.url()}`);
});

const shot = async (name) => {
	const cdp = await page.context().newCDPSession(page);
	const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', optimizeForSpeed: true });
	writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
	await cdp.detach();
};

await page.addInitScript(() => localStorage.setItem('threews:cookie-consent', JSON.stringify({ analytics: 'denied', v: 1, ts: Date.now() })));
const step = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
step('open /anatomy');
if (designId) {
	await page.addInitScript((k) => sessionStorage.setItem('twx_xai_byok', k), key);
	await page.goto(`${base}/anatomy/${designId}`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#anpAskOpen:not([hidden])');
	step(`opened ${await page.textContent('#anpTitle')}`);
	await page.waitForTimeout(8000);
	await shot('10-design');
	await askAll();
	await finish();
}
await page.goto(`${base}/anatomy`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('.anp-writer__opt[data-writer="grok"]');
step('pick Grok');
await page.click('.anp-writer__opt[data-writer="grok"]');
if (await page.isHidden('#anpGrokKey')) problems.push('key panel did not open after picking Grok');
await page.fill('#anpGrokKeyInput', badKey ? 'xai-ThisIsNotARealKeyButLooksLikeOne0000000000' : key);
await page.fill('#anpPrompt', prompt);
await shot('01-home-grok');

const t0 = Date.now();
step('build');
await page.click('#anpSubmit');

if (badKey) {
	await page.waitForSelector('#anpDesignError:not([hidden])');
	const msg = await page.textContent('#anpDesignError');
	console.log('bad key message:', msg.replace(/\s+/g, ' ').trim());
	if (!/did not accept that API key/.test(msg)) problems.push('bad key did not produce the key message');
	await shot('bad-key');
} else {
	// SwiftShader starves requestAnimationFrame, so poll on a timer and log.
	const status = () => page.evaluate(() => ({ status: document.querySelector('#anpStatusText')?.textContent || '', skeleton: !document.querySelector('#anpSkeleton')?.hidden, statusShown: !document.querySelector('#anpStatus')?.hidden }));
	const poll = setInterval(async () => step(JSON.stringify(await status().catch((e) => e.message))), 10_000);
	await page.waitForFunction(() => document.querySelector('#anpSkeleton')?.hidden, null, { polling: 500 });
	report.firstPartMs = Date.now() - t0;
	console.log(`first part on stage after ${report.firstPartMs} ms`);
	await page.waitForTimeout(6000);
	report.progressStatus = await page.textContent('#anpStatusText');
	await shot('02-drawing');
	await page.waitForFunction(() => document.querySelector('#anpStatus')?.hidden, null, { polling: 1000, timeout });
	clearInterval(poll);
	report.doneMs = Date.now() - t0;
	report.title = await page.textContent('#anpTitle');
	report.credit = await page.textContent('#anpCreditText');
	report.warn = (await page.isVisible('#anpWarn')) ? await page.textContent('#anpWarn') : '';
	report.parts = await page.evaluate(() => document.querySelectorAll('.anx-side li').length);
	console.log(`done after ${report.doneMs} ms: "${report.title}" (${report.credit})`);
	if (!/Built by Grok/.test(report.credit)) problems.push(`credit reads "${report.credit}"`);
	await page.waitForTimeout(2500);
	await shot('03-built');

	await askAll();
	// Phone layout.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.waitForTimeout(1500);
	await shot('07-phone');
}

await finish();

async function askAll() {
	await page.click('#anpAskOpen');
	await page.waitForSelector('#anpAsk:not([hidden]) .anp-ask__chips .anp-chip');
	await shot('04-ask-open');
	for (const [i, q] of questions.entries()) {
		const tq = Date.now();
		await page.fill('#anpAskInput', q);
		await page.press('#anpAskInput', 'Enter');
		await page.waitForSelector('.anp-ask__msg--grok.is-streaming');
		await page.waitForSelector('.anp-ask__msg--grok.is-streaming', { state: 'detached' });
		const answers = page.locator('.anp-ask__msg--grok');
		const last = answers.nth((await answers.count()) - 1);
		const answer = (await last.locator('.anp-ask__text').textContent()).trim();
		const shown = await last.locator('.anp-ask__part:not(.anp-ask__part--all)').allTextContents();
		const cost = await page.textContent('#anpAskCost');
		report.questions.push({ q, ms: Date.now() - tq, answer, shown, cost });
		console.log(`\nQ: ${q}\nA (${Date.now() - tq} ms): ${answer}\nshowing: ${shown.join(', ') || '(whole machine)'}  ${cost}`);
		if (!answer) problems.push(`no answer to "${q}"`);
		if (/SHOW:/i.test(answer)) problems.push('SHOW line leaked into the answer');
		await page.waitForTimeout(2500);
		await shot(`05-ask-${i + 1}`);
	}
	const chip = page.locator('.anp-ask__part:not(.anp-ask__part--all)').first();
	if (await chip.count()) {
		await chip.click();
		await page.waitForTimeout(2000);
		await shot('06-part-chip');
	}
}

async function finish() {
	report.xaiCalls = xaiCalls.length;
	report.problems = problems;
	writeFileSync(join(out, 'results.json'), JSON.stringify(report, null, 2));
	await browser.close();
	console.log(`\nxAI calls from the browser: ${xaiCalls.length}`);
	if (problems.length) {
		console.log('PROBLEMS:\n' + problems.join('\n'));
		process.exit(1);
	}
	console.log('OK');
	process.exit(0);
}
