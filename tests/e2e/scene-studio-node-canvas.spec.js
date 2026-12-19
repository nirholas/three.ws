import { test, expect } from '@playwright/test';

// Work order 038 (roadmap R4): the Scene Studio material node canvas.
// Drives the real editor: wire a Color node into Base color by dragging between
// ports, apply the graph to a box (a real MeshStandardNodeMaterial through the
// vendored SetMaterialCommand), then Edit > Undo puts the old material back,
// and after Redo the material survives autosave and a page reload.
// Also checks a wrong-type wire is refused, every preset compiles in the live
// preview, and the tab fits a 400 px wide screen.

test.describe('Scene Studio node canvas', () => {
	test.describe.configure({ timeout: 300_000 });

	async function openNodes(page, { width = 1440, height = 900 } = {}) {
		await page.setViewportSize({ width, height });
		await page.goto('/scene');
		await page.waitForFunction(() => window.editor, null, { timeout: 180_000 });
		await page.evaluate(() => {
			localStorage.removeItem('tws-scene-tsl-graph');
			localStorage.removeItem('tws-scene-tsl-view');
		});
		// Answer the consent banner the way a visitor would; at 400 px it covers the tab row.
		const consent = page.locator('.tw-consent');
		if (await consent.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true, () => false)) await consent.getByRole('button', { name: 'Reject' }).click();
		await page.locator('.Tab#nodes').click();
		await expect(page.locator('.tws-tsl-panel .tsl-empty')).toBeVisible();
	}

	async function addBox(page) {
		await page.locator('#menubar .option', { hasText: /^Box$/ }).dispatchEvent('click');
		await page.waitForFunction(() => window.editor.scene.children.some((c) => c.isMesh && c.geometry?.type === 'BoxGeometry'));
		await page.evaluate(() => window.editor.select(window.editor.scene.children.find((c) => c.isMesh)));
	}

	async function drag(page, from, to) {
		const a = await page.locator(from).boundingBox();
		const b = await page.locator(to).boundingBox();
		await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
		await page.mouse.down();
		await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 6 });
		await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
		await page.mouse.up();
	}

	test('wire a colour into base color, apply it, undo it', async ({ page }) => {
		// Boots the editor twice (the reload step), each up to about 160 s on a cold dev server.
		test.setTimeout(600_000);
		const problems = [];
		page.on('pageerror', (e) => problems.push(e.message));
		await openNodes(page);
		await addBox(page);

		await page.locator('.tsl-kind').selectOption('color');
		await page.locator('[data-act="add"]').click();
		await page.locator('.tsl-node[data-id="color1"] input[type="color"]').evaluate((el) => {
			el.value = '#ff5500';
			el.dispatchEvent(new Event('change', { bubbles: true }));
		});
		await page.locator('[data-act="layout"]').click();
		await page.locator('[data-act="fit"]').click();

		// A colour is refused by Metalness (a number input), with the reason.
		await drag(page, '.tsl-node[data-id="color1"] .tsl-port.is-out .tsl-port-dot', '.tsl-node[data-id="__output"] .tsl-port[data-port="metalnessNode"] .tsl-port-dot');
		await expect(page.getByText('A colour cannot go into a number input.')).toBeVisible();
		await expect(page.locator('.tsl-port[data-port="metalnessNode"]')).not.toHaveClass(/is-wired/);

		await drag(page, '.tsl-node[data-id="color1"] .tsl-port.is-out .tsl-port-dot', '.tsl-node[data-id="__output"] .tsl-port[data-port="colorNode"] .tsl-port-dot');
		await expect(page.locator('.tsl-port[data-port="colorNode"]')).toHaveClass(/is-wired/);
		await expect(page.locator('.tsl-wire')).toHaveCount(1);
		await expect(page.locator('.tsl-preview-msg')).toBeHidden({ timeout: 60_000 });

		const before = await page.evaluate(() => window.editor.selected.material.type);
		await page.locator('.tsl-apply').click();
		await page.waitForFunction(() => window.editor.selected.material.type === 'MeshStandardNodeMaterial');
		// Node materials only draw on WebGPURenderer, so the first apply moved the viewport onto it.
		expect(await page.evaluate(() => window.editor.config.getKey('project/renderer/type'))).toBe('WebGPURenderer');
		const applied = await page.evaluate(() => {
			const m = window.editor.selected.material;
			return { graph: m.userData.tslGraph, hasColorNode: Boolean(m.colorNode) };
		});
		expect(applied.hasColorNode).toBe(true);
		expect(applied.graph.outputs.colorNode).toBe('color1');
		expect(applied.graph.nodes[0].params.hex).toBe('#ff5500');

		await page.locator('#menubar .option', { hasText: /^Undo/ }).first().dispatchEvent('click');
		await page.waitForFunction((type) => window.editor.selected.material.type === type, before);

		// Redo, let autosave store the scene, reload: the node material comes back live.
		await page.locator('#menubar .option', { hasText: /^Redo/ }).first().dispatchEvent('click');
		await page.waitForFunction(() => window.editor.selected.material.isNodeMaterial, null, { timeout: 30_000 });
		await page.waitForTimeout(2500);
		await page.reload();
		await page.waitForFunction(() => window.editor?.scene.children.find((c) => c.isMesh)?.material?.isNodeMaterial, null, { timeout: 180_000 });
		const reloaded = await page.evaluate(() => window.editor.scene.children.find((c) => c.isMesh).material.userData.tslGraph.outputs.colorNode);
		expect(reloaded).toBe('color1');
		expect(problems).toEqual([]);
	});

	test('every preset compiles and draws in the live preview', async ({ page }) => {
		const shaderErrors = [];
		page.on('console', (m) => {
			if (m.type() === 'error' && /shader|TSL|WGSL|GLSL|compile/i.test(m.text())) shaderErrors.push(m.text());
		});
		await openNodes(page);
		for (const key of ['brushed-metal', 'glowing-stripes', 'triplanar-ground']) {
			if (await page.locator('[data-act="clear"]').isEnabled()) await page.locator('[data-act="clear"]').click();
			await page.locator(`[data-preset="${key}"]`).click();
			await expect(page.locator('.tsl-issue')).toBeHidden();
			await expect(page.locator('.tsl-preview-msg')).toBeHidden({ timeout: 60_000 });
		}
		await page.waitForTimeout(1500);
		expect(shaderErrors).toEqual([]);
	});

	test('the List view builds the same graph by keyboard, and the tab fits 400 px', async ({ page }) => {
		await openNodes(page, { width: 400, height: 860 });
		await page.locator('[data-view="list"]').click();
		await page.locator('.tsl-kind').selectOption('float');
		await page.locator('[data-act="add"]').click();
		await page.locator('#tsl-list-out-roughnessNode').selectOption('float1');
		await expect(page.locator('.tsl-issue')).toBeHidden();
		const overflow = await page.evaluate(() => {
			const panel = document.querySelector('.tws-tsl-panel');
			return panel.scrollWidth - panel.clientWidth;
		});
		expect(overflow).toBeLessThanOrEqual(1);
		// Ctrl+Z in the panel undoes the graph edit, not the scene.
		await page.locator('#tsl-list-out-roughnessNode').press('Escape');
		await page.locator('.tsl-list-node[data-id="float1"] .tsl-list-del').focus();
		await page.keyboard.press('Control+z');
		await expect(page.locator('#tsl-list-out-roughnessNode')).toHaveValue('');
	});
});
