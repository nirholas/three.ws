#!/usr/bin/env node
// Drives integrations/supabase/example/index.html against a running Supabase
// project that has the integration installed, and saves the listing hero image.
// Fails on any console error or failed request from the page.
//
//   node scripts/supabase-example-capture.mjs --url http://127.0.0.1:54321 --key <publishable key> \
//     [--prompt "a vintage red rotary telephone"] [--tier standard] [--out integrations/supabase/listing/hero.png]
//     [--agent-3d dist-lib]
//
// --agent-3d serves the page's viewer (three.ws/agent-3d/latest/) from a local `npm run build:lib`
// output instead of production, to capture viewer changes before they deploy.
//
// The project must allow anonymous sign-ins. Every prompt is a real generation on the
// three.ws account behind the project's THREE_WS_API_KEY.
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const { values } = parseArgs({
	options: {
		url: { type: 'string' },
		key: { type: 'string' },
		prompt: { type: 'string', multiple: true },
		out: { type: 'string', default: join(root, 'integrations/supabase/listing/hero.png') },
		tier: { type: 'string', default: 'standard' },
		timeout: { type: 'string', default: '900' },
		'agent-3d': { type: 'string' },
	},
});
if (!values.url || !values.key) {
	console.error('usage: node scripts/supabase-example-capture.mjs --url <project url> --key <publishable key> [--prompt ...] [--out file.png]');
	process.exit(1);
}
const prompts = values.prompt?.length ? values.prompt : ['a vintage red rotary telephone'];
const timeoutMs = Number(values.timeout) * 1000;

const page = readFileSync(join(root, 'integrations/supabase/example/index.html'));
const server = createServer((req, res) => {
	if (req.url === '/' || req.url?.startsWith('/?') || req.url === '/index.html') {
		res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
		res.end(page);
	} else {
		res.writeHead(404);
		res.end();
	}
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const problems = [];
try {
	const context = await browser.newContext({ viewport: { width: 1440, height: 1400 }, deviceScaleFactor: 2, colorScheme: 'light' });
	if (values['agent-3d']) {
		const lib = resolve(values['agent-3d']);
		if (!existsSync(join(lib, 'agent-3d.js'))) throw new Error(`${lib}/agent-3d.js not found; run npm run build:lib first`);
		await context.route('https://three.ws/agent-3d/latest/**', (route) => {
			const file = join(lib, new URL(route.request().url()).pathname.replace('/agent-3d/latest/', ''));
			if (!file.startsWith(lib) || !existsSync(file)) return route.fulfill({ status: 404 });
			return route.fulfill({ status: 200, body: readFileSync(file), contentType: extname(file) === '.js' ? 'text/javascript' : undefined });
		});
	}
	const tab = await context.newPage();
	tab.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
	tab.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
	tab.on('requestfailed', (r) => {
		// The Realtime socket and aborted model fetches on re-select are not failures.
		if (!/realtime\/v1\/websocket/.test(r.url()) && r.failure()?.errorText !== 'net::ERR_ABORTED') problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`);
	});

	await tab.goto(origin);
	await tab.fill('#connect-form [name=url]', values.url);
	await tab.fill('#connect-form [name=key]', values.key);
	await tab.click('#connect-form [type=submit]');
	await tab.click('#anon-signin');
	await tab.waitForSelector('#create:not([hidden])');
	console.log('signed in anonymously');

	for (const prompt of prompts) {
		await tab.fill('#create-form [name=prompt]', prompt);
		await tab.selectOption('#create-form [name=tier]', values.tier);
		await tab.click('#create-btn');
		await tab.waitForFunction((p) => document.querySelector('#models')?.textContent?.includes(p), prompt);
		console.log(`inserted: ${prompt}`);
	}

	// Wait until every model is done (or one fails), then open the newest finished one.
	await tab.waitForFunction(
		(n) => {
			const items = [...document.querySelectorAll('#models [data-status]')];
			return items.length >= n && items.every((el) => el.dataset.status === 'done' || el.dataset.status === 'failed');
		},
		prompts.length,
		{ timeout: timeoutMs, polling: 2000 },
	);
	const statuses = await tab.$$eval('#models [data-status]', (els) => els.map((el) => el.dataset.status));
	console.log(`statuses: ${statuses.join(', ')}`);
	if (statuses.includes('failed')) throw new Error('a model failed; see the list in the page');

	await tab.click('#models [data-status=done]');
	await tab.waitForSelector('#viewer-box:not([hidden])');
	// The viewer fetches the GLB from the signed Storage URL and renders it.
	await tab.waitForResponse((r) => r.url().includes('/storage/v1/object/sign/three-ws-models/') && r.ok(), { timeout: 60_000 }).catch(() => {});
	await tab.waitForTimeout(12_000);
	mkdirSync(dirname(values.out), { recursive: true });
	// Frame the prompt form, the live list and the viewer; leave the connect panel (project URL and key) out.
	const clip = await tab.evaluate(() => {
		const a = document.querySelector('#create').getBoundingClientRect();
		const b = document.querySelector('#workspace').getBoundingClientRect();
		// 8px above the prompt panel stays clear of the connect panel's border.
		const pad = 24;
		const top = 8;
		return { x: a.left - pad, y: a.top - top, width: a.width + pad * 2, height: b.bottom - a.top + top + pad };
	});
	await tab.screenshot({ path: values.out, clip });
	console.log(`saved ${values.out}`);
} finally {
	await browser.close();
	server.close();
}
if (problems.length) {
	console.error(problems.join('\n'));
	process.exit(1);
}
