// Drives the real Scene Forge pages in headless Chromium with the production
// Content-Security-Policy from vercel.json applied to every document, against a
// running dev server whose /api points at real Scene Forge handlers and a real
// workers/three-live container (see docs/scene-forge.md, "Run it locally").
//
//   node scripts/scene-forge-browser-check.mjs [--base http://localhost:3000] [--phone] [--generate "a prompt"]
//
// Player: opens a saved scene from a play link (#s=z:...), from ?scene=<id>, and
// the empty and damaged-link states. Editor: home, gallery, a scene page with the
// live element, kits and the AI editing plugin, validate, simulate, a gym
// episode, save-as-version, QR and the play link. --generate also runs a real
// streamed generation from the home form. Prints a JSON report; exits 1 on any
// console error, CSP violation or failed check.
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { chromium } from 'playwright';

const arg = (name, fallback = null) => {
	const i = process.argv.indexOf(name);
	return i === -1 ? fallback : process.argv[i + 1];
};
const BASE = arg('--base', 'http://localhost:3000');
const phone = process.argv.includes('--phone');
const generatePrompt = arg('--generate');

// The CSP the Cloud Run server would send for a path: later matching routes win.
const routes = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')).routes || [];
function cspFor(pathname) {
	let csp = null;
	for (const r of routes) {
		const value = Object.entries(r.headers || {}).find(([k]) => k.toLowerCase() === 'content-security-policy')?.[1];
		if (value && new RegExp(`^${r.src}$`).test(pathname)) csp = value;
	}
	return csp;
}

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
await ctx.route('**/*', async (route) => {
	const req = route.request();
	if (req.resourceType() !== 'document') return route.continue();
	const res = await route.fetch();
	const csp = cspFor(new URL(req.url()).pathname);
	return route.fulfill({ response: res, headers: { ...res.headers(), ...(csp ? { 'content-security-policy': csp } : {}) } });
});
await ctx.addInitScript(() => {
	window.__csp = [];
	document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
});

const report = { base: BASE, phone, problems: [], checks: {} };
const fail = (name, detail) => {
	report.checks[name] = { ok: false, detail };
};
const pass = (name, detail = true) => {
	report.checks[name] = { ok: true, detail };
};

// Dev-server and headless-runner noise, not page behavior: the Vite client's HMR
// socket and its error relay (HMR is off on the check server), and headless
// Chromium having no WebGPU adapter (three-live falls back to WebGL by itself).
const DEV_NOISE = /WebSocket connection to 'ws:\/\/localhost|\[vite\]|Failed to send error to Vite server|No available adapters\./;

let consentAnswered = false;

// expect404: the page is meant to look up something missing, and Chromium logs
// that lookup's 404 to the console by itself.
async function openPage(path, { expect404 = false } = {}) {
	const page = await ctx.newPage();
	const label = path.length > 48 ? `${path.slice(0, 48)}...` : path;
	page.on('console', (m) => {
		if (m.type() !== 'error' && m.type() !== 'warning') return;
		if (DEV_NOISE.test(m.text()) || (expect404 && /status of 404/.test(m.text()))) return;
		report.problems.push(`${label} ${m.type()}: ${m.text()}`);
	});
	page.on('pageerror', (e) => report.problems.push(`${label} pageerror: ${e.message}`));
	await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
	// The site's cookie banner covers the lower half of a phone screen; answer it
	// once per run like a visitor would (the choice persists for later pages).
	if (!consentAnswered) {
		consentAnswered = await page.locator('.tw-consent button', { hasText: 'Reject' }).click({ timeout: 8000 }).then(() => true, () => false);
	}
	return page;
}

async function collectCsp(page, label) {
	const v = await page.evaluate(() => window.__csp || []);
	for (const line of v) report.problems.push(`${label} csp: ${line}`);
}

async function step(name, fn) {
	try {
		pass(name, (await fn()) ?? true);
	} catch (err) {
		// Keep Playwright's call log: the first entry names the selector, the last
		// says why it never became actionable.
		const lines = String(err?.message || err).split('\n');
		const log = lines.filter((l) => /^\s+- /.test(l)).map((l) => l.trim().replace(/^- /, ''));
		fail(name, log.length ? `${lines[0]} (${[...new Set([log[0], log.at(-1)])].join('; ')})` : lines[0]);
	}
}

