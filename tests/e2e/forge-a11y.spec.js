/**
 * Forge keyboard and screen reader pass. Playwright e2e.
 *
 * Drives the real /forge page with the keyboard only: skip link, prompt,
 * Generate, the result viewer (orbit, zoom, reset, pause), every result tool,
 * the download, the share and embed dialogs, cinema mode. The Forge backend is
 * fulfilled at the route layer exactly like tests/e2e/forge-text-to-3d.spec.js
 * (the free draft lane answers synchronously with a glb_url), and /api/auth/me
 * answers as a signed-in account so Generate runs instead of asking to sign in.
 * The rig endpoint is held open so the button can be observed mid-run without
 * ever starting a real rig.
 *
 * Then it runs axe-core over the empty and result states and fails on any
 * serious or critical finding.
 */

import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const RESULT_GLB = '/accessories/hat-baseball.glb';

const CATALOG = {
	backends: [
		{
			id: 'nvidia',
			label: 'NVIDIA NIM',
			blurb: 'Free, fast text-to-3D',
			configured: true,
			free: true,
			byok: null,
			paths: ['image'],
			poly_control: false,
			user_images: true,
			estimates: { image: [{ tier: 'draft', eta_seconds: 18, credits: 0 }] },
		},
	],
	tiers: [{ id: 'draft', label: 'Draft', polycount: 50000 }],
	default_backend: { image: 'nvidia', geometry: 'nvidia' },
	default_backend_for_tier: { draft: { image: 'nvidia', geometry: 'nvidia' } },
};

const DONE = {
	job_id: null,
	status: 'done',
	glb_url: RESULT_GLB,
	creation_id: 'e2e-a11y-1',
	backend: 'nvidia',
	tier: 'draft',
	path: 'image',
};

/**
 * Record a cookie choice before load. The consent banner takes focus when it
 * opens, which is right for a first visit but would sit in front of every
 * keyboard path this spec walks.
 */
function seedConsent(page) {
	return page.addInitScript(() => {
		try {
			localStorage.setItem(
				'threews:cookie-consent',
				JSON.stringify({ analytics: 'denied', ts: new Date().toISOString(), v: 1 }),
			);
		} catch {
			/* storage blocked: the banner then shows, as it would for that visitor */
		}
	});
}

async function install(page) {
	await seedConsent(page);
	const calls = { generate: 0, rig: 0 };
	await page.route(
		(url) => url.pathname === '/api/forge',
		async (route) => {
			const req = route.request();
			const url = new URL(req.url());
			if (url.searchParams.get('action') === 'rig') {
				calls.rig++;
				// Held open: the button stays in its working state for the test.
				return;
			}
			if (req.method() === 'GET' && url.searchParams.get('catalog'))
				return route.fulfill({ json: CATALOG });
			if (req.method() === 'GET' && url.searchParams.get('health')) {
				return route.fulfill({
					json: { backends: { nvidia: { status: 'up', message: '' } } },
				});
			}
			if (req.method() === 'GET' && url.searchParams.get('job')) {
				return route.fulfill({
					json: {
						status: 'done',
						glb_url: RESULT_GLB,
						backend: 'nvidia',
						tier: 'draft',
						path: 'image',
					},
				});
			}
			if (req.method() === 'POST') {
				calls.generate++;
				return route.fulfill({ json: DONE });
			}
			return route.fulfill({ json: {} });
		},
	);
	await page.route(
		(url) => url.pathname === '/api/auth/me',
		(r) =>
			r.fulfill({ json: { user: { id: 'e2e-user', username: 'qa', display_name: 'QA' } } }),
	);
	await page.route(
		(url) => url.pathname === '/api/forge-gallery',
		(r) => r.fulfill({ json: { enabled: false, creations: [] } }),
	);
	// Download asks the pay-to-keep gate first. The fixture's creation id is not
	// a real row, so the live handler would refuse it (400 invalid_creation) and
	// hold the file back; answer what api/forge-keep.js sends with the gate off.
	await page.route(
		(url) => url.pathname === '/api/forge-keep',
		(r) =>
			r.fulfill({
				json: {
					enabled: false,
					kept: true,
					reason: 'pay_to_keep_off',
					tier: 'draft',
					download_url: RESULT_GLB,
				},
			}),
	);
	return calls;
}

