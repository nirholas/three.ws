import { test, expect } from '@playwright/test';

// /club walk-in HUD: no two controls may sit on top of each other.
//
// Measured on production: below ~1160 px wide the centred journey bar (Alley,
// Gallery, Clubhouse, Stage) covered the agent picker and its Browse button;
// at every width the controls hint sat on the 3D credit line; and on a phone
// the agent pill also ran into the entrance pill and the minimap while the
// credit ran under the language switcher.

const HUD = [
	'.club-agent-switch',
	'.club-entrance-switch',
	'.club-journey',
	'#club-minimap',
	'#club-controls-hint',
	'#club-venue-credit',
	'lang-switcher',
];

const SIZES = [
	{ name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true },
	{ name: 'tablet', width: 768, height: 1024, isMobile: true, hasTouch: true },
	{ name: 'small laptop', width: 1024, height: 700 },
	{ name: 'laptop', width: 1280, height: 800 },
];

for (const size of SIZES) {
	test(`walk-in HUD has no overlapping controls at ${size.width}x${size.height} (${size.name})`, async ({ browser }) => {
		test.setTimeout(240_000);
		const ctx = await browser.newContext({
			viewport: { width: size.width, height: size.height },
			isMobile: !!size.isMobile,
			hasTouch: !!size.hasTouch,
		});
		const page = await ctx.newPage();
		await page.addInitScript(() => {
			localStorage.setItem('threews:cookie-consent', JSON.stringify({ analytics: 'denied', ts: new Date().toISOString(), v: 1 }));
		});
		await page.goto('/club');
		await expect(page.locator('.club-journey.is-visible')).toHaveCount(1, { timeout: 200_000 });
		await expect(page.locator('.club-agent-switch.is-visible')).toHaveCount(1);
		// Let the slide-in transitions settle before measuring.
		await page.waitForTimeout(1500);

		const overlaps = await page.evaluate((sels) => {
			const boxes = [];
			for (const sel of sels) {
				const el = document.querySelector(sel);
				if (!el) continue;
				const cs = getComputedStyle(el);
				if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.05) continue;
				const r = el.getBoundingClientRect();
				if (!r.width || !r.height) continue;
				boxes.push({ sel, r });
			}
			const out = [];
			for (let i = 0; i < boxes.length; i++) {
				for (let j = i + 1; j < boxes.length; j++) {
					const a = boxes[i].r;
					const b = boxes[j].r;
					if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
						out.push(`${boxes[i].sel} x ${boxes[j].sel}`);
					}
				}
			}
			return out;
		}, HUD);

		expect(overlaps).toEqual([]);
		await ctx.close();
	});
}
