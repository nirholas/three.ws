import { test, expect } from '@playwright/test';

// The shared header's width breakpoints (public/nav.css: labels collapse at
// 1180px, the drawer takes over at 1080px) were tuned against English copy.
// Spanish, German and Russian labels run longer, so on 2026-12-08 the Spanish
// header at 1280px ran 28px past the viewport and clipped the "Consola" button.
// This drives a real Chromium through the real locale catalogs and asserts the
// header row never overflows, at the widths between the drawer breakpoint and
// a common laptop, in English and in the longest-running languages.

const PAGE = '/pricing';
const WIDTHS = [1100, 1180, 1280, 1366];
const LANGS = ['en', 'es', 'de', 'ru'];

async function settle(page, lang) {
	await page.waitForSelector('.nav-inner .nav-end', { state: 'attached', timeout: 120_000 });
	if (lang !== 'en') {
		// The catalog has landed once the header's own strings are translated.
		await expect
			.poll(() => page.evaluate(() => document.documentElement.lang), { timeout: 120_000 })
			.toBe(lang);
		await expect
			.poll(() => page.locator('.nav-search-label').textContent(), { timeout: 120_000 })
			.not.toBe('Search');
	}
	await page.evaluate(() => document.fonts.ready);
	// One frame for the header's fit pass to run after the last text change.
	await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

for (const lang of LANGS) {
	test(`header row fits the viewport in ${lang}`, async ({ browser }) => {
		const ctx = await browser.newContext({ viewport: { width: WIDTHS[0], height: 800 } });
		const page = await ctx.newPage();
		await page.goto(`${PAGE}?lang=${lang}`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
		await settle(page, lang);
		for (const width of WIDTHS) {
			await page.setViewportSize({ width, height: 800 });
			await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
			const m = await page.evaluate(() => {
				const inner = document.querySelector('.nav-inner');
				const end = document.querySelector('.nav-end');
				const toggle = document.querySelector('.nav-toggle');
				const endBox = end.getBoundingClientRect();
				return {
					rowOverflow: inner.scrollWidth - inner.clientWidth,
					pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
					endVisible: getComputedStyle(end).display !== 'none',
					endRight: endBox.right,
					toggleVisible: getComputedStyle(toggle).display !== 'none',
					viewport: window.innerWidth,
				};
			});
			expect(m.rowOverflow, `${lang} @${width}px: header row overflow`).toBeLessThanOrEqual(1);
			expect(m.pageOverflow, `${lang} @${width}px: page horizontal overflow`).toBeLessThanOrEqual(0);
			// Either the end controls fit on the row, or the menu button replaces them.
			if (m.endVisible) expect(m.endRight, `${lang} @${width}px: end controls clipped`).toBeLessThanOrEqual(m.viewport);
			else expect(m.toggleVisible, `${lang} @${width}px: no way to reach the end controls`).toBe(true);
		}
		await ctx.close();
	});
}

test('English keeps its full labels at 1366px', async ({ browser }) => {
	const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 } });
	const page = await ctx.newPage();
	await page.goto(`${PAGE}?lang=en`, { waitUntil: 'domcontentloaded', timeout: 180_000 });
	await settle(page, 'en');
	await expect(page.locator('.nav-search-label')).toBeVisible();
	await expect(page.locator('.nav-walk-label')).toBeVisible();
	await expect(page.locator('.nav-main')).toBeVisible();
	await ctx.close();
});
