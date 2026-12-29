import assert from 'node:assert/strict';
import { it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { until } from './chrome.mjs';
import { KEY } from './fake-three-ws.mjs';
import { options, withExtension } from './setup.mjs';

// Chrome stops an idle service worker after 30 seconds, even with a request open.
// Two things prevent a lost job: the keep-alive timer and the 30 s alarm. This test
// passes with either one; test/background.test.js covers the timer on its own.
it('finishes a job whose submit takes 40 seconds to answer, with every page closed', options, async () => {
	const submit = async () => {
		await sleep(40_000);
		return [202, { job_id: 'job_1', status: 'queued' }];
	};
	await withExtension({ submit }, async ({ chrome, server }) => {
		const page = await chrome.openPage('options.html');
		await page.evaluate(`chrome.storage.local.set({ apiKey: '${KEY}' })`);
		await page.evaluate(`void chrome.runtime.sendMessage({ type: 'forge', prompt: 'a red box' })`);
		await until(() => server.requests.some((r) => r.method === 'POST'), { what: 'the submit' });
		await page.close();

		await until(() => server.requests.some((r) => r.path === '/api/forge?job=job_1'), { timeout: 90_000, what: 'a poll' });
		const later = await chrome.openPage('options.html');
		await later.until(`chrome.storage.local.get('jobs').then(({ jobs }) => jobs[0].status === 'done')`);
	});
});
