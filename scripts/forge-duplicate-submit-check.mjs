#!/usr/bin/env node
// Browser proof that one press of Generate on /forge is one /api/forge request,
// whatever the hand does: a double click, Enter plus a click, and a back then
// forward navigation while the job is still being started.
//
// Every /api/forge call is answered inside the browser (page.route), so this
// never reaches a server and never starts a generation. The signed-in check
// (/api/auth/me) is answered the same way, because a session cookie for
// three.ws is never sent to localhost. Everything else on the page is the real
// dev server.
//
//   npx vite --port 4186 --strictPort     (in another terminal)
//   node scripts/forge-duplicate-submit-check.mjs [--base http://localhost:4186]
//
// Exits 0 when every case holds, 1 with the failing case otherwise.

import { chromium } from 'playwright';

const argBase = process.argv.indexOf('--base');
const BASE = (argBase > 0 ? process.argv[argBase + 1] : process.env.BASE) || 'http://localhost:4186';
const HOLD_MS = 2500;

const browser = await chromium.launch({
	args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

// One fresh context per case: its own storage, its own record of POSTs.
async function openForge() {
	const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	const posts = [];
	const errors = [];
	page.on('pageerror', (err) => errors.push(String(err?.message || err)));
	await context.route('**/api/auth/me', (route) =>
		route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'dup-check', email: null } }) }),
	);
	await context.route(/\/api\/forge(\?.*)?$/, async (route) => {
		const req = route.request();
		if (req.method() === 'POST') {
			posts.push({ key: req.headers()['idempotency-key'] || null, body: req.postData() });
			await new Promise((r) => setTimeout(r, HOLD_MS));
			return route
				.fulfill({
					status: 202,
					contentType: 'application/json',
					body: JSON.stringify({ job_id: 'dup-check-job', status: 'queued', tier: 'standard', backend: 'trellis_selfhost' }),
				})
				.catch(() => {});
		}
		const url = new URL(req.url());
		if (url.searchParams.get('job')) {
			return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'running', progress: 0.1 }) });
		}
		return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: 'not_found' }) });
	});
	await page.goto(`${BASE}/forge`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
	await page.waitForSelector('#prompt', { state: 'visible', timeout: 120_000 });
	await page.waitForFunction(() => !document.getElementById('generate')?.disabled, null, { timeout: 60_000 });
	return { context, page, posts, errors };
}

const results = [];
async function check(name, fn) {
	const session = await openForge();
	try {
		await fn(session);
		const keys = session.posts.map((p) => p.key);
		results.push({ name, ok: true, detail: `${session.posts.length} POST, key ${keys[0]?.slice(0, 8)}...` });
	} catch (err) {
		results.push({ name, ok: false, detail: err.message });
	} finally {
		await session.context.close();
	}
}

function assertOneRequest(posts, label) {
	if (posts.length !== 1) throw new Error(`${label}: expected 1 POST /api/forge, saw ${posts.length}`);
	if (!posts[0].key) throw new Error(`${label}: the POST carried no Idempotency-Key`);
}

await check('double click on Generate sends one request', async ({ page, posts }) => {
	await page.fill('#prompt', 'a brass compass, weathered');
	await page.dblclick('#generate');
	await page.waitForTimeout(HOLD_MS + 1500);
	assertOneRequest(posts, 'double click');
});

await check('Enter in the prompt plus a click on Generate sends one request', async ({ page, posts }) => {
	await page.fill('#prompt', 'a clay teapot with a chipped spout');
	await page.focus('#prompt');
	await page.keyboard.press('Enter');
	await page.click('#generate', { force: true }).catch(() => {});
	await page.waitForTimeout(HOLD_MS + 1500);
	assertOneRequest(posts, 'Enter plus click');
});

await check('back then forward while the job is starting resends under the same key only', async ({ page, posts }) => {
	await page.fill('#prompt', 'a wooden rocking horse');
	await page.click('#generate');
	await page.waitForTimeout(300);
	await page.goto(`${BASE}/forge?from=dup-check`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
	await page.goBack({ waitUntil: 'domcontentloaded', timeout: 180_000 });
	await page.waitForTimeout(500);
	await page.goForward({ waitUntil: 'domcontentloaded', timeout: 180_000 });
	await page.waitForTimeout(HOLD_MS + 4000);
	if (!posts.length) throw new Error('no POST was sent at all');
	const keys = new Set(posts.map((p) => p.key));
	const bodies = new Set(posts.map((p) => p.body));
	if (keys.has(null)) throw new Error('a POST carried no Idempotency-Key');
	if (keys.size !== 1) throw new Error(`navigation minted ${keys.size} different keys across ${posts.length} POSTs`);
	if (bodies.size !== 1) throw new Error(`the resend changed the request body (${bodies.size} bodies)`);
});

await browser.close();

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  (${r.detail})`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
