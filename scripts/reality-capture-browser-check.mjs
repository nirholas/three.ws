// Drives /reality-capture in a real browser: sample scan streams, display modes,
// section box, measure, scan to plan, IFC write and web-ifc round trip, GLB export,
// and a frame-rate benchmark on a large public COPC file. Usage:
//   node scripts/reality-capture-browser-check.mjs [--base=http://localhost:3187] [--out=<dir>] [--big=<copc url>] [--no-big]
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const opt = (name, fallback) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${fallback}`).slice(name.length + 3);
const base = opt('base', 'http://localhost:3187');
const out = resolve(opt('out', '.'));
const big = opt('big', 'https://s3.amazonaws.com/hobu-lidar/sofi.copc.laz');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
await ctx.routeWebSocket(/\/(\?token=[^/]*)?$/, () => {});
const page = await ctx.newPage();
const problems = [];
const expected = [/GL Driver Message/, /GPU stall due to ReadPixels/, /Automatic fallback to software WebGL/];
page.on('console', (m) => {
	if (!['error', 'warning'].includes(m.type())) return;
	if (expected.some((re) => re.test(m.text()))) return;
	problems.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const net = [];
page.on('response', (r) => net.push(`${r.status()} ${r.url().slice(0, 110)}`));

let failed = 0;
const check = (name, ok, detail = '') => {
	if (!ok) failed++;
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};

await page.goto(`${base}/reality-capture`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#rc-empty:not([hidden])');
await page.waitForSelector('.rc-sample', { timeout: 60000 });
check('empty state lists the sample scans', (await page.$$('.rc-sample')).length >= 4);
await page.screenshot({ path: join(out, 'rc-1-empty.png') });

// Error state: a URL that is not a point cloud.
await page.fill('#rc-url', 'https://example.com/not-a-scan.copc.laz');
await page.click('#rc-url-form button[type=submit]');
await page.waitForSelector('#rc-error:not([hidden])', { timeout: 30000 });
check('bad URL shows an actionable error', (await page.textContent('#rc-error-text')).length > 20, (await page.textContent('#rc-error-text')).slice(0, 120));
await page.screenshot({ path: join(out, 'rc-2-error.png') });
await page.click('#rc-error-back');
await page.waitForSelector('#rc-empty:not([hidden])');

// Sample room.
await page.click('.rc-sample:has-text("Bedroom")');
await page.waitForSelector('#rc-hud:not([hidden])', { timeout: 60000 });
await page.waitForFunction(() => window.__rcViewer?.drawnPoints > 1000, null, { timeout: 30000 });
const pts = await page.evaluate(() => window.__rcViewer.info.pointCount);
check('sample room streams in', pts > 10000, `${pts} points`);
for (const mode of ['intensity', 'classification', 'elevation', 'rgb']) {
	await page.click(`[data-mode=${mode}]`);
	await page.waitForTimeout(150);
}
check('colour modes switch', (await page.getAttribute('[data-mode=rgb]', 'aria-pressed')) === 'true');
await page.click('#rc-edl');
await page.click('#rc-edl');

// Section box.
await page.check('#rc-box');
const sliders = await page.$$('#rc-box-sliders input[type=range]');
check('section box has six sliders', sliders.length === 6);
await sliders[1].evaluate((e) => {
	e.value = String((Number(e.min) + Number(e.max)) / 2);
	e.dispatchEvent(new Event('input', { bubbles: true }));
});
check('section box is applied', await page.evaluate(() => !!window.__rcViewer.box));
await page.uncheck('#rc-box');

// Measure: find two pickable pixels and click them.
await page.click('#rc-measure');
const hits = await page.evaluate(() => {
	const v = window.__rcViewer;
	const r = v.canvas.getBoundingClientRect();
	const found = [];
	for (let gy = 0.2; gy < 0.85 && found.length < 2; gy += 0.05)
		for (let gx = 0.2; gx < 0.85 && found.length < 2; gx += 0.05) {
			const sx = r.left + r.width * gx;
			const sy = r.top + r.height * gy;
			if (v.pick(sx - r.left, sy - r.top) && (!found.length || Math.hypot(found[0][0] - sx, found[0][1] - sy) > 120)) found.push([sx, sy]);
		}
	return found;
});
for (const [x, y] of hits) {
	await page.mouse.click(x, y);
	await page.waitForTimeout(150);
}
const segs = await page.$$eval('#rc-measures li', (l) => l.map((e) => e.textContent));
check('measure tool reports a segment', hits.length === 2 && segs.length >= 1, segs.join(' | '));
await page.screenshot({ path: join(out, 'rc-3-measure.png') });
await page.click('#rc-measure-clear');
await page.click('#rc-measure');

// Scan to plan.
await page.click('#rc-extract');
await page.waitForSelector('#rc-facts:not([hidden])', { timeout: 30000 });
const facts = await page.$$eval('#rc-facts dd', (l) => l.map((e) => e.textContent));
check('plan extracted with walls and rooms', Number(facts[3]) >= 3 && facts.length === 6, facts.join(', '));
check('walls drawn on the scan', await page.evaluate(() => !!window.__rc.walls));
await page.screenshot({ path: join(out, 'rc-4-plan.png') });

// IFC out, then back in through web-ifc, then saved again.
const [ifcDl] = await Promise.all([page.waitForEvent('download'), page.click('#rc-ifc-out')]);
const ifcPath = join(out, 'rc-generated.ifc');
await ifcDl.saveAs(ifcPath);
check('IFC downloads', statSync(ifcPath).size > 1000, `${statSync(ifcPath).size} bytes`);
await page.setInputFiles('#rc-ifc-file', ifcPath);
await page.waitForFunction(() => window.__rc.ifc, null, { timeout: 60000 });
check('IFC loads beside the scan through web-ifc', await page.evaluate(() => window.__rc.ifc.group.children.length > 0), await page.evaluate(() => `${window.__rc.ifc.group.children.length} meshes`));
await page.fill('#rc-ifc-rot', '5');
await page.screenshot({ path: join(out, 'rc-5-ifc.png') });
const [saved] = await Promise.all([page.waitForEvent('download'), page.click('#rc-ifc-save')]);
const savedPath = join(out, 'rc-resaved.ifc');
await saved.saveAs(savedPath);
check('web-ifc round trip saves an IFC', readFileSync(savedPath, 'utf8').startsWith('ISO-10303-21'), `${statSync(savedPath).size} bytes`);

// GLB with the reference layer.
const [glbDl] = await Promise.all([page.waitForEvent('download'), page.click('#rc-glb')]);
const glbPath = join(out, 'rc-twin.glb');
await glbDl.saveAs(glbPath);
const glb = readFileSync(glbPath);
check('GLB downloads with a reference layer', glb.subarray(0, 4).toString() === 'glTF' && glb.length > 20000, `${glb.length} bytes`);
check('OpenUSD export is available once a plan exists', !(await page.$eval('#rc-usd', (b) => b.disabled)));

await page.focus('#rc-fit');
check('controls take keyboard focus', await page.evaluate(() => document.activeElement?.id === 'rc-fit'));

// Large public COPC: stream and benchmark.
if (!process.argv.includes('--no-big')) {
	await page.click('#rc-another');
	await page.fill('#rc-url', big);
	await page.click('#rc-url-form button[type=submit]');
	await page.waitForFunction(() => window.__rcViewer?.info?.pointCount > 5e7, null, { timeout: 120000 });
	await page.waitForFunction(() => window.__rcViewer.drawnPoints > 200000, null, { timeout: 120000 });
	const total = await page.evaluate(() => window.__rcViewer.info.pointCount);
	check('large COPC opens', total >= 5e7, `${total} points`);
	await page.screenshot({ path: join(out, 'rc-6-large.png') });
	const bench = await page.evaluate(() => window.__rcViewer.benchmark(8));
	console.log('BENCHMARK', JSON.stringify(bench));
	const gl = await page.evaluate(() => {
		const c = document.createElement('canvas').getContext('webgl2');
		const e = c.getExtension('WEBGL_debug_renderer_info');
		return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown';
	});
	console.log('RENDERER', gl);
}

console.log(`\nconsole problems: ${problems.length}`);
for (const p of problems) console.log(`  ${p}`);
console.log(`failed checks: ${failed}`);
writeFileSync(join(out, 'rc-network.txt'), net.join('\n'));
await browser.close();
process.exit(failed || problems.length ? 1 : 0);