/** The deepest focused element, through shadow roots, as a plain description. */
function focused(page) {
	return page.evaluate(() => {
		let el = document.activeElement;
		while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
		if (!el || el === document.body || el === document.documentElement)
			return { tag: 'BODY', id: '', cls: '', host: '' };
		const host = el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host.id : '';
		return { tag: el.tagName, id: el.id, cls: String(el.className || ''), host };
	});
}

/** Press Tab until `match(focus)` holds. Fails after `max` presses. */
async function tabUntil(page, match, max = 120, key = 'Tab') {
	for (let i = 0; i < max; i++) {
		await page.keyboard.press(key);
		const f = await focused(page);
		if (match(f)) return i + 1;
	}
	throw new Error(`focus never reached the target in ${max} presses`);
}

/** Generate a model with the keyboard alone and wait for the result panel. */
async function generateByKeyboard(page) {
	await page.goto('/forge', { waitUntil: 'domcontentloaded' });
	await page.locator('#engine button').first().waitFor({ timeout: 180_000 });
	// The skip link is the first stop and lands in the main landmark.
	await page.keyboard.press('Tab');
	expect((await focused(page)).cls).toContain('nav-skip');
	await page.keyboard.press('Enter');
	await tabUntil(page, (f) => f.id === 'prompt');
	await page.keyboard.type('a brass compass, weathered');
	await tabUntil(page, (f) => f.id === 'generate');
	await page.keyboard.press('Enter');
	await expect(page.locator('#state-result')).toBeVisible({ timeout: 120_000 });
	await page.locator('#forge-rig-btn').waitFor({ timeout: 120_000 });
}

