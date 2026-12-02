// Drives /twin/new in a real browser with the committed fixtures: PPTX plan plus
// XLSX list give a placed twin; changing one row and re-uploading moves exactly
// one machine; optimize, simulate, USD and GLB export; empty, error and focus
// states; console cleanliness. Usage:
//   node scripts/twin-new-browser-check.mjs [--base=http://localhost:3000] [--out=<dir>]
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ExcelJS from 'exceljs';
import { unzipSync, strFromU8 } from 'fflate';

const opt = (name, fallback) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${fallback}`).slice(name.length + 3);
const base = opt("base", "http://localhost:3188");
const out = resolve(opt('out', '.'));
mkdirSync(out, { recursive: true });
const fx = (f) => resolve('tests/fixtures/twin', f);

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
await ctx.routeWebSocket(/\/(\?token=[^/]*)?$/, () => {});
const page = await ctx.newPage();
// The Vite dev server does not serve api/. The discovery answer below is what api/twin-factory.js returns with no worker configured (see tests/twin-factory-api.test.js).
await page.route('**/api/twin-factory', (route) => route.request().method() === 'GET' ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ configured: false }) }) : route.continue());
const problems = [];
const expected = [/GL Driver Message \(OpenGL, Performance/];
page.on('console', (m) => {
	if (!['error', 'warning'].includes(m.type())) return;
	if (expected.some((re) => re.test(m.text()))) return;
	problems.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const api = [];
page.on('response', (r) => {
	if (/\/api\//.test(r.url())) api.push(`${r.request().method()} ${new URL(r.url()).pathname}${new URL(r.url()).search} -> ${r.status()}`);
});

let failed = 0;
const check = (name, ok, detail = '') => {
	if (!ok) failed++;
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};
const text = (sel) => page.$eval(sel, (e) => e.textContent.trim());
const positions = () => page.evaluate(() => window.__twin?.positions?.());

await page.goto(`${base}/twin/new?probe=1`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#tw-empty:not([hidden])');
check('empty state shows the drop zone and sample link', (await page.$('#tw-drop')) && (await page.$('#tw-sample')));
await page.screenshot({ path: join(out, 'tw-1-empty.png') });

// Error state: an unsupported file and a broken spreadsheet.
await page.setInputFiles('#tw-file', [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
await page.waitForFunction(() => document.querySelector('.tw-file[data-state="error"]'));
check('unsupported file gets a clear error chip', /Unsupported/.test(await page.$eval('.tw-file[data-state="error"]', (e) => e.title)));
check('drop zone stays after an error', !(await page.$eval('#tw-empty', (e) => e.hidden)));
await page.setInputFiles('#tw-file', [{ name: 'broken.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('not a workbook') }]);
await page.waitForFunction(() => document.querySelectorAll('.tw-file[data-state="error"]').length >= 2);
check('a broken workbook says how to fix it', /could not be read/.test(await text('#tw-status')));
await page.click('#tw-reset').catch(() => {});

// Placed twin from PPTX plus XLSX.
await page.reload({ waitUntil: 'domcontentloaded' });
await page.waitForSelector('#tw-empty:not([hidden])');
await page.setInputFiles('#tw-file', [fx('machine-shop-plan.pptx'), fx('machine-shop.xlsx')]);
await page.waitForSelector('#tw-grid:not([hidden])', { timeout: 120_000 });
const status = await text('#tw-status');
check('twin placed from the PPTX plan and the XLSX list', /machines placed on machine-shop-plan\.pptx/.test(status), status);
const rowsMapped = await page.$$eval('#tw-map select', (s) => s.filter((x) => x.value !== '').length);
check('mapper guessed the columns', rowsMapped >= 12, `${rowsMapped} fields mapped`);
await page.screenshot({ path: join(out, 'tw-2-placed.png') });

// Focus and hover states.
await page.focus('#tw-add');
check('buttons show a focus ring', (await page.$eval('#tw-add', (e) => getComputedStyle(e).outlineStyle)) !== 'none');
await page.hover('#tw-reset');
const hoverBg = await page.$eval('#tw-reset', (e) => getComputedStyle(e).backgroundColor);
await page.mouse.move(5, 5);
const restBg = await page.$eval('#tw-reset', (e) => getComputedStyle(e).backgroundColor);
check('buttons change on hover', hoverBg !== restBg, `${restBg} -> ${hoverBg}`);

// Select a machine by clicking its rectangle.
const before = await page.evaluate(() => window.__twin.positions());
check('machine positions exposed for the check', before && Object.keys(before).length >= 10, `${Object.keys(before || {}).length} machines`);
await page.evaluate(() => document.getElementById('tw-canvas').scrollIntoView({ block: 'center' }));
const target = await page.evaluate(() => window.__twin.screenOf('M02'));
await page.mouse.click(target.x, target.y);
check('clicking a machine selects it', /Band saw/.test(await text('#tw-pane-machine')));

// Re-import one changed row.
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(fx('machine-shop.xlsx'));
const ws = wb.getWorksheet('Machines');
ws.getRow(3).getCell(5).value = 9.5; // M02 Band saw, X (m): 8 -> 9.5
const changed = join(out, 'machine-shop-changed.xlsx');
writeFileSync(changed, Buffer.from(await wb.xlsx.writeBuffer()));
await page.setInputFiles('#tw-file', [changed]);
await page.waitForSelector('#tw-apply', { timeout: 30_000 });
const listed = await page.$$eval('#tw-pane-changes .tw-list li', (l) => l.map((x) => x.textContent.trim()));
check('re-upload lists exactly one change', listed.length === 1 && /Band saw moved/.test(listed[0]), listed.join(' | '));
await page.screenshot({ path: join(out, 'tw-3-changes.png') });
const unchanged = await page.evaluate(() => window.__twin.positions());
check('nothing moves before the change is accepted', JSON.stringify(unchanged) === JSON.stringify(before));
await page.click('#tw-apply');
await page.waitForFunction(() => /moved\./.test(document.querySelector('#tw-status').textContent));
const after = await page.evaluate(() => window.__twin.positions());
const moved = Object.keys(after).filter((k) => !before[k] || Math.abs(before[k].x - after[k].x) > 1e-3 || Math.abs(before[k].z - after[k].z) > 1e-3);
check('accepting moves exactly one machine', moved.length === 1 && moved[0] === 'M02', moved.join(','));
check('the status says one machine moved', /1 machine moved/.test(await text('#tw-status')), await text('#tw-status'));

// Reset the sheet to the original so the metrics match the recorded fixture.
await page.setInputFiles('#tw-file', [fx('machine-shop.xlsx')]);
await page.waitForSelector('#tw-apply', { timeout: 30_000 });
await page.click('#tw-apply');
await page.waitForFunction(() => /moved\./.test(document.querySelector('#tw-status').textContent));

// Optimize.
await page.click('#tw-tab-optimize');
await page.click('#tw-run-opt');
await page.waitForSelector('#tw-pane-optimize .tw-metric', { timeout: 60_000 });
const metric = await text('#tw-pane-optimize .tw-metric');
check('optimizer reports a before and after travel metric', /-\d+(\.\d+)?%/.test(metric), metric);
await page.screenshot({ path: join(out, 'tw-4-optimized.png') });

// Simulate.
await page.click('#tw-tab-simulate');
await page.click('#tw-run-sim');
await page.waitForSelector('#tw-pane-simulate .tw-bars');
check('simulation names the paint booth as the bottleneck', /Bottleneck\s*Paint/i.test(await text('#tw-pane-simulate .tw-kv')), await text('#tw-pane-simulate .tw-kv'));
await page.fill('#tw-time', '40');
await page.dispatchEvent('#tw-time', 'input');
check('timeline scrubber updates the clock', (await text('#tw-time-out')) !== '0:00', await text('#tw-time-out'));
await page.screenshot({ path: join(out, 'tw-5-simulated.png') });

// 3D and exports.
await page.click('#tw-v3d');
await page.waitForSelector('#tw-3d canvas', { timeout: 30_000 });
check('3D view renders a canvas', true);
await page.screenshot({ path: join(out, 'tw-6-3d.png') });
await page.click('#tw-tab-export');
const [usd] = await Promise.all([page.waitForEvent('download'), page.click('#tw-x-usd')]);
const usdPath = join(out, 'factory-twin-usd.zip');
await usd.saveAs(usdPath);
const files = unzipSync(new Uint8Array(readFileSync(usdPath)));
const names = Object.keys(files);
check('USD zip holds one layer per source file plus the root', names.includes('factory_twin.usda') && names.some((n) => /plan_machine_shop_plan/.test(n)) && names.some((n) => /machines_machine_shop/.test(n)), names.join(', '));
check('USD root carries the layout variant set', /variantSet "layout"/.test(strFromU8(files['factory_twin.usda'])) && /"optimized"/.test(strFromU8(files['factory_twin.usda'])));
check('export pane says the simulated shift is included', /Includes the simulated shift/.test(await text('#tw-pane-export')), await text('#tw-pane-export'));
const simLayer = files['layers/simulation_shift.usda'] ? strFromU8(files['layers/simulation_shift.usda']) : '';
check('USD zip carries the simulated shift as an animated layer', /primvars:displayColor\.timeSamples/.test(simLayer) && /def Cube "SimBuffer"/.test(simLayer) && /twin:sim:completed\.timeSamples/.test(simLayer), names.join(', '));
check('USD root sets the shift time range and sublayers the simulation', /endTimeCode = 480/.test(strFromU8(files['factory_twin.usda'])) && /simulation_shift\.usda/.test(strFromU8(files['factory_twin.usda'])));
const [glb] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.click('#tw-x-glb')]);
const glbPath = join(out, 'factory-twin.glb');
await glb.saveAs(glbPath);
check('GLB export is a binary glTF', readFileSync(glbPath).subarray(0, 4).toString() === 'glTF');

check('no console errors or warnings', problems.length === 0, problems.join(' | '));
console.log('API calls:', api.join('; ') || 'none');
await browser.close();
process.exit(failed ? 1 : 0);
