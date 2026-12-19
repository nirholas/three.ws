#!/usr/bin/env node
// Browser check for Save to account and Run by API on /forge/workflows.
//
// Drives the real page from a running Vite dev server in headless Chromium.
// The account endpoints the panel calls (/api/workflows, /api/auth/me,
// /api/csrf-token) are answered in this process by their real handlers on a
// throwaway database (scripts/lib/isolated-db.mjs), signed in through a real
// session row; every other request (the engine catalog, health) goes through
// Vite's proxy to production as usual. Nothing on three.ws is written.
//
// It walks the states: signed out, save, the Run by API panel and its copy
// buttons, unsaved changes, the saved list, ?workflow=<id>, a refused save
// (a real 409 from an account at its 200-workflow cap) and the phone layout.
// Screenshots go to --out.
//
// USAGE
//   npx vite --port 5006 --strictPort        (in another terminal)
//   node scripts/forge-workflows-account-check.mjs [--base http://localhost:5006] [--out <dir>]

import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { useIsolatedDb } from './lib/isolated-db.mjs';

const arg = (name, fallback) => {
	const i = process.argv.indexOf(name);
	return i > -1 ? process.argv[i + 1] : fallback;
};
const BASE = arg('--base', 'http://localhost:5006');
const OUT = resolve(arg('--out', join(tmpdir(), 'forge-workflows-account-check')));
mkdirSync(OUT, { recursive: true });

const { sql } = await useIsolatedDb();
const { createSession } = await import('../api/_lib/auth.js');
const workflowsHandler = (await import('../api/workflows.js')).default;
const authHandler = (await import('../api/auth/[action].js')).default;
const csrfHandler = (await import('../api/csrf-token.js')).default;
const { chromium } = await import('playwright');

const [user] = await sql`insert into users (email, display_name) values ('workflows-check@three.ws.invalid', 'Workflow check') returning id`;
const token = await createSession({ userId: user.id, userAgent: 'forge-workflows-account-check', ip: '127.0.0.1', recordActivity: false });

let signedIn = false;

/** Answer one intercepted request with a real handler, Node req/res style. */
async function serve(route, handler, query = {}) {
	const request = route.request();
	const url = new URL(request.url());
	const body = request.postDataBuffer();
	const req = Readable.from(body ? [body] : []);
	Object.assign(req, {
		method: request.method(),
		url: url.pathname + url.search,
		query: { ...Object.fromEntries(url.searchParams), ...query },
		headers: { ...(await request.allHeaders()), host: url.host, 'x-forwarded-for': '127.0.0.1' },
		socket: { remoteAddress: '127.0.0.1' },
		connection: { remoteAddress: '127.0.0.1' },
	});
	delete req.headers.cookie;
	if (signedIn) req.headers.cookie = `__Host-sid=${token}`;
	const out = await new Promise((done, fail) => {
		const headers = {};
		let text = '';
		const res = {
			statusCode: 200,
			headersSent: false,
			setHeader: (k, v) => void (headers[k.toLowerCase()] = v),
			getHeader: (k) => headers[k.toLowerCase()],
			removeHeader: (k) => void delete headers[k.toLowerCase()],
			writeHead(s, h) {
				this.statusCode = s;
				for (const [k, v] of Object.entries(h || {})) headers[k.toLowerCase()] = v;
				return this;
			},
			write: (c) => void (text += c),
			end(c) {
				if (c) text += c;
				done({ status: this.statusCode, headers, text });
			},
		};
		Promise.resolve(handler(req, res)).catch(fail);
	});
	const flat = Object.fromEntries(Object.entries(out.headers).filter(([k]) => k !== 'set-cookie').map(([k, v]) => [k, String(v)]));
	await route.fulfill({ status: out.status, headers: flat, body: out.text });
}

