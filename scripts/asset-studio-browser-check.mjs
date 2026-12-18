#!/usr/bin/env node
// Drives /asset-studio in headless Chromium against a running dev server and
// fails on any console error. It walks every workspace: grows plants and
// previews an impostor, cuts a photo leaf (with --leaf), builds and places a
// building, makes and exports a PBR material, paints and erases plants,
// sculpts, undoes, switches seasons, renders and downloads a sprite sheet,
// downloads the engine kit, and checks a reload restores the world.
//
//   npm run dev   (in another terminal)
//   node scripts/asset-studio-browser-check.mjs [--base http://localhost:3000] [--out dir] [--leaf photo.jpg]

import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 ? args[i + 1] : fallback;
};
const BASE = opt('base', 'http://localhost:3000');
const OUT = resolve(opt('out', 'asset-studio-check'));
const LEAF = opt('leaf', null);
mkdirSync(OUT, { recursive: true });

const problems = [];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1360, height: 820 }, acceptDownloads: true });
// Software GL (no GPU on CI boxes) draws slowly; give every wait room.
page.setDefaultTimeout(180_000);
page.on('console', (msg) => {
	if (msg.type() === 'error' || (msg.type() === 'warning' && /asset-studio|THREE/i.test(msg.text()))) {
		problems.push(`${msg.type()}: ${msg.text()}`);
		console.log(`    console ${msg.type()}: ${msg.text().slice(0, 300)}`);
	}
});
page.on('pageerror', (err) => {
	problems.push(`pageerror: ${err.message}`);
	console.log(`    pageerror: ${err.stack}`);
});

const step = async (name, fn) => {
	const t0 = Date.now();
	await fn();
	console.log(`ok  ${name} (${Date.now() - t0} ms)`);
};
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`), timeout: 180_000 });
const settle = (ms = 800) => page.waitForTimeout(ms);
const stats = () => page.locator('#fs-stage-stats').textContent();
const rail = (ws) => page.click(`.fs-rail-btn[data-ws="${ws}"]`);
const tab = (label) => page.click(`#fs-tabs .fs-tab:text-is("${label}")`);
const cardNamed = (name) => page.click(`#fs-left-body .fs-card[title="${name}"]`);
const statsMatch = (re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#fs-stage-stats')?.textContent || ''), re.source);
const placed = async () => Number(((await stats()).match(/([\d,]+) placed/) || [])[1]?.replace(/,/g, '') || 0);
async function download(trigger, name) {
	const [d] = await Promise.all([page.waitForEvent('download'), trigger()]);
	const path = join(OUT, name);
	await d.saveAs(path);
	return readFileSync(path);
}
const canvasBox = () => page.locator('#fs-canvas').boundingBox();

await step('boot on a clean browser', async () => {
	await page.goto(`${BASE}/asset-studio`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#fs-app[data-state="ready"]', { timeout: 300_000 });
	await page.evaluate(() => indexedDB.deleteDatabase('three-ws-foliage'));
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#fs-app[data-state="ready"]', { timeout: 300_000 });
	const reject = page.getByRole('button', { name: 'Reject' });
	if (await reject.isVisible().catch(() => false)) await reject.click();
	await statsMatch(/tris/);
	await settle(1200);
	await shot('01-plants-oak');
});

for (const name of ['Red poppy', 'Saguaro', 'Coconut palm', 'Wheat']) {
	await step(`plants: ${name}`, async () => {
		await cardNamed(name);
		await statsMatch(/built in/);
		await settle(600);
		await shot(`02-plant-${name.replace(/\W+/g, '-').toLowerCase()}`);
	});
}

await step('plants: impostor preview', async () => {
	await cardNamed('Sugar maple');
	await settle(500);
	await page.selectOption('#fs-panel select >> nth=0', 'impostor');
	await statsMatch(/Impostor/);
	await shot('03-impostor');
	await page.selectOption('#fs-panel select >> nth=0', 'lod0');
});

if (LEAF) {
	await step('plants: photo leaf onto a beech', async () => {
		await cardNamed('European beech');
		await settle(500);
		await tab('Photo leaf');
		await page.setInputFiles('#fs-ai-file', LEAF);
		await page.waitForSelector('#fs-panel .fs-preview img.fs-checker');
		await shot('04-cutout');
		await page.click('text=Use on European beech');
		await statsMatch(/built in/);
		await settle(800);
		await shot('05-photo-leaf-tree');
	});
}

await step('buildings: build, save and place in the world', async () => {
	await rail('buildings');
	await statsMatch(/Building/);
	await cardNamed('Cottage');
	await statsMatch(/Building/);
	await settle(800);
	await shot('06-building');
	await page.click('#fs-panel button:text-is("Place in World")');
	await page.waitForSelector('#fs-app[data-workspace="world"]');
	const box = await canvasBox();
	await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.55);
	await settle(1200);
	if ((await placed()) < 1) throw new Error(`the building was not placed: ${await stats()}`);
	await shot('07-building-in-world');
});

await step('materials: make cobblestone and export the PNG set', async () => {
	await rail('materials');
	await cardNamed('Cobblestone');
	await statsMatch(/Cobblestone/);
	await shot('08-material');
	await tab('Export');
	await page.selectOption('#fs-panel select', '256');
	const zip = unzipSync(new Uint8Array(await download(() => page.click('text=Download PNG set (.zip)'), 'material.zip')));
	const names = Object.keys(zip);
	if (names.filter((n) => n.endsWith('.png')).length !== 5) throw new Error(`expected 5 PNG maps, got ${names.join(', ')}`);
	console.log(`    ${names.join(', ')}`);
});

await step('world: starter plants, paint, erase, sculpt, undo', async () => {
	await rail('world');
	const started = await page
		.click('text=Start a meadow', { timeout: 5000 })
		.then(() => true)
		.catch(async () => {
			// The cottage is already in the world, so the palette shows the library instead.
			for (const add of await page.locator('#fs-left-body button:text-is("Add")').all()) await add.click();
			return false;
		});
	await settle(1500);
	if (started) {
		// The starter is a whole meadow with oak groves; check it, then undo it so the brush has room.
		const meadow = await placed();
		if (!(meadow > 1000)) throw new Error(`the starter meadow placed only ${meadow}`);
		console.log(`    starter meadow: ${meadow.toLocaleString()} placed`);
		await shot('09-world-starter');
		await page.click('#fs-undo');
		await settle(800);
	}
	const box = await canvasBox();
	const before = await placed();
	await page.keyboard.press('0');
	const cx = box.x + box.width / 2;
	const cy = box.y + box.height * 0.65;
	await page.mouse.move(cx - 160, cy);
	await page.mouse.down();
	for (let i = 0; i <= 40; i++) {
		await page.mouse.move(cx - 160 + i * 8, cy + Math.sin(i / 5) * 30);
		await page.waitForTimeout(30);
	}
	await page.mouse.up();
	await settle(1000);
	const after = await placed();
	if (!(after > before + 20)) throw new Error(`painting added too little: ${before} → ${after}`);
	await shot('09-world-painted');
	await page.keyboard.down('Shift');
	await page.mouse.move(cx, cy);
	await page.mouse.down();
	await page.mouse.move(cx + 60, cy, { steps: 15 });
	await page.mouse.up();
	await page.keyboard.up('Shift');
	await settle(600);
	await page.click('#fs-undo');
	await settle(400);
	await tab('Terrain');
	await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 0.32, box.y + box.height * 0.5, { steps: 40 });
	await page.mouse.up();
	await settle(600);
	await shot('10-sculpt');
	await tab('Paint');
});

