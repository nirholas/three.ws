import assert from 'node:assert/strict';
import { it } from 'node:test';
import { KEY } from './fake-three-ws.mjs';
import { options, withExtension } from './setup.mjs';

const submit = async () => [202, { job_id: 'job_1', status: 'queued', eta_seconds: 40 }];

/** Counts the pixels of the red test model, and those on the edge of the picture. */
const redPixels = (page, png) =>
	page.evaluate(`(async () => {
		const image = new Image();
		image.src = 'data:image/png;base64,${png.toString('base64')}';
		await image.decode();
		const canvas = new OffscreenCanvas(image.width, image.height);
		const context = canvas.getContext('2d');
		context.drawImage(image, 0, 0);
		const { data } = context.getImageData(0, 0, image.width, image.height);
		const count = { all: 0, edge: 0 };
		for (let i = 0; i < data.length; i += 4) {
			if (data[i] < data[i + 1] + 40) continue;
			const [x, y] = [(i / 4) % image.width, Math.floor(i / 4 / image.width)];
			count.all++;
			if (x < 2 || y < 2 || x >= image.width - 2 || y >= image.height - 2) count.edge++;
		}
		return count;
	})()`);

it('connects a key, makes a model from a prompt and draws it', options, async () => {
	await withExtension({ submit, pollsUntilDone: 2 }, async ({ chrome, server }) => {
		const page = await chrome.openPage('popup.html', { reducedMotion: true });
		const connect = (key) =>
			page.evaluate(`document.getElementById('key-input').value = '${key}'; document.getElementById('key-form').requestSubmit()`);

		await connect('sk_live_wrongwrongwrong');
		await page.until(`document.getElementById('key-msg').textContent.includes('did not accept')`);
		assert.deepEqual(await page.evaluate(`chrome.storage.local.get('apiKey')`), {});

		await connect(KEY);
		await page.until(`!document.getElementById('forge-form').hidden`);
		assert.equal(await page.evaluate(`document.getElementById('account').textContent`), 'Signed in as Ada');

		await page.evaluate(`document.getElementById('prompt').value = 'a red box'; document.getElementById('forge-form').requestSubmit()`);
		await page.until(`document.querySelector('.job .remove')`);
		assert.equal(await page.evaluate(`chrome.action.getBadgeText({})`), '1');

		// The list is redrawn on each poll; the focused button must keep focus.
		await page.evaluate(`window.firstItem = document.querySelector('.job'); document.querySelector('.job .remove').focus()`);
		await page.until(`document.querySelector('.job')?.dataset.status === 'pending'`);
		await page.evaluate(`window.firstItem = document.querySelector('.job'); document.querySelector('.job .remove').focus()`);
		await page.until(`document.querySelector('.job') !== window.firstItem && document.querySelector('.job').dataset.status === 'pending'`);
		assert.equal(await page.evaluate(`document.activeElement === document.querySelector('.job .remove')`), true);

		await page.until(`document.querySelector('.job')?.dataset.status === 'done'`);
		assert.equal(await page.evaluate(`chrome.action.getBadgeText({})`), '');
		assert.equal(await page.evaluate(`document.querySelector('.job-actions a').href`), 'https://three.ws/cdn/model.glb');

		await page.evaluate(`document.querySelector('.job-actions button').click()`);
		await page.until(`document.querySelector('.viewer canvas') && !document.querySelector('.viewer').classList.contains('loading')`);
		assert.equal(await page.evaluate(`document.querySelector('.viewer-note').textContent`), '');
		await page.until(`document.querySelector('.viewer').getBoundingClientRect().bottom <= innerHeight`, { timeout: 5000 });
		const clip = await page.evaluate(
			`(() => { const r = document.querySelector('.viewer').getBoundingClientRect(); return { x: r.x, y: r.y + scrollY, width: r.width, height: r.height }; })()`,
		);
		const first = await page.screenshot(clip);
		const red = await redPixels(page, first);
		assert.ok(red.all > 5000, 'the model is drawn');
		assert.equal(red.edge, 0, 'the whole model is in view');
		await new Promise((resolve) => setTimeout(resolve, 700));
		assert.ok(first.equals(await page.screenshot(clip)), 'the model holds still with reduced motion');

		const submitted = server.requests.filter((r) => r.method === 'POST');
		assert.equal(submitted.length, 1);
		assert.deepEqual(submitted[0].body, { tier: 'draft', aspect_ratio: '1:1', prompt: 'a red box', path: 'image' });
		assert.deepEqual(chrome.errors, []);
	});
});