const results = [];
const check = (name, ok, detail = '') => {
	results.push({ name, ok: Boolean(ok), detail });
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
};

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
const page = await context.newPage();
// Generous: the check must hold on a busy machine, where a cold Vite page takes a while.
page.setDefaultNavigationTimeout(180_000);
page.setDefaultTimeout(90_000);
const consoleProblems = [];
page.on('console', (m) => {
	// A failed fetch is logged by Chrome without its URL; the response listener records those with it.
	if ((m.type() === 'error' || m.type() === 'warning') && !/^Failed to load resource/.test(m.text())) consoleProblems.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => consoleProblems.push(`pageerror: ${e.message}`));
// The site nav signs in against production through Vite's proxy, which never
// sees this local session, so its account calls answer 401 here by design.
// Failed responses therefore count only on the endpoints this page calls.
const PAGE_ENDPOINTS = /\/api\/(workflows|auth\/me|csrf-token|forge\b)/;
page.on('response', (r) => {
	if (r.status() >= 400 && PAGE_ENDPOINTS.test(new URL(r.url()).pathname)) consoleProblems.push(`response ${r.status()}: ${r.request().method()} ${r.url()}`);
});
await page.route('**/api/workflows**', (r) => serve(r, workflowsHandler));
await page.route('**/api/auth/me', (r) => serve(r, authHandler, { action: 'me' }));
await page.route('**/api/csrf-token', (r) => serve(r, csrfHandler));

const dialog = page.locator('dialog.fw-account');
const openPanel = async () => {
	await page.getByRole('button', { name: /Save to account/ }).first().click();
	await dialog.waitFor({ state: 'visible' });
};
const go = async (url) => {
	await page.goto(url, { waitUntil: 'load' });
	await page.locator('#fw-app[data-state="ready"]').waitFor();
	await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
};
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) });

// 1. Signed out: the panel offers sign in, and says the graph stays here.
await go(`${BASE}/forge/workflows?template=text-rig-export`);
await openPanel();
const signInHref = await dialog.getByRole('link', { name: 'Sign in' }).getAttribute('href');
check('signed out: Sign in link returns to the page', signInHref === '/login?next=%2Fforge%2Fworkflows', signInHref);
check('signed out: sign-up link present', await dialog.getByRole('link', { name: 'Create a free account' }).isVisible());
await shot('1-signed-out');
await page.keyboard.press('Escape');
check('Esc closes the panel', !(await dialog.isVisible()));

