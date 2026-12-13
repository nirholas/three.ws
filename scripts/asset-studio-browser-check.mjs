#!/usr/bin/env node
// Drives /foliage in headless Chromium against a running dev server and
// fails on any console error. It grows a plant, adds plants to the palette,
// paints, erases, sculpts, undoes, switches season, cuts out a photo leaf
// (when --leaf is given) and downloads the engine kit, saving screenshots.
//
//   npm run dev   (in another terminal)
//   node scripts/foliage-browser-check.mjs [--base http://localhost:3000] [--out dir] [--leaf photo.jpg]

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : fallback;
};
const BASE = opt('base', 'http://localhost:3000');
const OUT = resolve(opt('out', 'foliage-check'));
const LEAF = opt('leaf', null);
mkdirSync(OUT, { recursive: true });

const problems = [];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
// Software GL (no GPU on CI boxes) draws slowly; give screenshots time.
page.setDefaultTimeout(120_000);
page.on('console', (msg) => {
	if (msg.type() === 'error' || (msg.type() === 'warning' && /foliage|three/i.test(msg.text()))) {
		problems.push(`${msg.type()}: ${msg.text()}`);
		console.log(`    console ${msg.type()}: ${msg.text().slice(0, 300)}`);
	}
});
page.on('pageerror', (err) => {
	problems.push(`pageerror: ${err.message}`);
	console.log(`    pageerror: ${err.message}`);
});

const step = async (name, fn) => {
	const t0 = Date.now();
	await fn();
	console.log(`ok  ${name} (${Date.now() - t0} ms)`);
};
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`), timeout: 180_000 });
const settle = (ms = 600) => page.waitForTimeout(ms);
const stats = () => page.locator('#fs-stage-stats').textContent();

await step('boot', async () => {
	await page.goto(`${BASE}/foliage`, { waitUntil: 'domcontentloaded' });
	// First load compiles every module on demand in dev; allow for it.
	await page.waitForSelector('#fs-app[data-state="ready"]', { timeout: 300_000 });
	await page.evaluate(() => indexedDB.deleteDatabase('three-ws-foliage'));
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#fs-app[data-state="ready"]', { timeout: 180_000 });
	await page.waitForFunction(() => /tris/.test(document.querySelector('#fs-stage-stats')?.textContent || ''), null, { timeout: 60_000 });
	// The site-wide consent banner sits over the stage; answer it like a visitor would.
	const reject = page.getByRole('button', { name: 'Reject' });
	if (await reject.isVisible().catch(() => false)) await reject.click();
	await settle(1200);
	await shot('01-design-oak');
});

await step('catalog thumbnails render', async () => {
	await page.waitForFunction(() => document.querySelectorAll('#fs-catalog img:not(.is-loading)').length >= 6, null, { timeout: 60_000 });
});

for (const id of ['poppy', 'saguaro', 'coconut', 'fly-agaric', 'wheat', 'spruce', 'agave', 'bracken']) {
	await step(`design ${id}`, async () => {
		await page.fill('#fs-search', '');
		await page.click(`#fs-catalog [data-species="${id}"]`);
		await page.waitForFunction(() => /grown in/.test(document.querySelector('#fs-stage-stats')?.textContent || ''), null, { timeout: 20_000 });
		await settle(500);
		await shot(`02-design-${id}`);
	});
}

await step('impostor preview', async () => {
	await page.click('#fs-catalog [data-species="maple"]');
	await settle(400);
	await page.selectOption('#fs-panel-plant select >> nth=0', 'impostor');
	await page.waitForFunction(() => /Impostor/.test(document.querySelector('#fs-stage-stats')?.textContent || ''), null, { timeout: 20_000 });
	await settle(400);
	await shot('03-impostor');
	await page.selectOption('#fs-panel-plant select >> nth=0', 'lod0');
});

await step('quick start palette and paint', async () => {
	await page.click('[data-panel="paint"]');
	await page.click('text=Add grass, poppies and oaks');
	await page.waitForFunction(() => document.querySelectorAll('.fs-pal-item').length === 3, null, { timeout: 30_000 });
	const box = await page.locator('#fs-canvas').boundingBox();
	const cx = box.x + box.width / 2;
	const cy = box.y + box.height * 0.62;
	await page.mouse.move(cx - 160, cy);
	await page.mouse.down();
	for (let i = 0; i <= 40; i++) {
		await page.mouse.move(cx - 160 + i * 8, cy + Math.sin(i / 5) * 30);
		await page.waitForTimeout(30);
	}
	await page.mouse.up();
	await settle(800);
	const s = await stats();
	const painted = Number((s.match(/([\d,]+) plants/) || [])[1]?.replace(/,/g, '') || 0);
	if (!(painted > 50)) throw new Error(`expected painted plants, stats say: ${s}`);
	await shot('04-world-painted');
});

