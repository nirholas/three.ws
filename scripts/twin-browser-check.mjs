// Drives the real /twin/:id page in headless Chromium against the real twin
// handlers, a real MQTT broker and a plant simulator (scripts/twin-dev-server.mjs):
// loads the scene, binds the tank level to the tank in the editor, watches a live
// value reach the pixel, and proposes a setpoint. Reports console problems and
// the measured publish-to-readout latency.
//   node scripts/twin-browser-check.mjs [--phone]
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const phone = process.argv.includes('--phone');
const API = 3388;
const WEB = 3038;
const api = spawn('node', ['scripts/twin-dev-server.mjs', '--port', String(API)], { stdio: ['ignore', 'pipe', 'inherit'] });
const info = await new Promise((resolve, reject) => {
	let buf = '';
	const t = setTimeout(() => reject(new Error('dev API did not start')), 150_000);
	api.on('exit', (c) => reject(new Error(`dev API exited ${c}`)));
	api.stdout.on('data', (d) => {
		buf += d;
		const line = buf.split('\n').find((l) => l.startsWith('{'));
		if (line) {
			clearTimeout(t);
			resolve(JSON.parse(line));
		}
	});
});
const web = spawn('node', ['node_modules/.bin/vite', '--port', String(WEB), '--strictPort'], { env: { ...process.env, VITE_NO_HMR: '1', DEV_API_PROXY: `http://127.0.0.1:${API}` }, stdio: 'ignore' });
const cleanup = () => {
	api.kill('SIGTERM');
	web.kill('SIGTERM');
};
process.on('exit', cleanup);
for (let i = 0; i < 120; i++) {
	if ((await fetch(`http://localhost:${WEB}/twin/${info.twinId}`).catch(() => null))?.ok) break;
	await new Promise((r) => setTimeout(r, 1000));
}

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
await ctx.setExtraHTTPHeaders({ cookie: `__Host-sid=${info.cookie}` });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !/status of 409/.test(m.text()) && problems.push(`${m.type()}: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const out = { problems };
try {
	await page.goto(`http://localhost:${WEB}/twin/${info.twinId}`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#tw-skeleton[hidden]', { state: 'attached', timeout: 120_000 });
	out.title = await page.textContent('#tw-title');
	await page.locator('.tw-consent button', { hasText: 'Reject' }).click({ timeout: 5000 }).catch(() => {});

	await page.click('#tw-edit');
	const box = await page.locator('#tw-canvas').boundingBox();
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await page.waitForFunction(() => document.getElementById('tw-picked').textContent.startsWith('Selected'));
	out.picked = await page.textContent('#tw-picked');
	await page.waitForSelector('#tw-pick button');
	out.browsed = await page.locator('#tw-pick button').allTextContents();
	await page.fill('#tw-tagq', 'level');
	await page.locator('#tw-pick button').first().click();
	out.tag = await page.inputValue('#tw-tag');
	await page.check('#fx-color');
	await page.check('#fx-alarm');
	await page.fill('#a-ha', '80');
	await page.fill('#a-hr', '92');
	await page.fill('#o-label', 'Level');
	await page.fill('#o-unit', '%');
	const t0 = Date.now();
	await page.click('#tw-save');
	await page.waitForSelector('#tw-tags button', { timeout: 30_000 });
	await page.waitForFunction(() => /^Level: \d/.test(document.querySelector('.tw-label:not([hidden])')?.textContent || ''), null, { timeout: 30_000 });
	out.saveToFirstReadoutMs = Date.now() - t0;
	out.readout = await page.textContent('.tw-label:not([hidden])');
	out.link = await page.textContent('#tw-link');

	// Values keep changing, which is the live proof.
	const a = await page.textContent('#tw-tags button span:last-child');
	await page.waitForFunction((v) => document.querySelector('#tw-tags button span:last-child')?.textContent !== v, a, { timeout: 15_000 });
	out.liveChanged = true;

	// Setpoint proposal never writes.
	await page.fill('#w-value', '1200');
	await page.fill('#w-reason', 'browser check');
	await page.selectOption('#w-tag', { index: 0 });
	await page.click('#tw-write-form button');
	await page.waitForFunction(() => /^Waiting for approval/.test(document.getElementById('tw-write-note').textContent));
	out.write = await page.textContent('#tw-write-note');

	await page.click('#tw-edit');
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await page.waitForSelector('#tw-tip:not([hidden])', { timeout: 10_000 });
	out.tip = await page.textContent('#tw-tip');
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/twin${phone ? '-phone' : ''}.png` });
} catch (err) {
	out.failure = String(err.message || err);
	if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/twin-failed.png` }).catch(() => {});
}
console.log(JSON.stringify(out, null, 2));
await browser.close();
cleanup();
process.exit(out.failure || problems.length ? 1 : 0);