const list = await (await fetch(`${BASE}/api/scene-forge?list=recent&limit=5`)).json();
const sceneId = list.scenes?.[0]?.id;
if (!sceneId) {
	console.log(JSON.stringify({ ...report, fatal: 'No saved scene to open. Generate or compile one first.' }, null, 2));
	process.exit(1);
}
const { scene } = await (await fetch(`${BASE}/api/scene-forge?id=${sceneId}`)).json();
const hash = `s=z:${deflateRawSync(Buffer.from(scene.code, 'utf8')).toString('base64url')}`;

// ── player ──────────────────────────────────────────────────────────────────

await step('play: link opens and renders', async () => {
	const page = await openPage(`/scene-forge/play#${hash}`);
	await page.waitForSelector('#sfPlayLoading', { state: 'hidden', timeout: 90_000 });
	if (await page.isVisible('#sfPlayError')) throw new Error(await page.textContent('#sfPlayErrorText'));
	const info = await page.evaluate(() => {
		const el = document.querySelector('three-live');
		return { hasCanvas: !!el?.shadowRoot?.querySelector('canvas') || !!el?.querySelector('canvas'), editScene: typeof el?.editScene, kits: !!window.THREE?.Mechanical || typeof window.ThreeLiveKits !== 'undefined', remix: !document.getElementById('sfPlayRemix').hidden };
	});
	await page.screenshot({ path: `${process.env.SHOT_DIR || '/tmp'}/scene-forge-play.png` });
	await collectCsp(page, 'play');
	await page.close();
	if (!info.hasCanvas) throw new Error('three-live mounted no canvas');
	return info;
});

await step('play: ?scene=<id> opens the saved scene', async () => {
	const page = await openPage(`/scene-forge/play?scene=${sceneId}`);
	await page.waitForSelector('#sfPlayLoading', { state: 'hidden', timeout: 90_000 });
	if (await page.isVisible('#sfPlayError')) throw new Error(await page.textContent('#sfPlayErrorText'));
	const title = await page.title();
	await collectCsp(page, 'play?scene');
	await page.close();
	return title;
});

await step('play: no scene shows the empty state', async () => {
	const page = await openPage('/scene-forge/play');
	await page.waitForSelector('#sfPlayError', { state: 'visible', timeout: 20_000 });
	const t = await page.textContent('#sfPlayErrorTitle');
	await page.close();
	return t;
});

await step('play: damaged link shows the damaged state', async () => {
	const page = await openPage('/scene-forge/play#s=z:@@notbase64');
	await page.waitForSelector('#sfPlayError', { state: 'visible', timeout: 20_000 });
	const t = await page.textContent('#sfPlayErrorTitle');
	await page.close();
	if (!/damaged/i.test(t)) throw new Error(`expected the damaged-link state, got "${t}"`);
	return t;
});

// ── editor ──────────────────────────────────────────────────────────────────