test.describe('Forge, keyboard and screen reader', () => {
	test.describe.configure({ mode: 'serial', timeout: 600_000 });

	/** @type {import('@playwright/test').Page} */
	let page;
	/** @type {import('@playwright/test').BrowserContext} */
	let ctx;
	let calls;

	test.beforeAll(async ({ browser }) => {
		// A context of its own, not browser.newPage(): @axe-core/playwright
		// refuses a page that has no explicit context.
		ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
		page = await ctx.newPage();
		calls = await install(page);
		await generateByKeyboard(page);
		expect(calls.generate).toBe(1);
	});

	test.afterAll(async () => {
		await ctx?.close();
	});

	test('the wait speaks through one polite channel, not the whole stage', async () => {
		await expect(page.locator('#stage')).not.toHaveAttribute('aria-live', /.+/);
		await expect(page.locator('#gen-stages')).toHaveAttribute('aria-live', 'off');
	});

	test('the viewer has a text description and keyboard orbit, zoom, reset and pause', async () => {
		const viewer = page.locator('#viewer');
		const describedBy = (await viewer.getAttribute('aria-describedby')) || '';
		const ids = describedBy.split(/\s+/).filter(Boolean);
		expect(ids).toContain('viewer-keys');
		const descId = ids.find((id) => id !== 'viewer-keys');
		await expect(page.locator(`#${descId}`)).toContainText('a brass compass, weathered');
		// The controls stay hidden while the model loads, then appear.
		await expect(page.locator('#viewer-shell')).not.toHaveClass(/is-loading/, { timeout: 120_000 });
		await expect(page.locator('#viewer-keys')).toBeVisible();

		const pause = page.locator('#viewer-autorotate');
		await expect(pause).toHaveAttribute('aria-pressed', 'true');
		await pause.focus();
		await page.keyboard.press('Enter');
		await expect(pause).toHaveAttribute('aria-pressed', 'false');
		await expect(viewer).not.toHaveAttribute('auto-rotate', /.*/);

		// Reach the model the way a keyboard user does: it sits just before the
		// control row, and what takes focus is model-viewer's own div.userInput,
		// which must carry the description and the key hint.
		await tabUntil(page, (f) => f.host === 'viewer', 6, 'Shift+Tab');
		const spoken = await page.evaluate(
			() => document.getElementById('viewer').shadowRoot.activeElement.getAttribute('aria-description') || '',
		);
		expect(spoken).toContain('a brass compass, weathered');
		expect(spoken).toContain('+ and - zoom');
		const orbit = () => page.evaluate(() => document.getElementById('viewer').getCameraOrbit());
		// model-viewer applies a new cameraOrbit on its next update and then eases
		// the camera toward it over several frames, so read the view once it has
		// come to rest, or the read races the key handler. The camera only moves
		// when a frame renders, and on a loaded machine a software-GL frame can
		// take longer than any fixed sleep, so wait on frames and call the view
		// settled only after several frames in a row leave it unchanged.
		const goal = () =>
			page.evaluate(async () => {
				const v = document.getElementById('viewer');
				await v.updateComplete;
				const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
				const same = (a, b) =>
					Math.abs(a.theta - b.theta) < 1e-4 && Math.abs(a.phi - b.phi) < 1e-4 && Math.abs(a.radius - b.radius) < 1e-4;
				await frame();
				let prev = v.getCameraOrbit();
				let still = 0;
				for (let i = 0; i < 300 && still < 4; i++) {
					await frame();
					const cur = v.getCameraOrbit();
					still = same(cur, prev) ? still + 1 : 0;
					prev = cur;
				}
				return prev;
			});
		const start = await goal();
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('ArrowLeft');
		const turned = await goal();
		expect(Math.abs(turned.theta - start.theta)).toBeGreaterThan(0.01);
		await page.keyboard.press('+');
		const zoomed = await goal();
		expect(zoomed.radius).toBeLessThan(turned.radius);
		await page.keyboard.press('-');
		await page.keyboard.press('-');
		const out = await goal();
		expect(out.radius).toBeGreaterThan(zoomed.radius);
		await page.keyboard.press('0');
		const reset = await goal();
		expect(Math.abs(reset.theta)).toBeLessThan(0.01);
		expect(await orbit()).toBeTruthy();

		await page.locator('#viewer-reset').focus();
		await page.keyboard.press('Enter');
		await expect(viewer).toBeFocused();
		// Focus landed on the model, so the next arrow orbits it.
		const home = await goal();
		await page.keyboard.press('ArrowRight');
		expect(Math.abs((await goal()).theta - home.theta)).toBeGreaterThan(0.01);
		await pause.focus();
		await page.keyboard.press('Enter');
		await expect(pause).toHaveAttribute('aria-pressed', 'true');
	});

	test('download works from the keyboard, and the closed format menu is out of the tab order', async () => {
		await page.locator('#viewer-reset').focus();
		await tabUntil(page, (f) => f.id === 'download');
		const download = page.waitForEvent('download', { timeout: 60_000 });
		await page.keyboard.press('Enter');
		expect((await download).suggestedFilename()).toMatch(/\.glb$/);

		// Closed: Tab from Download goes to the caret and then past the menu.
		await page.locator('#download').focus();
		await page.keyboard.press('Tab');
		expect((await focused(page)).cls).toContain('export-caret');
		await page.keyboard.press('Tab');
		expect((await focused(page)).cls).not.toContain('export-item');

		// Open: focus moves in, arrows and Home/End move, Escape returns to the caret.
		await page.locator('.export-caret').focus();
		await page.keyboard.press('Enter');
		await expect(page.locator('.export-item').first()).toBeFocused();
		await page.keyboard.press('End');
		const last = await focused(page);
		expect(last.cls).toContain('export-item');
		await page.keyboard.press('Home');
		await expect(page.locator('.export-item').first()).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(page.locator('.export-caret')).toBeFocused();
		await expect(page.locator('.export-caret')).toHaveAttribute('aria-expanded', 'false');

		// Tabbing out of an open menu closes it.
		await page.keyboard.press('Enter');
		await expect(page.locator('.export-item').first()).toBeFocused();
		await page.keyboard.press('Shift+Tab');
		await page.keyboard.press('Shift+Tab');
		await expect(page.locator('.export-caret')).toHaveAttribute('aria-expanded', 'false');
	});

	for (const [trigger, label] of [
		['#forge-share-btn', 'share'],
		['#forge-embed-btn', 'embed'],
	]) {
		test(`the ${label} dialog traps focus, closes on Escape and returns focus`, async () => {
			await page.locator(trigger).focus();
			await page.keyboard.press('Enter');
			const dialog = page.locator('dialog[open]');
			await expect(dialog).toBeVisible();
			for (let i = 0; i < 24; i++) {
				await page.keyboard.press('Tab');
				// Inside the dialog, or on the browser's own chrome (reported as
				// BODY): never on page content behind the dialog.
				const inside = await page.evaluate(() => {
					const d = document.querySelector('dialog[open]');
					const a = document.activeElement;
					return a === document.body || (d && d.contains(a));
				});
				expect(inside).toBe(true);
			}
			await page.keyboard.press('Escape');
			await expect(dialog).toHaveCount(0);
			await expect(page.locator(trigger)).toBeFocused();
		});
	}

	test('Game-Ready and Hero clip move focus into the panel and Escape returns it', async () => {
		for (const [trigger, panel] of [
			['#forge-gameready-btn', 'section.gameready'],
			['#forge-heroclip-btn', '#forge-heroclip-panel'],
		]) {
			await page.locator(trigger).focus();
			await page.keyboard.press('Enter');
			await expect(page.locator(trigger)).toHaveAttribute('aria-expanded', 'true');
			const inPanel = await page.evaluate(
				(sel) => document.querySelector(sel).contains(document.activeElement),
				panel,
			);
			expect(inPanel).toBe(true);
			await page.keyboard.press('Escape');
			await expect(page.locator(trigger)).toHaveAttribute('aria-expanded', 'false');
			await expect(page.locator(trigger)).toBeFocused();
		}
	});

	test('cinema mode keeps Tab inside the fullscreen viewer and returns focus on exit', async () => {
		await page.locator('#cinema').focus();
		await page.keyboard.press('Enter');
		await expect(page.locator('#state-result')).toHaveClass(/is-cinema/);
		for (let i = 0; i < 30; i++) {
			await page.keyboard.press('Tab');
			const inside = await page.evaluate(() => {
				const a = document.activeElement;
				return a === document.body || document.getElementById('state-result').contains(a);
			});
			expect(inside).toBe(true);
		}
		await page.keyboard.press('Escape');
		await expect(page.locator('#state-result')).not.toHaveClass(/is-cinema/);
		await expect(page.locator('#cinema')).toBeFocused();
		const header = await page.evaluate(
			() => document.querySelector('header, #nav-container')?.closest('[inert]') == null,
		);
		expect(header).toBe(true);
	});

	test('rigging keeps keyboard focus on the button while it works', async () => {
		const btn = page.locator('#forge-rig-btn');
		await btn.focus();
		await page.keyboard.press('Enter');
		await expect(btn).toHaveAttribute('aria-disabled', 'true');
		await expect(btn).toBeFocused();
		await page.keyboard.press('Enter');
		expect(calls.rig).toBe(1);
	});

	test('the result state has no serious or critical axe findings', async () => {
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		const bad = results.violations.filter(
			(v) => v.impact === 'serious' || v.impact === 'critical',
		);
		expect(
			bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
		).toEqual([]);
	});
});

