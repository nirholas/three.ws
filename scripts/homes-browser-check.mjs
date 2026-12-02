// Drives the real /homes/:plan page in headless Chromium: loads it, switches
// options, walks inside, and reports console errors, frame rate and option
// switch time. Usage: node scripts/homes-browser-check.mjs [baseUrl] [--phone]
import { chromium } from 'playwright';

const base = process.argv.find((a) => a.startsWith('http')) || 'http://127.0.0.1:3000';
const phone = process.argv.includes('--phone');
const slug = process.env.HOME_SLUG || 'two-bed-apartment';
const shots = process.env.SHOTS_DIR;

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true } : { viewport: { width: Number(process.env.VW) || 1440, height: Number(process.env.VH) || 900 } });
const page = await ctx.newPage();
const problems = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('requestfailed', (r) => problems.push(`requestfailed: ${r.url()}`));

const t0 = Date.now();
// A dev server restarts whenever an api/ file changes under it; keep dialling until it is back.
for (let attempt = 0; ; attempt++) {
	try {
		await page.goto(`${base}/homes/${slug}`, { waitUntil: 'domcontentloaded', timeout: 240000 });
		break;
	} catch (err) {
		if (attempt >= 20 || !/ERR_CONNECTION_REFUSED/.test(String(err))) throw err;
		await new Promise((r) => setTimeout(r, 3000));
	}
}
await page.waitForSelector('#hm-loading.is-done', { timeout: 120000 }).catch(async (err) => {
	console.log('load stalled; problems so far:', problems);
	console.log('status text:', await page.evaluate(() => document.getElementById('hm-loading')?.innerText));
	if (shots) await page.screenshot({ path: `${shots}/stalled.png` });
	throw err;
});
console.log('loaded in ms', Date.now() - t0);
const snap = async (name) => shots && (await page.screenshot({ path: `${shots}/${name}.png`, timeout: 180000 }));
await snap('1-exterior');

// The dev server may full-reload the page when another editor saves a source file. The selection lives in ?c=, so wait for the rebuilt home and retry.
const ready = () => page.waitForSelector('#hm-loading.is-done', { timeout: 120000 });
const click = async (selector, opts = {}) => {
	for (let attempt = 0; ; attempt++) {
		try {
			await ready();
			return await page.click(selector, { timeout: 30000, ...opts });
		} catch (err) {
			if (attempt >= 2) throw err;
		}
	}
};

const total = () => page.textContent('#hm-total');
console.log('total at start', await total());

const switchMs = async (option) => {
	// Handler time is the page's own work (rules, rebuild, price); the frame wait adds software-GL render time.
	const t = Date.now();
	const handler = await page.evaluate((o) => {
		const t0 = performance.now();
		document.querySelector(`[data-option="${o}"]`).click();
		return performance.now() - t0;
	}, option);
	await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
	return `${Math.round(handler)} handler, ${Date.now() - t} with two frames`;
};
console.log('switch floor-walnut ms', await switchMs('floor-walnut'), 'total', await total());
console.log('switch ceil-9ft ms', await switchMs('ceil-9ft'), 'total', await total());
console.log('switch elev-craftsman ms', await switchMs('elev-craftsman'), 'total', await total());
await snap('2-craftsman');
let notes = '';
for (let attempt = 0; attempt < 3 && !notes.trim(); attempt++) {
	await click('[data-option="ceil-10ft"]', { force: true });
	notes = await page.textContent('#hm-notes', { timeout: 30000 }).catch(() => '');
}
console.log('notes after blocked pick:', notes.trim());
await click('[data-mode="dollhouse"]');
await page.waitForTimeout(600);
await snap('3-dollhouse');
await click('[data-mode="walk"]');
await page.waitForTimeout(600);
await snap('4-walk');
for (let i = 0; i < 20; i++) {
	await page.evaluate(() => document.querySelector('[data-move="f"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
	await page.waitForTimeout(100);
}
await page.evaluate(() => document.querySelector('[data-move="f"]').dispatchEvent(new PointerEvent('pointerup', { bubbles: true })));
await snap('5-walk-after');

const fps = await page.evaluate(() => new Promise((resolve) => {
	let n = 0;
	const start = performance.now();
	const loop = () => { n++; if (performance.now() - start < 2000) requestAnimationFrame(loop); else resolve(n / 2); };
	requestAnimationFrame(loop);
}));
console.log('rAF rate (swiftshader, software GL) fps', fps);
console.log('overflow-x', await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
console.log('console problems:', problems.length ? problems : 'none');
await browser.close();
