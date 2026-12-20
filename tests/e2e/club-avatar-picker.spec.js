import { test, expect } from '@playwright/test';

// /club pole avatar picker: a pick the clip library can't drive is refused.
//
// Picking a gallery rig that can't play the club's clips used to put the
// default rig on the pole in its place, save the pick under the chosen name,
// and report "now wearing <pick>". The visitor saw a different avatar from the
// one they chose, and the bad pick came back on every visit. The picker must
// say the rig can't dance, keep the dancer's look and save nothing.

test.describe('/club avatar picker', () => {
	test('refuses a rig that cannot dance and keeps the dancer as she was', async ({ page }) => {
		test.setTimeout(300_000);

		// A gallery entry whose GLB is a static mesh with no skeleton at all.
		await page.route('**/api/explore?**', (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					items: [{ avatarId: 'e2e-static', kind: 'avatar', has3d: true, name: 'Statue', glbUrl: '/avatars/mannequin.glb?e2e=static-mesh', image: '' }],
				}),
			}),
		);
		await page.route('**/api/club/tips?**', (route) =>
			route.fulfill({ status: 200, contentType: 'application/json', body: '{"tips":[]}' }),
		);
		await page.route('**/api/club/tips/stream', (route) =>
			route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: hello\ndata: {}\n\n' }),
		);
		await page.route('**/api/club/leaderboard*', (route) =>
			route.fulfill({ status: 200, contentType: 'application/json', body: '{"window":"day","rows":[]}' }),
		);
		await page.route('**/api/club/presence', (route) =>
			route.fulfill({ status: 200, contentType: 'application/json', body: '{"count":1,"counted":true}' }),
		);

		// Answer the cookie banner up front; it otherwise sits over the picker.
		await page.addInitScript(() => {
			localStorage.setItem('threews:cookie-consent', JSON.stringify({ analytics: 'denied', ts: new Date().toISOString(), v: 1 }));
		});
		await page.goto('/club?demo');

		const avatarBtn = page.locator('.club-avatar-btn[data-pole="1"]');
		await expect(avatarBtn).toBeEnabled({ timeout: 240_000 });
		await avatarBtn.click();

		const tile = page.locator('.club-pick-tile[data-key="gallery-e2e-static"]');
		await expect(tile).toBeVisible({ timeout: 30_000 });
		await tile.click();

		await expect(page.locator('#club-status')).toContainText("can't dance", { timeout: 60_000 });
		await expect(page.locator('#club-status')).toHaveAttribute('data-kind', 'warn');

		const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('club:poleAvatars') || '{}'));
		expect(saved['1']).toBeUndefined();
		await expect(avatarBtn).toContainText('Dylan');
	});
});
