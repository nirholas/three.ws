import { test, expect } from '@playwright/test';

// /forge on a small phone: 360 CSS px wide, touch only, no hover. The browser
// half of tests/forge-mobile.test.js (which covers the helpers in
// src/forge-mobile.js with no browser).
//
// What it pins, each measured on a real page against the dev server:
//   - nothing overflows sideways in any state of the main flow;
//   - a job restored after a reload (a discarded tab) is on screen, not a full
//     viewport below the composer;
//   - polling stops while the tab has been hidden a while and resumes the
//     moment it is shown again, without waiting out a poll interval;
//   - cinema mode has a visible, thumb-sized way out on a touch screen, and
//     nothing from the site chrome sits on top of the fullscreen model;
//   - the viewer's own buttons and the engine badges meet the phone floors
//     (44 px targets, 11 px text);
//   - the share button opens the platform share sheet when there is one;
//   - a creation with a preview still shows it while the GLB downloads.
//
// The only stubbed surfaces are the job-status endpoint for a job this test
// invents (so no generation is ever started) and navigator.share, which is
// browser UI, not our code. Result and share states open a real public
// creation by its share id.

const SHARE_ID = '3abad6b1-e026-4d4e-934e-9ea71655bc70';
const MISSING_SHARE_ID = '00000000-0000-0000-0000-000000000000';
const JOB_ID = 'e2e-mobile-job-1';

test.use({
	viewport: { width: 360, height: 740 },
	deviceScaleFactor: 2,
	isMobile: true,
	hasTouch: true,
	userAgent:
		'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
});

// Cold dev-server transforms of the forge module graph take minutes on a
// shared machine; the waits below are generous for that reason only.
const BOOT = 240_000;

async function quietConsent(page) {
	// The cookie banner is fixed to the bottom of the screen and would cover
	// the very controls these tests tap. Its choice is stored like this.
	await page.addInitScript(() => {
		localStorage.setItem('threews:cookie-consent', JSON.stringify({ analytics: 'denied', ts: new Date().toISOString(), v: 1 }));
	});
}

async function seedInflightJob(page) {
	await page.addInitScript((jobId) => {
		localStorage.setItem(
			'forge:inflight',
			JSON.stringify({
				phase: 'polling',
				key: null,
				body: null,
				label: 'a plain black wireless gamepad',
				jobId,
				creationId: null,
				previewImageUrl: null,
				backend: 'trellis_selfhost',
				tier: 'standard',
				path: 'text',
				startedAt: Date.now() - 40_000,
			}),
		);
	}, JOB_ID);
}

// Answer status polls for the invented job as still running, and count them.
async function stubRunningJob(page) {
	const polls = [];
	await page.route(/\/api\/forge\?job=/, (route) => {
		polls.push(Date.now());
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ status: 'running', backend: 'trellis_selfhost', elapsed_seconds: 40 }),
		});
	});
	return polls;
}

