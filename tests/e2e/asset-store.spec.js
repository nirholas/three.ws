/* global editor -- Scene Studio's page global, read inside page.evaluate() */
// Team asset store in a real browser: the library page, then the Scene Studio
// Assets tab offering and applying a new version of an asset a scene uses.
//   npx playwright test --config=playwright.asset-store.config.js
import { test, expect } from '@playwright/test';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const API_PORT = Number(process.env.ASSET_E2E_API_PORT) || 3379;
const SAMPLES = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models';
const BOX = `${SAMPLES}/Box/glTF-Binary/Box.glb`;
const DUCK = `${SAMPLES}/Duck/glTF-Binary/Duck.glb`;

let server;
let users;

test.beforeAll(async () => {
	server = spawn('node', ['scripts/asset-store-dev-server.mjs', '--port', String(API_PORT), '--users', '2'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
	users = await new Promise((resolve, reject) => {
		let buf = '';
		const t = setTimeout(() => reject(new Error('dev API did not start')), 300_000);
		server.on('exit', (c) => reject(new Error(`dev API exited ${c}`)));
		server.stdout.on('data', (d) => {
			buf += d;
			const line = buf.split('\n').find((l) => l.startsWith('{'));
			if (line) {
				clearTimeout(t);
				resolve(JSON.parse(line).users);
			}
		});
	});
});
test.afterAll(() => server?.kill('SIGTERM'));

// Chrome of the host page that has no dev backend (nav, consent) and GPU-less
// software rendering both log noise that is not ours (the UIElement line is
// logged by the vendored editor on boot, with or without the Assets tab).
const NOISE = /is not an instance of UIElement|Failed to load resource|GPU stall|ReadPixels|WebGL|swiftshader|favicon/i;

async function open(browser, url, user = 0) {
	const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
	await context.setExtraHTTPHeaders({ cookie: `__Host-sid=${users[user].cookie}` });
	const page = await context.newPage();
	page.setDefaultTimeout(120_000);
	const problems = [];
	page.on('console', (m) => ['error', 'warning'].includes(m.type()) && !NOISE.test(m.text()) && problems.push(`${m.type()}: ${m.text()}`));
	page.on('pageerror', (e) => problems.push(`pageerror: ${e.stack}`));
	await page.goto(url, { waitUntil: 'domcontentloaded' });
	return { context, page, problems };
}

test('library page: create, add by link, publish a version, filter', async ({ browser }) => {
	const { page, problems } = await open(browser, '/workspace');
	const reject = page.getByRole('button', { name: /reject/i });
	if (await reject.isVisible().catch(() => false)) await reject.click();

	await expect(page.locator('#ws-new-name')).toBeVisible({ timeout: 120_000 });
	await page.fill('#ws-new-name', 'E2E Studio');
	await page.click('#ws-create button[type=submit]');
	await expect(page.locator('#ws-list')).toContainText('E2E Studio', { timeout: 120_000 });
	await expect(page.locator('#ws-grid')).toContainText(/empty|add/i, { timeout: 60_000 });

	await page.click('#ws-add-open');
	await page.fill('#ws-f-name', 'Wooden Box');
	await page.fill('#ws-f-url', BOX);
	await page.fill('#ws-f-license', 'CC0');
	await page.click('#ws-f-submit');
	await expect(page.locator('#ws-grid')).toContainText('Wooden Box', { timeout: 120_000 });

	await page.fill('#ws-q', 'zzzz-no-such-asset');
	await expect(page.locator('#ws-grid')).toContainText(/no asset|nothing|match/i, { timeout: 30_000 });
	await page.fill('#ws-q', '');
	await expect(page.locator('#ws-grid')).toContainText('Wooden Box', { timeout: 60_000 });

	// Keyboard focus is visible on the primary control.
	await page.focus('#ws-add-open');
	const outline = await page.$eval('#ws-add-open', (el) => getComputedStyle(el).outlineStyle);
	expect(outline).not.toBe('none');
	expect(problems).toEqual([]);
});

test('Scene Studio offers a new version and applies it in place, undo restores', async ({ browser }) => {
	const { page, problems, context } = await open(browser, '/workspace');
	const api = context.request;
	const base = new URL(page.url()).origin;
	const headers = { cookie: `__Host-sid=${users[0].cookie}` };
	const get = async (p) => (await (await api.get(base + p, { headers })).json()).data ?? null;

	const wsList = (await get('/api/workspaces')).workspaces;
	const ws = wsList.find((w) => w.name === 'E2E Studio') || wsList[0];
	const found = (await get(`/api/workspaces/${ws.id}/assets?q=Wooden`)).results[0];
	expect(found.latest_version).toBe(1);

	await page.goto('/scene', { waitUntil: 'domcontentloaded' });
	const reject = page.getByRole('button', { name: /reject/i });
	if (await reject.isVisible().catch(() => false)) await reject.click();
	await page.waitForFunction(() => window.editor && document.querySelector('#sidebar'));
	await page.click('#sidebar >> text=Assets');

	const card = page.locator('.tws-as-card', { hasText: 'Wooden Box' });
	await expect(card).toBeVisible({ timeout: 120_000 });
	await card.getByRole('button', { name: /add/i }).click();
	const row = page.locator('.tws-as-item', { hasText: 'Wooden Box' });
	await expect(row).toContainText('Up to date', { timeout: 120_000 });
	const before = await page.evaluate(() => {
		const o = editor.scene.children.find((c) => c.userData.asset);
		o.position.set(1, 2, 3);
		editor.signals.objectChanged.dispatch(o);
		return { uuid: o.uuid, v: o.userData.asset.applied_version, n: o.children.length };
	});
	expect(before.v).toBe(1);

	// Another member publishes version 2 (a different model, so the bytes differ).
	// Through the app's own client (session plus one-time CSRF token), as a teammate's browser would.
	const pub = await page.evaluate(async ({ id, assetId, url }) => {
		const { publishVersion } = await import('/src/workspace/client.js');
		try {
			const out = await publishVersion(id, assetId, { source: { url }, label: 'duck swap' });
			return { status: 201, version: out.version.version };
		} catch (err) {
			return { status: err.status || 0, message: String(err.message) };
		}
	}, { id: ws.id, assetId: found.id, url: DUCK });
	expect(pub.status).toBe(201);

	// The tab notices on its own (visibilitychange/poll) or on tab select.
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect(page.locator('.tws-as-banner')).toContainText('waiting', { timeout: 120_000 });
	await expect(row).toContainText('Update available');

	await row.getByRole('button', { name: /update to v2/i }).click();
	await expect(row).toContainText('Up to date', { timeout: 120_000 });
	const after = await page.evaluate(() => {
		const o = editor.scene.children.find((c) => c.userData.asset);
		return { uuid: o.uuid, v: o.userData.asset.applied_version, p: o.position.toArray(), n: o.children.length };
	});
	expect(after.uuid).toBe(before.uuid);
	expect(after.v).toBe(2);
	expect(after.p).toEqual([1, 2, 3]);

	await page.evaluate(() => editor.undo());
	await expect.poll(() => page.evaluate(() => editor.scene.children.find((c) => c.userData.asset).userData.asset.applied_version)).toBe(1);

	// The registry knows this scene uses the asset.
	const refs = (await get(`/api/workspaces/${ws.id}/assets/${found.id}/references`)).references;
	expect(refs.some((r) => r.surface === 'scene-studio')).toBe(true);

	await page.screenshot({ path: path.join(ROOT, 'node_modules/.cache/asset-store-e2e/assets-tab.png') });
	expect(problems).toEqual([]);
});

test('Assets tab error state is actionable and recovers on Try again', async ({ browser }) => {
	const { page, context } = await open(browser, '/scene');
	let fail = true;
	// Fault injection at the network layer: the library endpoint is down, then back.
	await context.route('**/api/workspaces', (route) => (fail ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'The library is temporarily unavailable.' } }) }) : route.continue()));
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForFunction(() => window.editor && document.querySelector('#sidebar'));
	await page.click('#sidebar >> text=Assets');
	const results = page.locator('.tws-as-results');
	await expect(results).toContainText('temporarily unavailable', { timeout: 120_000 });
	fail = false;
	await results.getByRole('button', { name: /try again/i }).click();
	await expect(results).toContainText(/library is empty|not in a workspace|Wooden Box/i, { timeout: 120_000 });
});

