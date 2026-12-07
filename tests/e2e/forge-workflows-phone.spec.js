import { test, expect } from '@playwright/test';

// On a phone (760px wide or less) /forge/workflows swaps the node canvas for a
// list of steps in run order. That list is rebuilt on every change, and a slot
// that has nothing to show (no blocking issues) must render nothing at all,
// not the word "null" under the steps.

test.describe('forge workflows on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

	test('lists the template steps in run order with no stray text and no sideways scroll', async ({ page }) => {
		const errors = [];
		page.on('pageerror', (err) => errors.push(String(err?.message || err)));
		await page.goto('/forge/workflows?template=text-rig-export', { waitUntil: 'domcontentloaded' });
		await page.waitForSelector('.fw-linear-step', { state: 'attached', timeout: 240_000 });

		const view = await page.evaluate(() => {
			const section = document.querySelector('.fw-linear');
			const stray = [...section.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim()).map((n) => n.textContent.trim());
			return {
				layout: document.querySelector('.fw-app')?.dataset.layout,
				titles: [...section.querySelectorAll('.fw-linear-title')].map((t) => t.textContent.trim()),
				stray,
				overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
			};
		});

		expect(view.layout).toBe('linear');
		expect(view.titles[0]).toBe('Text prompt');
		expect(view.titles.length).toBe(5);
		expect(view.stray).toEqual([]);
		expect(view.overflow).toBeLessThanOrEqual(0);
		await expect(page.getByRole('button', { name: /Run workflow/ })).toBeVisible();
		expect(errors).toEqual([]);
	});
});
