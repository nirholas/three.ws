// Team asset store in a real browser: the library page, then the Scene Studio
// Assets tab offering and applying a new version of an asset a scene uses.
//   npx playwright test --config=playwright.asset-store.config.js
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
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

async function open(browser, url) {
	const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
	await context.setExtraHTTPHeaders({ cookie: `__Host-sid=${users[0].cookie}` });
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
