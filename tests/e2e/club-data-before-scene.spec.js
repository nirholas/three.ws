import { test, expect } from '@playwright/test';

// /club data panels must not wait on the 3D scene.
//
// The tip feed, the live tip stream and each pole card's "tips today" line
// only started once every stage asset had loaded (the 10+ MB venue, HDRI and
// dancer rigs). For the whole load the feed said "No tips yet ... Be the first"
// over a club with tip history, each card said "Counting tonight's tips...",
// and if any asset failed they stayed that way for good. This holds the venue
// download open forever and expects the panels to fill from the API anyway.

const PAYER = 'THREEsynthetic1111111111111111111111111111';

function tipRow(n, dancer) {
	const started = new Date(Date.now() - n * 60_000);
	return {
		ticket_id: `e2e-history-${n}`,
		dancer: String(dancer),
		dance: 'rumba',
		clip: 'rumba',
		label: 'Rumba',
		payer: PAYER,
		network: 'solana',
		amount_atomics: '1000',
		started_at: started.toISOString(),
		ends_at: new Date(started.getTime() + 14_000).toISOString(),
		created_at: started.toISOString(),
		agent: false,
		durationSec: 14,
	};
}

test.describe('/club data panels', () => {
	test('tip history and tips-today fill while the stage is still loading', async ({ page }) => {
		test.setTimeout(240_000);

		// The venue never arrives: bootstrap() stays pending for the whole test.
		await page.route('**/club/venue/club-venue.glb', () => new Promise(() => {}));

		await page.route('**/api/club/tips?**', (route) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({ tips: [tipRow(1, 1), tipRow(2, 2)] }),
			}),
		);
		await page.route('**/api/club/tips/stream', (route) =>
			route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: hello\ndata: {}\n\n' }),
		);
		await page.route('**/api/club/leaderboard*', (route) => {
			const window = new URL(route.request().url()).searchParams.get('window') || 'day';
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					window,
					rows: [
						{ dancer: '1', display_name: 'Dylan', total_atomics: '3000', tip_count: 3, agent_tip_count: 1, unpaid_atomics: '0' },
						{ dancer: '2', display_name: 'Nich', total_atomics: '0', tip_count: 0, agent_tip_count: 0, unpaid_atomics: '0' },
						{ dancer: '3', display_name: 'Boss Vernington', total_atomics: '0', tip_count: 0, agent_tip_count: 0, unpaid_atomics: '0' },
					],
				}),
			});
		});
		await page.route('**/api/club/presence', (route) =>
			route.fulfill({ status: 200, contentType: 'application/json', body: '{"count":1,"counted":true}' }),
		);

		await page.goto('/club?demo');

		const feed = page.locator('#club-tip-feed');
		await expect(feed.locator('.club-tip-row')).toHaveCount(2, { timeout: 180_000 });
		await expect(feed).toContainText('tipped Dylan');
		await expect(feed).not.toContainText('No tips yet');

		await expect(page.locator('#club-pole-stats-1')).toHaveText(/2 from people/);
		await expect(page.locator('#club-pole-stats-2')).toHaveText('No tips yet today');

		// Still loading: the stage never reported ready, so the panels above
		// filled without it.
		await expect(page.locator('#club-status')).not.toHaveAttribute('data-kind', 'ok');
	});
});