test('Assets tab skeleton, empty state, and hover, active and focus styles', async ({ browser }) => {
	// A member of no workspace: the empty state tells them what to do.
	const { page, context } = await open(browser, '/scene', 1);
	let hold;
	const gate = new Promise((r) => { hold = r; });
	await context.route('**/api/workspaces', async (route) => { await gate; await route.continue(); });
	await page.reload({ waitUntil: 'domcontentloaded' });
	await page.waitForFunction(() => window.editor && document.querySelector('#sidebar'));
	await page.click('#sidebar >> text=Assets');
	await expect(page.locator('.tws-as-results .tws-as-skel').first()).toBeVisible({ timeout: 120_000 });
	hold();
	await expect(page.locator('.tws-as-results')).toContainText(/not in a workspace yet/i, { timeout: 120_000 });
	await expect(page.locator('.tws-as-results').getByRole('link', { name: 'Create one' })).toHaveAttribute('href', '/workspace');
	await expect(page.locator('.tws-as-list')).toContainText(/nothing from the library/i);

	// Interaction states on the real controls.
	const style = (sel, props) => page.$eval(sel, (el, p) => { const c = getComputedStyle(el); return Object.fromEntries(p.map((k) => [k, c[k]])); }, props);
	const input = page.locator('.tws-as-panel input[type=search]');
	await input.focus();
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('Tab');
	expect((await style('.tws-as-panel input[type=search]', ['outlineStyle'])).outlineStyle).not.toBe('none');

	const link = page.locator('.tws-as-panel .tws-as-link').first();
	await link.focus();
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('Tab');
	expect((await link.evaluate((el) => getComputedStyle(el).outlineStyle))).not.toBe('none');
	const before = await link.evaluate((el) => getComputedStyle(el).textDecorationLine);
	await link.hover();
	expect(await link.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('underline');
	expect(before).toBe('none');
});

test('Assets tab: library button hover, active and focus, on an enabled button', async ({ browser }) => {
	const { page } = await open(browser, '/scene', 0);
	await page.waitForFunction(() => window.editor && document.querySelector('#sidebar'));
	await page.click('#sidebar >> text=Assets');
	const add = page.locator('.tws-as-card .tws-as-btn').first();
	await expect(add).toBeVisible({ timeout: 120_000 });
	const read = () => add.evaluate((el) => { const c = getComputedStyle(el); return { bg: c.backgroundColor, tf: c.transform, ol: c.outlineStyle }; });
	const rest = await read();
	await add.hover();
	await expect.poll(async () => (await read()).bg).not.toBe(rest.bg);
	await page.mouse.down();
	await expect.poll(async () => (await read()).tf).not.toBe('none');
	await page.mouse.up();
	await page.mouse.move(0, 0);
	await add.focus();
	await page.keyboard.press('Shift+Tab');
	await page.keyboard.press('Tab');
	expect((await read()).ol).not.toBe('none');
});

test('REST export zip composes in usd-core with one distinct geometry per asset', async ({ browser }) => {
	const python = process.env.USD_PYTHON || '/tmp/usdcheck-venv/bin/python';
	test.skip(!existsSync(python), 'usd-core is not installed (set USD_PYTHON to a python with pxr)');
	const { page } = await open(browser, '/scene', 0);
	await page.waitForFunction(() => window.editor && document.querySelector('#sidebar'));
	const out = await page.evaluate(async ({ duck }) => {
		const c = await import('/src/workspace/client.js');
		const ws = (await c.listWorkspaces()).find((w) => w.name === 'E2E Studio');
		const boxes = (await c.searchAssets(ws.id, { q: 'Wooden' })).results;
		const box = boxes[0];
		const d = await c.createAsset(ws.id, { name: 'Duck', class: 'prop', license: 'CC0', source: { url: duck } });
		const I = (x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
		const inst = (a, name, x) => ({ asset_id: a, name, policy: 'latest', pinned_version: null, applied_version: 1, matrix: I(x) });
		const { blob, report } = await c.exportUsd(ws.id, { title: 'proof', instances: [inst(box.id, 'Box_A', 0), inst(box.id, 'Box_B', 3), inst(d.asset.id, 'Duck_A', 6)] });
		const bytes = new Uint8Array(await blob.arrayBuffer());
		let bin = '';
		for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
		return { b64: btoa(bin), report };
	}, { duck: DUCK });
	expect(out.report.assets).toHaveLength(2);
	const dir = path.join(ROOT, 'node_modules/.cache/asset-store-e2e/export-proof');
	const files = unzipSync(Buffer.from(out.b64, 'base64'));
	for (const [name, data] of Object.entries(files)) {
		mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		writeFileSync(path.join(dir, name), data);
	}
	const result = JSON.parse(execFileSync(python, ['-I', path.join(ROOT, 'scripts/asset-usd-check.py'), path.join(dir, 'scene.usda')], { encoding: 'utf8' }));
	expect(result).toMatchObject({ errors: 0, instances: 3, with_reference: 3, with_payload: 3, distinct_geometries: 2 });
});