test.describe('Forge, layout and motion', () => {
	test.describe.configure({ timeout: 600_000 });

	test('the empty state has no serious or critical axe findings', async ({ page }) => {
		await install(page);
		await page.goto('/forge', { waitUntil: 'domcontentloaded' });
		await page.locator('#engine button').first().waitFor({ timeout: 180_000 });
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		const bad = results.violations.filter(
			(v) => v.impact === 'serious' || v.impact === 'critical',
		);
		expect(
			bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
		).toEqual([]);
	});

	test('the empty state on a narrow screen has no serious or critical axe findings, and Generate pins once composing starts', async ({
		browser,
	}) => {
		// Measured on 2026-12-08 at 400x860 (scripts/audit-a11y.mjs mobile):
		// Generate, pinned to the bottom of the screen on first paint, left a
		// 16.5px sliver of each engine button above it (target-size, WCAG
		// 2.5.8), where a tap meant for an engine could start a generation.
		const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
		const page = await ctx.newPage();
		await install(page);
		await page.goto('/forge', { waitUntil: 'domcontentloaded' });
		await page.locator('#engine button').first().waitFor({ timeout: 180_000 });
		const results = await new AxeBuilder({ page })
			.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
			.analyze();
		const bad = results.violations.filter(
			(v) => v.impact === 'serious' || v.impact === 'critical',
		);
		expect(
			bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
		).toEqual([]);
		const pinned = () =>
			page.evaluate(() => getComputedStyle(document.getElementById('generate')).position);
		await page.locator('#prompt').fill('a brass compass, weathered');
		await page.locator('#prompt').blur();
		expect(await pinned()).toBe('sticky');
		await ctx.close();
	});

	test('320px wide and 200% zoom: no horizontal scroll in the empty or result state', async ({
		browser,
	}) => {
		// 200% zoom on a 1280px window lays out like a 640px viewport.
		for (const width of [320, 640]) {
			const page = await browser.newPage({ viewport: { width, height: 800 } });
			await install(page);
			await page.goto('/forge', { waitUntil: 'domcontentloaded' });
			await page.locator('#engine button').first().waitFor({ timeout: 180_000 });
			const overflow = () =>
				page.evaluate(
					() =>
						document.documentElement.scrollWidth - document.documentElement.clientWidth,
				);
			expect(await overflow()).toBeLessThanOrEqual(0);
			await page.locator('#prompt').fill('a brass compass, weathered');
			await page.locator('#generate').click();
			await expect(page.locator('#state-result')).toBeVisible({ timeout: 120_000 });
			await page.locator('#forge-rig-btn').waitFor({ timeout: 120_000 });
			expect(await overflow()).toBeLessThanOrEqual(0);
			await page.close();
		}
	});

	test('narrow screen: Tab never lands on a control hidden behind the pinned Generate button', async ({
		browser,
	}) => {
		// At 720px and below (a phone, or a desktop window zoomed in) Generate is
		// pinned to the bottom of the screen. Measured on 2026-12-08 at 400x860:
		// Tab from the prompt focused five engine buttons that sat 62% to 78%
		// under it, focus ring included, because a focused control already in
		// the viewport is not scrolled, and the browser does not know about the
		// pinned button.
		const ctx = await browser.newContext({ viewport: { width: 400, height: 860 } });
		const page = await ctx.newPage();
		await install(page);
		await page.goto('/forge', { waitUntil: 'domcontentloaded' });
		await page.locator('#engine button').first().waitFor({ timeout: 180_000 });
		await page.locator('#prompt').focus();
		const covered = [];
		for (let i = 0; i < 80; i++) {
			await page.keyboard.press('Tab');
			const hit = await page.evaluate(() => {
				const a = document.activeElement;
				const g = document.getElementById('generate');
				if (a === g) return 'generate';
				if (!a || a === document.body) return null;
				const ar = a.getBoundingClientRect();
				const gr = g.getBoundingClientRect();
				const ox = Math.max(0, Math.min(ar.right, gr.right) - Math.max(ar.left, gr.left));
				const oy = Math.max(0, Math.min(ar.bottom, gr.bottom) - Math.max(ar.top, gr.top));
				if (!ox || !oy) return null;
				return (a.getAttribute('aria-label') || a.textContent || a.tagName).trim().slice(0, 40);
			});
			if (hit === 'generate') break;
			if (hit) covered.push(hit);
		}
		await expect(page.locator('#generate')).toBeFocused();
		expect(covered).toEqual([]);
		await ctx.close();
	});

	test('reduced motion: no turntable, and the pause control says so', async ({ browser }) => {
		const ctx = await browser.newContext({
			reducedMotion: 'reduce',
			viewport: { width: 1366, height: 900 },
		});
		// Record every scrollIntoView call: Chrome does not apply the reduced
		// motion preference to a script's behavior:'smooth', so the page must.
		await ctx.addInitScript(() => {
			window.__scrolls = [];
			const original = Element.prototype.scrollIntoView;
			Element.prototype.scrollIntoView = function (arg) {
				window.__scrolls.push(
					typeof arg === 'object' && arg ? arg.behavior || 'auto' : 'auto',
				);
				return original.call(this, arg);
			};
		});
		const page = await ctx.newPage();
		await install(page);
		await page.goto('/forge', { waitUntil: 'domcontentloaded' });
		await page.locator('#engine button').first().waitFor({ timeout: 180_000 });
		await page.locator('#prompt').fill('a brass compass, weathered');
		await page.locator('#generate').click();
		await expect(page.locator('#state-result')).toBeVisible({ timeout: 120_000 });
		await expect(page.locator('#viewer')).not.toHaveAttribute('auto-rotate', /.*/);
		await expect(page.locator('#viewer-autorotate')).toHaveAttribute('aria-pressed', 'false');
		// Opening a panel scrolls it into view: that scroll must jump, not glide.
		await page.locator('#forge-gameready-btn').click();
		await expect(page.locator('.gameready[data-open="true"]')).toBeVisible();
		const scrolls = await page.evaluate(() => window.__scrolls);
		expect(scrolls.length).toBeGreaterThan(0);
		expect(scrolls).not.toContain('smooth');
		await ctx.close();
	});
});

