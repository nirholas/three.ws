// Drives /floor-plan-to-3d in a real browser: loads the sample plan, checks the
// trace, renames a room, draws a wall, places a door, undoes, walks through the
// 3D model, downloads the GLB and tries to save while signed out. Usage:
//   node scripts/floorplan-browser-proof.mjs [--base=http://localhost:3131] [--out=<dir>] [--width=1440]
// Run Vite with DEV_API_PROXY pointing at a local `node server/index.mjs`; the
// default dev proxy answers /api from production, which may predate the page.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const opt = (name, fallback) => (process.argv.find((a) => a.startsWith(`--${name}=`)) || `--${name}=${fallback}`).slice(name.length + 3);
const base = opt('base', 'http://localhost:3131');
const out = opt('out', '.');
const width = Number(opt('width', '1440'));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({ viewport: { width, height: 1000 }, acceptDownloads: true });
// Other agents' saves would full-reload the page over the HMR socket mid-run.
await ctx.routeWebSocket(/\/(\?token=[^/]*)?$/, () => {});
const page = await ctx.newPage();
const problems = [];
// Ignored: the browser's own line for a handled non-2xx (the 503 when no vision lane is
// configured, the 401 for a signed-out save) and SwiftShader's performance notes.
const expected = [/Failed to load resource: the server responded with a status of (401|503)/, /GL Driver Message \(OpenGL, Performance/];
page.on('console', (m) => {
	if (!['error', 'warning'].includes(m.type())) return;
	if (expected.some((re) => re.test(m.text()))) return;
	problems.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
const api = [];
page.on('response', (r) => {
	if (r.url().includes('/api/floorplan')) api.push(`${r.request().method()} ${new URL(r.url()).search} -> ${r.status()}`);
});

const results = [];
const check = (name, ok, detail = '') => {
	results.push({ name, ok: !!ok, detail });
	console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};

// A cold Vite dev server transforms the whole module graph on first load.
await page.goto(`${base}/floor-plan-to-3d`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
await page.waitForSelector('#fp-empty:not([hidden])', { timeout: 120_000 });
check('empty state shows', true);
await page.screenshot({ path: join(out, 'fp-1-empty.png') });

await page.click('#fp-sample');
await page.waitForSelector('#fp-side:not([hidden])', { timeout: 180_000 });
const steps = await page.$$eval('#fp-steps li', (lis) => lis.map((li) => `${li.dataset.step}=${li.dataset.state || ''} ${li.querySelector('small')?.textContent || ''}`));
console.log('steps:', steps.join(' | '));
const stats = await page.textContent('#fp-stats');
const roomCount = await page.$$eval('#fp-rooms li', (l) => l.length);
check('sample traced into rooms', roomCount >= 4, `${roomCount} rooms; ${stats.replace(/\s+/g, ' ')}`);
const names = await page.$$eval('#fp-rooms li input', (ins) => ins.map((i) => i.value || `(${i.placeholder})`));
console.log('rooms:', names.join(', '));
await page.waitForTimeout(800);
await page.screenshot({ path: join(out, 'fp-2-traced.png') });

// Rename the first room from the list.
const first = page.locator('#fp-rooms li input').first();
await first.fill('Proof room');
await first.press('Enter');
const renamed = await page.$$eval('#fp-rooms li input', (ins) => ins.some((i) => i.value === 'Proof room'));
check('rename a room from the list', renamed);

// Draw a free wall with the Wall tool in empty canvas space, then undo it.
const box = await page.locator('#fp-plan').boundingBox();
const wallsBefore = await page.evaluate(() => document.querySelector('#fp-stats').textContent);
await page.keyboard.press('w');
await page.mouse.click(box.x + 20, box.y + box.height - 20);
await page.mouse.click(box.x + 120, box.y + box.height - 20);
await page.keyboard.press('Escape');
const undoEnabled = await page.$eval('#fp-undo', (b) => !b.disabled);
check('wall tool adds a wall (undo enabled)', undoEnabled);
await page.keyboard.press('Control+z');
await page.keyboard.press('v');

// Place a door on a wall: click near the middle of the plan's top edge region via the ghost.
await page.keyboard.press('d');
const doorsBefore = Number((await page.textContent('#fp-stats')).match(/(\d+)\s*doors?/)[1]);
let placed = false;
for (const fy of [0.2, 0.3, 0.5, 0.7]) {
	for (const fx of [0.3, 0.5, 0.7]) {
		await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
		const now = Number((await page.textContent('#fp-stats')).match(/(\d+)\s*doors?/)[1]);
		if (now > doorsBefore) {
			placed = true;
			break;
		}
	}
	if (placed) break;
}
check('door tool places a door on a wall', placed);
await page.keyboard.press('v');

// Cutaway and wall height.
await page.click('#fp-cutaway');
await page.waitForTimeout(400);
await page.screenshot({ path: join(out, 'fp-3-cutaway.png') });
check('cutaway toggles', (await page.getAttribute('#fp-cutaway', 'aria-pressed')) === 'true');
await page.click('#fp-cutaway');

// Walk through: pointer lock is refused headless, so the walk falls back to drag-to-look.
await page.click('#fp-walk');
await page.waitForTimeout(300);
check('walk mode starts', (await page.textContent('#fp-walk')).includes('Stop'));
const canvas3d = page.locator('#fp-3d canvas');
await canvas3d.focus();
await page.keyboard.down('KeyW');
await page.waitForTimeout(900);
await page.keyboard.up('KeyW');
await page.screenshot({ path: join(out, 'fp-4-walk.png') });
await page.keyboard.press('Escape');
check('walk mode stops on Esc', (await page.textContent('#fp-walk')).includes('Walk'));

// GLB download.
const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), page.click('#fp-glb')]);
const glbPath = join(out, await download.suggestedFilename());
await download.saveAs(glbPath);
const { statSync, readFileSync } = await import('node:fs');
const magic = readFileSync(glbPath).subarray(0, 4).toString('latin1');
check('GLB downloads', magic === 'glTF', `${download.suggestedFilename()} ${statSync(glbPath).size} bytes`);

// Save while signed out: a sign-in prompt, not a crash.
await page.click('#fp-save');
await page.waitForFunction(() => /sign in/i.test(document.querySelector('#fp-status')?.textContent || ''), null, { timeout: 30_000 }).catch(() => {});
const status = await page.textContent('#fp-status');
check('save while signed out asks to sign in', /sign in/i.test(status), status.trim());
await page.screenshot({ path: join(out, 'fp-5-final.png'), fullPage: true });

console.log('api:', api.join(' | '));
console.log('problems:', problems.length ? `\n  ${problems.join('\n  ')}` : 'none');
await browser.close();
const failed = results.filter((r) => !r.ok).length + (problems.length ? 1 : 0);
process.exit(failed ? 1 : 0);