async function overflowOf(page) {
	return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

async function openResult(page) {
	await page.goto(`/forge?share=${SHARE_ID}`, { waitUntil: 'domcontentloaded', timeout: BOOT });
	await page.waitForSelector('#state-result:not(.is-hidden)', { timeout: BOOT });
}

test.describe('forge on a 360px phone', () => {
	test.beforeEach(async ({ page }) => {
		await quietConsent(page);
	});

	test('no state of the main flow scrolls sideways', async ({ page }) => {
		test.setTimeout(900_000);
		const seen = {};

		await page.goto('/forge', { waitUntil: 'domcontentloaded', timeout: BOOT });
		await page.waitForSelector('#generate', { timeout: BOOT });
		seen.idle = await overflowOf(page);

		await page.goto('/forge?mode=image', { waitUntil: 'domcontentloaded', timeout: BOOT });
		await page.waitForSelector('#generate', { timeout: BOOT });
		seen.image = await overflowOf(page);

		await openResult(page);
		seen.result = await overflowOf(page);
		await page.click('#cinema');
		await expect(page.locator('#state-result')).toHaveClass(/is-cinema/);
		seen.cinema = await overflowOf(page);

		await page.goto(`/forge?share=${MISSING_SHARE_ID}`, { waitUntil: 'domcontentloaded', timeout: BOOT });
		await page.waitForSelector('#state-error:not(.is-hidden)', { timeout: BOOT });
		seen.error = await overflowOf(page);

		expect(seen).toEqual({ idle: 0, image: 0, result: 0, cinema: 0, error: 0 });
	});

	test('Generate stays on screen beside the prompt box, above the keyboard', async ({ page }) => {
		test.setTimeout(600_000);
		await page.goto('/forge', { waitUntil: 'domcontentloaded', timeout: BOOT });
		await page.waitForSelector('#generate', { timeout: BOOT });
		await page.locator('#prompt').scrollIntoViewIfNeeded();
		await page.focus('#prompt');
		const onScreen = () =>
			page.evaluate(() => {
				const p = document.getElementById('prompt').getBoundingClientRect();
				const g = document.getElementById('generate').getBoundingClientRect();
				const kb = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--forge-kb-inset')) || 0;
				return {
					prompt: p.bottom > 0 && p.top < innerHeight - kb,
					generate: g.top >= 0 && g.bottom <= innerHeight - kb + 0.5,
				};
			});
		expect(await onScreen()).toEqual({ prompt: true, generate: true });
		// What src/forge-mobile.js publishes while a 300px keyboard is open.
		await page.evaluate(() => document.documentElement.style.setProperty('--forge-kb-inset', '300px'));
		await expect.poll(onScreen, { timeout: 5_000 }).toEqual({ prompt: true, generate: true });
	});

	test('a job restored after a reload is on screen and does not scroll sideways', async ({ page }) => {
		test.setTimeout(600_000);
		await seedInflightJob(page);
		await stubRunningJob(page);
		await page.goto('/forge', { waitUntil: 'domcontentloaded', timeout: BOOT });
		await page.waitForSelector('#state-generating:not(.is-hidden)', { timeout: BOOT });

		expect(await overflowOf(page)).toBe(0);
		// The stage stacks a full screen below the composer on a phone. A restored
		// job has to be brought into view, the way a fresh Generate tap is.
		await expect
			.poll(
				() =>
					page.evaluate(() => {
						const r = document.getElementById('state-generating').getBoundingClientRect();
						return r.top >= 0 && r.top < innerHeight * 0.66;
					}),
				{ timeout: 10_000 },
			)
			.toBe(true);
	});

	test('polling pauses while hidden and resumes the moment the tab is shown', async ({ page }) => {
		test.setTimeout(600_000);
		await page.clock.install();
		await seedInflightJob(page);
		const polls = await stubRunningJob(page);
		await page.addInitScript(() => {
			// Visibility is driven from the test; a headless page is always visible.
			let state = 'visible';
			Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
			Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
			window.__setVisibility = (next) => {
				state = next;
				document.dispatchEvent(new Event('visibilitychange'));
			};
		});
		await page.goto('/forge', { waitUntil: 'domcontentloaded', timeout: BOOT });
		await page.waitForSelector('#state-generating:not(.is-hidden)', { timeout: BOOT });
		await expect.poll(() => polls.length, { timeout: 60_000 }).toBeGreaterThan(0);

		// Hidden for well past the pause threshold: the loop stops asking.
		await page.evaluate(() => window.__setVisibility('hidden'));
		await page.clock.runFor(90_000);
		const whileHidden = polls.length;
		await page.clock.runFor(60_000);
		expect(polls.length).toBe(whileHidden);

		// Shown again: one poll goes out straight away, with no clock advance.
		await page.evaluate(() => window.__setVisibility('visible'));
		await expect.poll(() => polls.length, { timeout: 15_000 }).toBeGreaterThan(whileHidden);
	});

	test('cinema mode has a visible thumb-sized exit and nothing covers the model', async ({ page }) => {
		test.setTimeout(600_000);
		await openResult(page);
		await page.click('#cinema');
		await expect(page.locator('#state-result')).toHaveClass(/is-cinema/);

		const cinema = await page.evaluate(() => {
			const btn = document.getElementById('cinema');
			const r = btn.getBoundingClientRect();
			const bar = btn.closest('.result-bar');
			const result = document.getElementById('state-result');
			// Anything painted over the fullscreen result: sample a grid.
			const covered = new Set();
			for (const fx of [0.08, 0.5, 0.92]) {
				for (const fy of [0.06, 0.5, 0.94]) {
					const el = document.elementFromPoint(innerWidth * fx, innerHeight * fy);
					if (el && !result.contains(el)) covered.add(el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`);
				}
			}
			// Visible controls in the bar other than the exit itself.
			const others = [...bar.querySelectorAll('button, a[href], select')].filter((el) => {
				if (el === btn) return false;
				const b = el.getBoundingClientRect();
				return b.width > 0 && b.height > 0 && getComputedStyle(el).visibility !== 'hidden';
			});
			return {
				barOpacity: Number(getComputedStyle(bar).opacity),
				exitHeight: Math.round(r.height),
				exitWidth: Math.round(r.width),
				exitOnScreen: r.bottom <= innerHeight && r.top >= 0,
				otherControls: others.length,
				covered: [...covered],
			};
		});
		expect(cinema.barOpacity).toBe(1);
		expect(cinema.exitOnScreen).toBe(true);
		expect(cinema.exitHeight).toBeGreaterThanOrEqual(44);
		expect(cinema.exitWidth).toBeGreaterThanOrEqual(44);
		expect(cinema.otherControls).toBe(0);
		expect(cinema.covered).toEqual([]);

		await page.tap('#cinema');
		await expect(page.locator('#state-result')).not.toHaveClass(/is-cinema/);
	});

	test('viewer controls and engine badges meet the phone floors', async ({ page }) => {
		test.setTimeout(600_000);
		await openResult(page);
		await page.waitForFunction(() => !document.getElementById('viewer-shell')?.classList.contains('is-loading'), null, { timeout: 120_000 });
		const sizes = await page.evaluate(() => {
			const h = (sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().height || 0);
			const fs = (sel) => {
				const el = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0);
				return el ? parseFloat(getComputedStyle(el).fontSize) : null;
			};
			return {
				autorotate: h('#viewer-autorotate'),
				reset: h('#viewer-reset'),
				freePill: fs('.aspect button .eng-free'),
				lockText: fs('.tier-lock-txt'),
			};
		});
		expect(sizes.autorotate).toBeGreaterThanOrEqual(44);
		expect(sizes.reset).toBeGreaterThanOrEqual(44);
		if (sizes.freePill !== null) expect(sizes.freePill).toBeGreaterThanOrEqual(11);
		if (sizes.lockText !== null) expect(sizes.lockText).toBeGreaterThanOrEqual(11);
	});

	test('share opens the platform share sheet with the permalink', async ({ page }) => {
		test.setTimeout(600_000);
		await page.addInitScript(() => {
			window.__shared = [];
			navigator.share = (data) => {
				window.__shared.push(data);
				return Promise.resolve();
			};
			navigator.canShare = () => true;
		});
		await openResult(page);
		await page.tap('#forge-share-btn');
		await expect.poll(() => page.evaluate(() => window.__shared.length), { timeout: 10_000 }).toBe(1);
		const shared = await page.evaluate(() => window.__shared[0]);
		expect(shared.url).toContain(`/forge/share/${SHARE_ID}`);
		// The sheet replaced the in-page panel, it did not open on top of it.
		await expect(page.locator('.tws-sp')).toHaveCount(0);
	});

	test('share falls back to the in-page panel when the sheet cannot open', async ({ page }) => {
		test.setTimeout(600_000);
		await page.addInitScript(() => {
			navigator.share = () => Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' }));
		});
		await openResult(page);
		await page.tap('#forge-share-btn');
		await expect(page.locator('.tws-sp')).toBeVisible({ timeout: 10_000 });
	});

	test('a creation with a preview still shows it while the model downloads', async ({ page }) => {
		test.setTimeout(600_000);
		// Hold the GLB so the loading state lasts long enough to look at.
		let release;
		const held = new Promise((r) => (release = r));
		await page.route(/\.glb(\?|$)/, async (route) => {
			await held;
			await route.continue();
		});
		await page.goto(`/forge?share=${SHARE_ID}`, { waitUntil: 'domcontentloaded', timeout: BOOT });
		await page.waitForSelector('#state-result:not(.is-hidden)', { timeout: BOOT });
		const loading = await page.evaluate(() => {
			const viewer = document.getElementById('viewer');
			const shell = document.getElementById('viewer-shell');
			const skeleton = document.getElementById('viewer-skeleton');
			const bg = getComputedStyle(skeleton).backgroundImage + ' ' + getComputedStyle(skeleton).backgroundColor;
			return {
				isLoading: shell.classList.contains('is-loading'),
				poster: viewer.getAttribute('poster') || '',
				hasPosterClass: shell.classList.contains('has-poster'),
				skeletonOpaque: !/rgba\([^)]*,\s*0(\.\d+)?\)|transparent/.test(bg) || /radial-gradient/.test(bg),
			};
		});
		release();
		expect(loading.isLoading).toBe(true);
		expect(loading.poster).toMatch(/^https?:\/\//);
		expect(loading.hasPosterClass).toBe(true);
		expect(loading.skeletonOpaque).toBe(false);
	});
});