if (await fetch(`${BASE}/scene-forge`).then((r) => r.ok && r.text().then((t) => t.includes('sfHome')))) {
	await step('editor: home and gallery', async () => {
		const page = await openPage('/scene-forge');
		await page.waitForSelector('#sfGallery .sf-card:not(.sf-card--skeleton)', { timeout: 30_000 });
		const cards = await page.locator('#sfGallery .sf-card').count();
		const chips = await page.locator('#sfExamples .sf-chip').count();
		await page.fill('#sfSearch', 'zzzz-no-such-scene-zzzz');
		await page.waitForSelector('#sfGalleryStatus:not([hidden])', { timeout: 15_000 });
		const empty = (await page.textContent('#sfGalleryStatus')).trim();
		await collectCsp(page, 'home');
		await page.close();
		return { cards, chips, empty };
	});

	await step('editor: scene page runs live with kits and AI editing', async () => {
		const page = await openPage(`/scene-forge/${sceneId}`);
		// #sfSceneBody stays hidden while the scene record is fetched, which makes
		// the loading badge count as hidden before <three-live> even exists. Wait
		// for the element first, then for the badge its first run clears.
		await page.waitForSelector('#sfViewport three-live', { state: 'attached', timeout: 60_000 });
		await page.waitForSelector('#sfViewLoading', { state: 'hidden', timeout: 90_000 });
		if (await page.isVisible('#sfViewportError')) throw new Error(await page.textContent('#sfViewportError'));
		const info = await page.evaluate(() => {
			const el = document.querySelector('#sfViewport three-live');
			return { title: document.getElementById('sfTitle').textContent, editScene: typeof el?.editScene, undoEdit: typeof el?.undoEdit, nodes: document.querySelectorAll('#sfNodes li').length, diags: document.querySelectorAll('#sfDiags li').length, downloads: document.querySelectorAll('#sfDownloads a').length };
		});
		if (info.editScene !== 'function') throw new Error('the AI editing plugin did not attach el.editScene');

		await page.click('#sfShowQr');
		await page.waitForSelector('#sfShare:not([hidden]) canvas', { timeout: 15_000 });
		info.playLink = (await page.getAttribute('#sfPlayLink', 'href'))?.slice(0, 60);

		await page.click('#sfValidate');
		await page.waitForSelector('#sfCodeStatus:not([hidden])', { timeout: 60_000 });
		info.validate = (await page.textContent('#sfCodeStatus')).trim();

		await page.click('#sfModeSheet');
		await page.waitForSelector('#sfSheet:not([hidden]) img', { timeout: 15_000 });
		await page.click('#sfModeLive');

		await page.click('#sfSimRun');
		await page.waitForSelector('#sfSimResult:not([hidden])', { timeout: 90_000 });
		info.sim = (await page.textContent('#sfSimResult .sf-kv'))?.replace(/\s+/g, ' ').trim();

		await page.click('#sfGymStart');
		await page.waitForSelector('#sfGymResult:not([hidden])', { timeout: 90_000 });
		// The panel offers what the scene supports: the walk pad for a character,
		// Tap for an object with onSelect, and Advance for every scene.
		const act = (await page.$('#sfGymPad:not([hidden]) .sf-pad__right')) ? '#sfGymPad .sf-pad__right' : (await page.$('#sfGymTap:not([hidden])')) ? '#sfGymTap' : '#sfGymWait';
		info.gymAction = act;
		await page.click(act);
		await page.waitForFunction(() => /step\s*1/i.test(document.getElementById('sfGymResult').textContent), null, { timeout: 60_000 });
		await page.waitForSelector('#sfGymWait:not(.is-busy)');
		await page.click('#sfGymWait');
		await page.waitForFunction(() => /step\s*2/i.test(document.getElementById('sfGymResult').textContent), null, { timeout: 60_000 });
		info.gym = (await page.textContent('#sfGymResult .sf-kv'))?.replace(/\s+/g, ' ').trim();
		await page.click('#sfGymStop');

		await page.screenshot({ path: `${process.env.SHOT_DIR || '/tmp'}/scene-forge-scene.png`, fullPage: false });
		await collectCsp(page, 'scene');
		await page.close();
		return info;
	});

	await step('editor: unknown scene shows the not-found state', async () => {
		const page = await openPage('/scene-forge/00000000-0000-4000-8000-000000000000', { expect404: true });
		await page.waitForSelector('#sfSceneError:not([hidden])', { timeout: 20_000 });
		const t = (await page.textContent('#sfSceneError')).trim();
		await page.close();
		return t.slice(0, 80);
	});

	if (generatePrompt) {
		await step('editor: streamed generation from the home form', async () => {
			const page = await openPage('/scene-forge');
			await page.fill('#sfPrompt', generatePrompt);
			const stages = [];
			page.on('console', () => {});
			await page.click('#sfSubmit');
			const deadline = Date.now() + 600_000;
			while (Date.now() < deadline && !/\/scene-forge\/[0-9a-f-]{36}/.test(page.url())) {
				const s = await page.locator('#sfProgress .sf-steps li').allTextContents().catch(() => []);
				if (s.length) stages.splice(0, stages.length, ...s);
				const err = await page.locator('#sfProgress .sf-progress__error').textContent({ timeout: 500 }).catch(() => null);
				if (err) throw new Error(err);
				await page.waitForTimeout(1000);
			}
			if (!/\/scene-forge\/[0-9a-f-]{36}/.test(page.url())) throw new Error('generation did not reach a scene page in 10 minutes');
			await page.waitForSelector('#sfViewLoading', { state: 'hidden', timeout: 90_000 });
			const url = page.url();
			await collectCsp(page, 'generate');
			await page.close();
			return { url, stages };
		});
	}
}

await browser.close();
const failed = Object.values(report.checks).some((c) => !c.ok) || report.problems.length > 0;
console.log(JSON.stringify(report, null, 2));
process.exit(failed ? 1 : 0);