await step('paint trees with the oak only (key 3)', async () => {
	await page.keyboard.press('3');
	const box = await page.locator('#fs-canvas').boundingBox();
	await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.45);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.45, { steps: 25 });
	await page.mouse.up();
	await settle(1000);
	await shot('05-world-trees');
});

await step('erase with shift', async () => {
	const before = await stats();
	const box = await page.locator('#fs-canvas').boundingBox();
	await page.keyboard.press('0');
	await page.keyboard.down('Shift');
	await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.62);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.62, { steps: 15 });
	await page.mouse.up();
	await page.keyboard.up('Shift');
	await settle(700);
	const after = await stats();
	console.log(`    before: ${before.split('\n')[1]}  after: ${after.split('\n')[1]}`);
});

await step('undo and redo', async () => {
	await page.click('#fs-undo');
	await settle(300);
	await page.click('#fs-redo');
	await settle(300);
});

await step('sculpt terrain', async () => {
	await page.click('[data-panel="terrain"]');
	const box = await page.locator('#fs-canvas').boundingBox();
	await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 0.32, box.y + box.height * 0.5, { steps: 40 });
	await page.mouse.up();
	await settle(500);
	await shot('06-sculpt');
});

await step('autumn, then winter with snow', async () => {
	await page.selectOption('#fs-season', 'autumn');
	await settle(1500);
	await shot('07-autumn');
	await page.selectOption('#fs-season', 'winter');
	await settle(1500);
	await shot('08-winter');
	await page.selectOption('#fs-season', 'summer');
	await settle(800);
});

await step('golden hour', async () => {
	await page.click('[data-panel="scene"]');
	const slider = page.locator('#fs-panel-scene input[type=range]').nth(3);
	await slider.fill('6');
	await settle(800);
	await shot('09-golden-hour');
	await slider.fill('32');
});

if (LEAF) {
	await step('photo leaf cutout and apply', async () => {
		await page.click('[data-mode-btn="design"]');
		await page.click('#fs-catalog [data-species="beech"]');
		await settle(500);
		await page.click('[data-panel="ai"]');
		await page.setInputFiles('#fs-ai-file', LEAF);
		await page.waitForSelector('#fs-panel-ai .fs-preview img.fs-checker', { timeout: 20_000 });
		await shot('10-cutout');
		await page.click('text=Use on European beech');
		await page.waitForFunction(() => /grown in/.test(document.querySelector('#fs-stage-stats')?.textContent || ''), null, { timeout: 20_000 });
		await settle(800);
		await shot('11-photo-leaf-tree');
	});
}

await step('engine kit export', async () => {
	await page.click('[data-panel="export"]');
	const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), page.click('text=Engine kit (.zip)')]);
	const path = join(OUT, 'engine-kit.zip');
	await download.saveAs(path);
	const files = unzipSync(new Uint8Array(await (await import('node:fs/promises')).readFile(path)));
	const names = Object.keys(files);
	const manifest = JSON.parse(strFromU8(files['scatter.json']));
	if (!names.includes('terrain_heightmap.raw') || !names.includes('world.glb') || !names.some((n) => n.startsWith('plants/'))) throw new Error(`kit is missing files: ${names.join(', ')}`);
	const n = manifest.plants.reduce((s, p) => s + p.instances.length, 0);
	writeFileSync(join(OUT, 'engine-kit-files.txt'), names.join('\n'));
	console.log(`    ${names.length} files, ${manifest.plants.length} plants, ${n} instances, heightmap ${files['terrain_heightmap.raw'].length} bytes`);
});

await step('reload restores the world from IndexedDB', async () => {
	const before = (await stats()).split('\n')[1];
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#fs-app[data-state="ready"]', { timeout: 180_000 });
	await page.click('[data-mode-btn="world"]');
	await settle(1500);
	const after = (await stats()).split('\n')[1];
	if (before !== after) throw new Error(`world changed across reload: ${before} vs ${after}`);
	await shot('12-restored');
});

await browser.close();
if (problems.length) {
	console.error(`\n${problems.length} console problem(s):\n${problems.join('\n')}`);
	process.exit(1);
}
console.log(`\nAll steps passed. Screenshots in ${OUT}`);
