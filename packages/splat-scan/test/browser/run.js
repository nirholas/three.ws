// Serves page.js with Vite and runs it in headless Chromium.
//   npx playwright-core install chromium   (once, or set CHROMIUM_PATH)
//   npm run test:browser [folder for screenshots]

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../..', import.meta.url));
const server = await createServer({ root, configFile: false, logLevel: 'error', server: { host: '127.0.0.1', port: 0 }, optimizeDeps: { exclude: ['@sparkjsdev/spark'] } });
await server.listen();
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
	const page = await browser.newPage();
	page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[browser] ${m.text()}`); });
	page.on('pageerror', (e) => console.log(`[browser] ${e.message}`));
	await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/test/browser/index.html`);
	await page.waitForFunction(() => window.result, null, { timeout: 600_000 });
	const { facts, error } = await page.evaluate(() => window.result);
	const pictures = ['thumbnail', 'playing', 'posed'];
	if (process.argv[2]) {
		mkdirSync(process.argv[2], { recursive: true });
		for (const k of pictures) if (facts[k]) writeFileSync(join(process.argv[2], `${k}.png`), Buffer.from(facts[k].split(',')[1], 'base64'));
	}
	for (const k of pictures) delete facts[k];
	console.log(facts);
	if (error) throw new Error(error);
	assert.deepEqual(facts.steps, ['read', 'decode', 'orient', 'crop', 'render', 'detect', 'triangulate', 'pose', 'skeleton', 'proxy', 'binding', 'package']);
	assert.deepEqual([facts.nobody, facts.crowd, facts.tiny, facts.noTemplate], ['not_a_person', 'multiple_people', 'too_few_splats', 'unexpected']);
	assert.deepEqual(facts.badFiles, ['unsupported_format', 'decode_failed', 'too_few_splats']);
	assert.ok(facts.quality.overall > 0.9, 'quality');
	console.log('ok: browser test passed');
} finally {
	await browser.close();
	await server.close();
}