// 2. Signed in: save, then the Run by API panel for the saved id.
signedIn = true;
await page.reload({ waitUntil: 'load' });
await page.locator('#fw-app[data-state="ready"]').waitFor();
await openPanel();
await dialog.getByRole('button', { name: 'Save to account' }).click();
await dialog.locator('.fw-account-id code').waitFor();
const id = (await dialog.locator('.fw-account-id code').textContent()).trim();
const [row] = await sql`select id, name, owner_id, visibility, jsonb_array_length(graph->'nodes') as nodes from forge_workflows where id = ${id}`;
check('save: the row is on the account', row && row.owner_id === user.id && row.visibility === 'private', JSON.stringify(row));
const curl = await dialog.locator('.fw-code-body').first().textContent();
check('run by API: curl posts to this id', curl.includes(`/api/workflows/${id}/run`) && curl.includes('Bearer $THREE_WS_API_KEY'), curl.split('\n')[0]);
check('run by API: curl carries the prompt input', /"inputs":\{"[^"]+":\{"text":/.test(curl));
const mcp = await dialog.locator('.fw-code-body').nth(2).textContent();
check('run from MCP: run_workflow call with the id', JSON.parse(mcp).arguments.workflow_id === id);
await shot('2-saved-run-by-api');

// Copy buttons: real clipboard, keyboard focus ring, hover.
const copyId = dialog.locator('.fw-account-id .fw-copy');
await copyId.click();
check('copy: workflow id lands on the clipboard', (await page.evaluate(() => navigator.clipboard.readText())) === id);
await dialog.locator('.fw-code .fw-copy').first().click();
check('copy: curl lands on the clipboard', (await page.evaluate(() => navigator.clipboard.readText())) === curl);
await dialog.locator('.fw-code .fw-copy').first().focus();
await page.keyboard.press('Shift+Tab');
await page.keyboard.press('Tab');
const ring = await dialog.locator('.fw-code .fw-copy').first().evaluate((el) => getComputedStyle(el).outlineStyle + ' ' + getComputedStyle(el).outlineWidth);
check('copy: keyboard focus shows a ring', ring.startsWith('solid'), ring);
const before = await dialog.locator('.fw-code .fw-copy').nth(1).evaluate((el) => getComputedStyle(el).backgroundColor);
await dialog.locator('.fw-code .fw-copy').nth(1).hover();
let after = before;
for (let i = 0; i < 20 && after === before; i++) {
	await page.waitForTimeout(100);
	after = await dialog.locator('.fw-code .fw-copy').nth(1).evaluate((el) => getComputedStyle(el).backgroundColor);
}
check('copy: hover changes the button', before !== after, `${before} -> ${after}`);
await shot('3-copy-focus-hover');
check('saved list shows it as on the canvas', (await dialog.locator('.fw-saved-item.is-current .fw-saved-name').textContent()) === row.name);
await page.keyboard.press('Escape');

// 3. An edit makes it dirty; Save changes updates the same row.
await page.locator('.fw-node').first().click();
const nameField = page.locator('.fw-inspector input, .fw-inspector textarea').first();
await nameField.fill('a carved wooden owl');
await page.waitForTimeout(300);
check('toolbar marks unsaved changes', await page.locator('.fw-btn.is-linked.is-dirty').isVisible());
await openPanel();
check('panel warns runs use the saved version', await dialog.locator('.fw-account-warn').isVisible());
await dialog.getByRole('button', { name: 'Save changes' }).click();
await dialog.getByRole('button', { name: 'Saved' }).waitFor();
const [{ count }] = await sql`select count(*)::int as count from forge_workflows where owner_id = ${user.id}`;
const [updated] = await sql`select graph from forge_workflows where id = ${id}`;
check('save changes: same row, new graph', count === 1 && JSON.stringify(updated.graph).includes('a carved wooden owl'), `rows ${count}`);
await page.keyboard.press('Escape');

// 4. ?workflow=<id> opens the saved one, linked.
await go(`${BASE}/forge/workflows?template=image-preview`);
await go(`${BASE}/forge/workflows?workflow=${id}`);
await page.locator('.fw-btn.is-linked').waitFor();
check('?workflow=<id> opens the saved workflow linked', !(await page.locator('.fw-btn.is-dirty').count()));

// 5. A refused save: an account at its cap gets a real 409 and a designed error.
await go(`${BASE}/forge/workflows?template=batch-save`);
await sql`insert into forge_workflows (owner_id, name, graph) select ${user.id}, 'Filler ' || g, '{"kind":"three.ws/forge-workflow","version":1,"name":"f","nodes":[],"edges":[]}'::jsonb from generate_series(1, 199) g`;
await openPanel();
await dialog.getByRole('button', { name: 'Save to account' }).click();
await dialog.locator('.fw-account-error').first().waitFor();
const errText = await dialog.locator('.fw-account-error').first().textContent();
check('refused save: says the account is full and what to do', /Your account is full/.test(errText) && /Delete one below/.test(errText), errText);
check('refused save: offers Try again', await dialog.locator('.fw-account-error').getByRole('button', { name: 'Try again' }).isVisible());
await shot('4-save-refused');
await sql`delete from forge_workflows where owner_id = ${user.id} and name like 'Filler %'`;
await dialog.locator('.fw-account-error').getByRole('button', { name: 'Try again' }).click();
await dialog.locator('.fw-account-id code').waitFor();
check('try again after freeing room saves it', (await sql`select count(*)::int as c from forge_workflows where owner_id = ${user.id}`)[0].c === 2);

// 6. Delete from the list asks once more, then removes the row.
const other = dialog.locator('.fw-saved-item:not(.is-current)').first();
await other.getByRole('button', { name: /^Delete / }).click();
// The confirm step keeps keyboard focus on the same button, so Enter confirms.
await other.getByRole('button', { name: /^Confirm delete/ }).waitFor();
check('delete: focus stays on the button as it turns into Confirm', /^Confirm delete/.test(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') || '')));
await page.keyboard.press('Enter');
let gone = false;
for (let i = 0; i < 40 && !gone; i++) {
	gone = (await sql`select count(*)::int as c from forge_workflows where id = ${id}`)[0].c === 0;
	if (!gone) await page.waitForTimeout(250);
}
check('delete removes the row', gone);
await page.waitForTimeout(300);
check('delete takes it off the list', (await dialog.locator('.fw-saved-item').count()) === 1);

// 7. Phone layout.
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(300);
await shot('5-phone');
const box = await dialog.boundingBox();
check('phone: the panel fits the screen', box && box.width <= 390, JSON.stringify(box));

// Allowed: analytics, the software GL driver's notes, and the one 409 step 5
// provokes on purpose (Chrome logs every 4xx a page fetches).
const mine = consoleProblems.filter((m) => !/posthog|GL Driver Message/i.test(m) && !/^response 409: POST .*\/api\/workflows$/.test(m));
check('no console errors or warnings from the page', mine.length === 0, mine.slice(0, 5).join(' | '));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${OUT}`);
process.exit(failed.length ? 1 : 0);
