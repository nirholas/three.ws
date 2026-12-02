// Scene Studio co-editing with two (and three) real browser contexts talking to
// the real websocket server through vite's /api proxy. Run with
//   npx playwright test --config=playwright.scene-collab.config.js
import { test, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const API_PORT = Number(process.env.COLLAB_E2E_API_PORT) || 3377;
const WEB_PORT = Number(process.env.COLLAB_E2E_WEB_PORT) || 3037;
const ORIGIN = `http://localhost:${WEB_PORT}`;

let api;
let users;

test.beforeAll(async () => {
	api = spawn('node', ['scripts/scene-collab-dev-server.mjs', '--port', String(API_PORT), '--users', '2'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
	users = await new Promise((resolve, reject) => {
		let buf = '';
		const t = setTimeout(() => reject(new Error('dev API did not start')), 150_000);
		api.on('exit', (c) => reject(new Error(`dev API exited ${c}`)));
		api.stdout.on('data', (d) => {
			buf += d;
			const line = buf.split('\n').find((l) => l.startsWith('{'));
			if (line) {
				clearTimeout(t);
				resolve(JSON.parse(line).users);
			}
		});
	});
});
test.afterAll(() => api?.kill('SIGTERM'));

async function open(browser, { cookie, url, name }) {
	const context = await browser.newContext();
	// The session cookie is Secure + __Host-, which a browser refuses to store for
	// plain http. Sending it as a header on every request (websocket upgrade
	// included) is the same credential the server reads.
	if (cookie) await context.setExtraHTTPHeaders({ cookie: `__Host-sid=${cookie}` });
	const page = await context.newPage();
	const problems = [];
	page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
	page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
	await page.goto(url);
	await page.waitForFunction(() => window.editor && document.querySelector('#sidebar'));
	await page.click('#sidebar >> text=Collab');
	return { context, page, problems, name };
}

const addBox = (page) =>
	page.evaluate(() => {
		[...document.querySelectorAll('#menubar .option')].find((o) => o.textContent.trim() === 'Box').click();
		return editor.selected.uuid;
	});
const sceneNames = (page) => page.evaluate(() => editor.scene.children.map((c) => c.name));
const names = (page, n) => expect.poll(() => sceneNames(page)).toHaveLength(n);

test('two browsers co-edit one scene', async ({ browser }) => {
	const a = await open(browser, { cookie: users[0].cookie, url: '/scene', name: 'owner' });
	await expect(a.page.locator('.tws-co-panel')).toContainText('Start co-editing');
	await a.page.click('[data-start]');
	await expect(a.page.locator('.tws-co-panel [data-status]').first()).toHaveText('Live', { timeout: 20_000 });
	const roomUrl = new URL(a.page.url());
	const room = roomUrl.searchParams.get('room');
	expect(room).toBeTruthy();

	// An editor invite link, minted through the real UI button.
	const copyLink = async (role) => {
		const before = await a.page.inputValue('[data-linkbox]');
		await a.page.click(`[data-link="${role}"]`);
		await expect.poll(() => a.page.inputValue('[data-linkbox]')).not.toBe(before);
		return a.page.inputValue('[data-linkbox]');
	};
	const editorLink = await copyLink('editor');
	const viewerLink = await copyLink('viewer');
	expect(editorLink).toContain(`room=${room}`);

	const idA = await addBox(a.page);
	await names(a.page, 1);

	const b = await open(browser, { url: editorLink.replace(ORIGIN, ''), name: 'guest' });
	await expect(b.page.locator('.tws-co-panel [data-status]').first()).toHaveText('Live', { timeout: 20_000 });
	await names(b.page, 1);
	await expect(b.page.locator('.tws-co-panel [data-people] li')).toHaveCount(2);

	// Convergence under 200 ms, both directions.
	for (const [from, to] of [[b, a], [a, b]]) {
		await to.page.evaluate(() => {
			window.__seen = null;
			editor.signals.objectChanged.add((o) => o.position.x === 4.25 && (window.__seen ??= Date.now()));
		});
		const t0 = await from.page.evaluate(() => {
			const o = editor.scene.children[0];
			o.position.x = 4.25;
			editor.signals.objectChanged.dispatch(o);
			return Date.now();
		});
		await to.page.waitForFunction(() => window.__seen, null, { timeout: 5000 });
		const dt = (await to.page.evaluate(() => window.__seen)) - t0;
		console.log(`converged ${from.name} -> ${to.name} in ${dt} ms`);
		expect(dt).toBeLessThan(200);
		await from.page.evaluate(() => {
			const o = editor.scene.children[0];
			o.position.x = 0;
			editor.signals.objectChanged.dispatch(o);
		});
	}

	// Presence: B sees A's selection outline and name.
	await a.page.evaluate((uuid) => editor.select(null) || editor.selectByUuid(uuid), idA);
	await b.page.waitForTimeout(1500);
	console.log('DBG', JSON.stringify(b.problems), JSON.stringify(await b.page.evaluate(() => ({ st: [...editor.collab.provider.awareness.getStates().entries()], h: editor.sceneHelpers.children.map((c) => c.type), objs: editor.scene.children.map((c) => c.uuid) }))), idA);
	await expect.poll(() => b.page.evaluate(() => editor.sceneHelpers.children.filter((h) => h.userData.twsPresence).length)).toBe(1);

	// Per-user undo: B adds a box, A adds a box, A undoes: only A's box goes.
	await b.page.evaluate(() => {
		[...document.querySelectorAll('#menubar .option')].find((o) => o.textContent.trim() === 'Sphere')?.click();
	});
	await names(a.page, 2);
	await a.page.evaluate(() => {
		[...document.querySelectorAll('#menubar .option')].find((o) => o.textContent.trim() === 'Box').click();
	});
	await names(a.page, 3);
	await names(b.page, 3);
	await a.page.evaluate(() => editor.undo());
	await names(a.page, 2);
	await names(b.page, 2);
	expect(await sceneNames(a.page)).toEqual(await sceneNames(b.page));
	expect(await sceneNames(b.page)).toContain('Sphere');
	await b.page.evaluate(() => editor.undo());
	await names(a.page, 1);
	await names(b.page, 1);

	// Offline edits merge on reconnect.
	await a.page.evaluate(() => editor.collab.provider.disconnect());
	await b.page.evaluate(() => editor.collab.provider.disconnect());
	await expect(a.page.locator('[data-status]').first()).toContainText('Offline');
	await a.page.evaluate(() => {
		[...document.querySelectorAll('#menubar .option')].find((o) => o.textContent.trim() === 'Box').click();
	});
	await b.page.evaluate(() => {
		[...document.querySelectorAll('#menubar .option')].find((o) => o.textContent.trim() === 'Sphere').click();
	});
	await a.page.evaluate(() => editor.collab.provider.connect());
	await b.page.evaluate(() => editor.collab.provider.connect());
	await names(a.page, 3);
	await names(b.page, 3);
	expect((await sceneNames(a.page)).sort()).toEqual((await sceneNames(b.page)).sort());

	// Pinned comment: A pins on the mesh at the viewport centre, B sees the pin.
	await a.page.click('.tws-co-panel [data-place]');
	const box = await a.page.locator('#viewport').boundingBox();
	await a.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	await a.page.fill('#tws-co-new', 'Make this one bigger @Editor');
	await a.page.click('text=Pin comment');
	await expect(b.page.locator('.tws-co-pin')).toHaveCount(1);
	await expect(b.page.locator('[data-threads]')).toContainText('Make this one bigger');

	// A viewer can watch but never write, even by sending document updates.
	const v = await open(browser, { url: viewerLink.replace(ORIGIN, '') });
	await expect(v.page.locator('.tws-co-panel [data-status]').first()).toHaveText('Live, view only', { timeout: 20_000 });
	await names(v.page, 3);
	await v.page.evaluate(() => editor.collab.doc.getMap('objects').set('forged', new (editor.collab.doc.getMap('objects').constructor)()));
	await v.page.waitForTimeout(800);
	expect(await a.page.evaluate(() => editor.collab.doc.getMap('objects').has('forged'))).toBe(false);

	// Revoking the links keeps new joiners out.
	await a.page.click('[data-revoke]');
	const late = await open(browser, { url: editorLink.replace(ORIGIN, '') });
	await expect(late.page.locator('.tws-co-panel')).toContainText('does not exist, or its invite link was revoked');

	for (const c of [a, b, v, late]) {
		expect(c.problems.filter((p) => !/favicon|ERR_|Failed to load resource/.test(p))).toEqual([]);
	}
});