await step('world: autumn, winter, golden hour', async () => {
	await page.selectOption('#fs-season', 'autumn');
	await settle(2000);
	await shot('11-autumn');
	await page.selectOption('#fs-season', 'winter');
	await settle(2000);
	await shot('12-winter');
	await page.selectOption('#fs-season', 'summer');
	await tab('Scene');
	await page.locator('#fs-panel input[type=range]').nth(3).fill('6');
	await settle(1200);
	await shot('13-golden-hour');
	await page.locator('#fs-panel input[type=range]').nth(3).fill('32');
});

await step('sprites: render an 8-direction sheet', async () => {
	await rail('sprites');
	await cardNamed('Cottage');
	await settle(600);
	await page.selectOption('#fs-panel select >> nth=2', '64');
	await page.click('text=Render sprite sheet');
	await page.waitForSelector('#fs-panel img.fs-sheet');
	await shot('14-sprites');
	const zip = unzipSync(new Uint8Array(await download(() => page.click('text=Download PNG + JSON (.zip)'), 'sprites.zip')));
	const json = JSON.parse(strFromU8(zip[Object.keys(zip).find((n) => n.endsWith('.json'))]));
	if (Object.keys(json.animations).length !== 8) throw new Error(`expected 8 directions, got ${Object.keys(json.animations).join(', ')}`);
});

await step('world: engine kit export', async () => {
	await rail('world');
	await tab('Export');
	const files = unzipSync(new Uint8Array(await download(() => page.click('text=Engine kit (.zip)'), 'engine-kit.zip')));
	const names = Object.keys(files);
	const manifest = JSON.parse(strFromU8(files['scatter.json']));
	if (!names.includes('terrain_heightmap.raw') || !names.includes('world.glb') || !names.some((n) => n.startsWith('plants/'))) throw new Error(`kit is missing files: ${names.join(', ')}`);
	writeFileSync(join(OUT, 'engine-kit-files.txt'), names.join('\n'));
	console.log(`    ${names.length} files, ${manifest.plants.length} assets, ${manifest.plants.reduce((s, p) => s + p.instances.length, 0)} instances`);
});

await step('reload restores the world from IndexedDB', async () => {
	await tab('Paint');
	await settle(1500);
	const before = await placed();
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#fs-app[data-state="ready"]', { timeout: 300_000 });
	await rail('world');
	await settle(2000);
	const after = await placed();
	if (before !== after) throw new Error(`world changed across reload: ${before} vs ${after}`);
	await shot('15-restored');
});

await browser.close();
if (problems.length) {
	console.error(`\n${problems.length} console problem(s):\n${problems.join('\n')}`);
	process.exit(1);
}
console.log(`\nAll steps passed. Screenshots in ${OUT}`);
