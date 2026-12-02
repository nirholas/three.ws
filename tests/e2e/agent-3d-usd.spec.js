import { test, expect } from '@playwright/test';

// Work order 201: <agent-3d src="x.usdz"> opens OpenUSD through the shared loader. A page that is
// not cross-origin isolated gets the basic reader, so scale and axis come from the file's bytes
// via three's reader and the model still lands framed in the viewer.

test('agent-3d opens a .usdz src into the viewer', async ({ page }) => {
	test.setTimeout(240_000 * Number(process.env.USD_E2E_SLOW || 1));
	const errors = [];
	page.on('pageerror', (e) => errors.push(e.message));
	await page.goto('/agent-3d-usd-harness.html', { waitUntil: 'domcontentloaded' });
	await expect
		.poll(
			() =>
				page.evaluate(() => {
					const v = document.getElementById('a3d')._viewer;
					let meshes = 0;
					v?.scene?.traverse((o) => o.isMesh && meshes++);
					return meshes;
				}),
			{ timeout: 180_000 * Number(process.env.USD_E2E_SLOW || 1) },
		)
		.toBeGreaterThan(0);
	expect(await page.evaluate(() => document.getElementById('a3d')._viewer.usdDoc.mode)).toBe('basic');
	expect(errors).toEqual([]);
});
