import { test, expect } from '@playwright/test';

// Work order 201: Scene Studio imports OpenUSD (file drop path shares the module with ?model=).
// /scene is not cross-origin isolated, so the basic reader runs and the user is pointed to /usd.

test.describe('Scene Studio opens USD', () => {
	test.describe.configure({ timeout: 240_000 * Number(process.env.USD_E2E_SLOW || 1) });

	test('?model=<usdz> adds the stage to the scene with its USD facts in userData', async ({ page }) => {
		const problems = [];
		page.on('pageerror', (e) => problems.push(e.message));
		await page.goto('/scene?model=/usd-samples/beanie.usdz&name=Beanie');
		await page.waitForFunction(() => window.editor && window.editor.scene.children.some((c) => c.name === 'Beanie'), null, { timeout: 180_000 });
		const got = await page.evaluate(() => {
			const o = window.editor.scene.children.find((c) => c.name === 'Beanie');
			let meshes = 0;
			o.traverse((m) => m.isMesh && meshes++);
			return { meshes, usd: o.userData.usd };
		});
		expect(got.meshes).toBeGreaterThan(0);
		expect(got.usd.file).toBe('beanie.usdz');
		expect(got.usd.engine).toBe('basic');
		await expect(page.getByText(/Open it at \/usd/)).toBeVisible();
		expect(problems).toEqual([]);
	});

	test('a USD file that is not USD says what went wrong and how to recover', async ({ page }) => {
		await page.goto('/scene?model=/usd-samples/missing.usdz');
		await expect(page.getByText(/Could not open the USD stage/)).toBeVisible({ timeout: 60_000 });
		await expect(page.getByText(/Check the file at \/usd/)).toBeVisible();
	});
});
