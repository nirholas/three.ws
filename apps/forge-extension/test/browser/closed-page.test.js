// Closing or reopening the popup and the settings page around a submit.

import assert from 'node:assert/strict';
import { it } from 'node:test';
import { until } from './chrome.mjs';
import { KEY } from './fake-three-ws.mjs';
import { options, withExtension } from './setup.mjs';

const text = (id) => `document.getElementById('${id}').textContent`;
const hidden = (id) => `document.getElementById('${id}').hidden`;

/** A server whose submits wait for `answer(status, json)`. */
function heldSubmits() {
	const waiting = [];
	return {
		submit: () => new Promise((resolve) => waiting.push(resolve)),
		answer: async (...reply) => (await until(() => waiting.shift(), { what: 'a submit' }))(reply),
	};
}
const posts = (server) => server.requests.filter((r) => r.method === 'POST');
const jobIs = (status) => `chrome.storage.local.get('jobs').then(({ jobs }) => jobs?.[0]?.status === '${status}')`;

it('popup: a sent prompt is gone when the popup is reopened, and a refused one comes back', options, async () => {
	const { submit, answer } = heldSubmits();
	await withExtension({ submit }, async ({ chrome, server }) => {
		const settings = await chrome.openPage('options.html');
		await settings.evaluate(`chrome.storage.local.set({ apiKey: '${KEY}' })`);
		const openPopup = async () => {
			const page = await chrome.openPage('popup.html');
			await page.until(`!${hidden('forge-form')}`);
			return page;
		};
		const send = (page, prompt) =>
			page.evaluate(`(async () => {
				const box = document.getElementById('prompt');
				box.value = '${prompt}';
				box.dispatchEvent(new Event('input'));
				await chrome.storage.session.get('draftPrompt');
				document.getElementById('forge-form').requestSubmit();
			})()`);

		let popup = await openPopup();
		await send(popup, 'a red box');
		await until(() => posts(server).length === 1, { what: 'the submit' });
		await popup.close();
		await answer(202, { job_id: 'job_1', status: 'queued' });
		await settings.until(jobIs('done'));

		popup = await openPopup();
		await popup.until(`document.querySelector('.job')`);
		assert.equal(await popup.evaluate(`document.getElementById('prompt').value`), '');

		await send(popup, 'a blue box');
		await answer(402, { message: 'No credits left.' });
		await popup.until(`document.getElementById('prompt').value === 'a blue box'`);
		assert.deepEqual(await popup.evaluate(`chrome.storage.session.get('draftPrompt')`), { draftPrompt: 'a blue box' });
		assert.deepEqual(chrome.errors, []);
	});
});

it('settings: shows a new image at once, sends it only once and saves the preferences', options, async () => {
	const { submit, answer } = heldSubmits();
	await withExtension({ submit }, async ({ chrome, server }) => {
		const other = await chrome.openPage('popup.html');
		const rightClick = (pendingImage) => other.evaluate(`chrome.storage.local.set({ pendingImage: ${JSON.stringify(pendingImage)} })`);
		const image = (name) => ({ imageUrl: `https://img.example.com/${name}.jpg`, pageUrl: 'https://example.com/', problem: null });
		const shows = (name) => `!${hidden('pending-card')} && document.getElementById('pending-img').src.endsWith('/${name}.jpg')`;
		const go = `document.getElementById('pending-go')`;
		const stored = () => other.evaluate(`chrome.storage.local.get('pendingImage')`);

		let page = await chrome.openPage('options.html');
		await page.until(`document.activeElement.id === 'key-input'`);
		assert.equal(await page.evaluate(hidden('pending-card')), true);
		await rightClick({ imageUrl: null, pageUrl: null, problem: 'That link cannot be sent.' });
		await page.until(`!${hidden('pending-card')} && ${text('pending-text')} === 'That link cannot be sent.'`);
		assert.equal(await page.evaluate(`${go}.hidden`), true);
		await rightClick(image('one'));
		await page.until(`${shows('one')} && !${go}.hidden && ${go}.disabled`);
		assert.match(await page.evaluate(text('pending-text')), /Connect your account/);

		await page.evaluate(`document.getElementById('key-input').value = '${KEY}'; document.getElementById('key-form').requestSubmit()`);
		await page.until(`!${go}.disabled`);
		await page.evaluate(`${go}.click()`);
		await answer(402, { message: 'No credits left.' });
		await page.until(`${text('pending-msg')} === 'No credits left.' && !${go}.disabled`);
		assert.equal((await stored()).pendingImage.imageUrl, image('one').imageUrl);

		await page.evaluate(`${go}.click()`);
		await until(() => posts(server).length === 2, { what: 'the second submit' });
		await page.close();
		await answer(202, { job_id: 'job_1', status: 'queued' });
		await other.until(jobIs('done'));
		assert.deepEqual(await stored(), {});
		page = await chrome.openPage('options.html');
		await page.until(`!${hidden('connected')}`);
		assert.equal(await page.evaluate(hidden('pending-card')), true);

		// A second image after a finished one gets a working card again.
		await rightClick(image('two'));
		await page.until(`${shows('two')} && !${go}.disabled`);
		await page.evaluate(`${go}.click()`);
		await answer(202, { job_id: 'job_2', status: 'queued' });
		await page.until(`${text('pending-msg')}.startsWith('Started')`);
		await rightClick(image('three'));
		await page.until(`${shows('three')} && !${go}.hidden && !${go}.disabled && ${text('pending-msg')} === ''`);
		assert.deepEqual(posts(server).map((r) => r.body.image_urls[0]), ['one', 'one', 'two'].map((name) => image(name).imageUrl));

		await page.evaluate(`document.getElementById('notify').click()`);
		await page.until(`chrome.storage.sync.get('settings').then(({ settings }) => settings?.notify === false)`);
		await page.evaluate(`{ const tier = document.getElementById('tier'); tier.value = 'high'; tier.dispatchEvent(new Event('change')); }`);
		await page.until(`chrome.storage.sync.get('settings').then(({ settings }) => settings.tier === 'high' && settings.notify === false)`);
		assert.deepEqual(chrome.errors, []);
	});
});