// /forged: the public gallery of props the platform's own agents forged. The
// feed is fulfilled with synthetic rows shaped like GET /api/forged.
const FORGED = {
	props: [1, 2, 3].map((n) => ({
		id: n,
		ts: '2026-12-01T10:00:00.000Z',
		prompt: `test prop ${n}, 3D prop`,
		category: n === 2 ? 'vehicle' : 'furniture',
		status: 'done',
		glb_url: RESULT_GLB,
		novelty: 0.1,
		price_usdc: 0.15,
		payer_short: 'THRE…syn1',
		payer_kind: 'fresh',
		explorer_url: null,
	})),
	stats: { done: 3, queued: 0, spent_usdc: 0.45 },
};

test.describe('/forged gallery', () => {
	test.describe.configure({ timeout: 600_000 });

	for (const theme of ['dark', 'light']) {
		test(`${theme} theme has no serious or critical axe findings`, async ({ browser }) => {
			const ctx = await browser.newContext({
				colorScheme: theme,
				reducedMotion: 'reduce',
				viewport: { width: 1366, height: 900 },
			});
			await ctx.addInitScript((t) => {
				try {
					localStorage.setItem('twx_theme', t);
				} catch {
					/* storage blocked: the colour scheme still applies */
				}
			}, theme);
			const page = await ctx.newPage();
			await seedConsent(page);
			await page.route(
				(url) => url.pathname === '/api/forged',
				(r) => r.fulfill({ json: FORGED }),
			);
			await page.goto('/forged', { waitUntil: 'domcontentloaded' });
			await page.locator('.ch-card').first().waitFor({ timeout: 180_000 });
			const thumb = page.locator('.ch-card-thumb').first();
			const name = await thumb.getAttribute('aria-label');
			const pill = await thumb.locator('.ch-card-pill').textContent();
			expect(name.toLowerCase()).toContain(pill.trim().toLowerCase());
			const results = await new AxeBuilder({ page })
				.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
				.analyze();
			const bad = results.violations.filter(
				(v) => v.impact === 'serious' || v.impact === 'critical',
			);
			expect(
				bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
			).toEqual([]);
			await ctx.close();
		});
	}

	test('Tab goes from a card link to its actions, never into the turntable, and a click still opens the link', async ({
		page,
	}) => {
		await seedConsent(page);
		await page.route(
			(url) => url.pathname === '/api/forged',
			(r) => r.fulfill({ json: FORGED }),
		);
		await page.goto('/forged', { waitUntil: 'domcontentloaded' });
		await page.locator('.ch-card').first().waitFor({ timeout: 180_000 });
		// From the card link to its Preview action. The stops between are the
		// card's real controls (the glossary term in the receipt line); none is
		// the turntable.
		await page.locator('.ch-card-thumb').first().focus();
		const stops = [];
		for (let i = 0; i < 4; i++) {
			await page.keyboard.press('Tab');
			const stop = await page.evaluate(() => {
				const a = document.activeElement;
				return { inViewer: a.tagName === 'MODEL-VIEWER' || !!a.closest('model-viewer'), cls: String(a.className) };
			});
			stops.push(stop);
			if (stop.cls.includes('ch-btn--primary')) break;
		}
		expect(stops.filter((s) => s.inViewer)).toEqual([]);
		expect(stops.at(-1).cls).toContain('ch-btn--primary');
		const hit = await page.evaluate(() => {
			const box = document.querySelector('.ch-card-mv').getBoundingClientRect();
			const el = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
			return { tag: el?.tagName, inLink: !!el?.closest('a.ch-card-thumb') };
		});
		expect(hit.tag).not.toBe('MODEL-VIEWER');
		expect(hit.inLink).toBe(true);
	});

	test('reduced motion stops the card turntables', async ({ browser }) => {
		const ctx = await browser.newContext({ reducedMotion: 'reduce' });
		const page = await ctx.newPage();
		await seedConsent(page);
		await page.route(
			(url) => url.pathname === '/api/forged',
			(r) => r.fulfill({ json: FORGED }),
		);
		await page.goto('/forged', { waitUntil: 'domcontentloaded' });
		await page.locator('.ch-card').first().waitFor({ timeout: 180_000 });
		await expect(page.locator('.ch-card-mv[auto-rotate]')).toHaveCount(0);
		await ctx.close();
	});
});
