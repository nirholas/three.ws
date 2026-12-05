import { test, expect } from '@playwright/test';
import { fetchSamples } from '../../scripts/fetch-splat-avatar-samples.mjs';

// Work order 897: an animated, skinned Gaussian-splat avatar in <agent-3d>.
// Loads the public gaussian-vrm sample4.gvrm (MIT, fetched into the gitignored
// .cache/splat-avatars/ with its source and licence recorded) through the real
// element and viewer: the .gvrm is converted to a THREEWS_splat_avatar GLB in
// a worker, the splats mount on Spark, and the idle clip drives the rig. The
// check is that the splat body is mounted, its bones move between frames, and
// the console stays clean.
//
// Headless Chromium renders Spark on SwiftShader at a frame every second or
// so; the timeouts are sized for that, not for a GPU.

const CONSENT = JSON.stringify({ analytics: 'denied', ts: '2026-12-05T00:00:00.000Z', v: 1 });

test.beforeAll(async () => {
	test.setTimeout(600_000);
	await fetchSamples(['sample4']);
});

test('agent-3d loads a .gvrm splat avatar and animates its bones', async ({ page }) => {
	test.setTimeout(420_000);
	await page.addInitScript((consent) => localStorage.setItem('threews:cookie-consent', consent), CONSENT);
	const errors = [];
	page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
	page.on('pageerror', (e) => errors.push(e.message));

	await page.goto(`/agent-3d-splat-avatar-harness.html?src=${encodeURIComponent('/.cache/splat-avatars/sample4.gvrm')}`, {
		waitUntil: 'domcontentloaded',
	});
	await page.waitForFunction(() => document.getElementById('a3d')?._viewer?._splatAvatar, null, { timeout: 300_000 });

	const mounted = await page.evaluate(() => {
		const v = document.getElementById('a3d')._viewer;
		const rt = v._splatAvatar.runtime;
		let sparkRenderers = 0;
		v.scene.traverse((o) => o.constructor?.name === 'SparkRenderer' && sparkRenderers++);
		return {
			flagged: v.content?.userData?.splatAvatar === true,
			source: v._sourceUrl,
			splats: rt.count,
			bones: rt.bones.length,
			body: rt.mesh.name,
			skinned: !!rt.mesh.skinning,
			sparkRenderers,
		};
	});
	expect(mounted.flagged).toBe(true);
	expect(mounted.source).toMatch(/sample4\.gvrm$/);
	expect(mounted.splats).toBe(72186);
	expect(mounted.bones).toBeGreaterThan(20);
	expect(mounted.body).toBe('splat_avatar_body');
	expect(mounted.skinned).toBe(true);
	expect(mounted.sparkRenderers).toBe(1);

	// Snapshot every skinned bone's world matrix, let the idle clip run, and
	// snapshot again: the rig the splats follow must have moved, and the
	// runtime must have pushed those poses to Spark in between.
	const snapshot = () =>
		page.evaluate(() => {
			const rt = document.getElementById('a3d')._viewer._splatAvatar.runtime;
			return rt.bones.map((b) => Array.from(b.matrixWorld.elements));
		});
	await page.evaluate(() => {
		const rt = document.getElementById('a3d')._viewer._splatAvatar.runtime;
		window.__splatUpdates = 0;
		const update = rt.update;
		rt.update = function countedUpdate() {
			window.__splatUpdates++;
			return update.call(this);
		};
	});
	const before = await snapshot();
	await expect.poll(() => page.evaluate(() => window.__splatUpdates), { timeout: 120_000 }).toBeGreaterThanOrEqual(2);
	await page.waitForTimeout(1500);
	const after = await snapshot();
	const moved = before.filter((m, j) => m.some((v, k) => Math.abs(v - after[j][k]) > 1e-5)).length;
	expect(moved).toBeGreaterThan(5);

	expect(errors).toEqual([]);
});
