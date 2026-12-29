// AvatarCreator: which callbacks run when the modal closes.
// =========================================================
// Runs against a jsdom document. jsdom does not load the iframe, so the studio
// is played by a `message` event from its origin.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { AvatarCreator } from '../src/creator.js';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'https://site.example/' });
Object.assign(globalThis, { window, document: window.document });

let calls;
let creator;

beforeEach(async () => {
	calls = [];
	creator = new AvatarCreator({
		studioUrl: 'https://studio.example/index.html',
		onExport: (blob) => calls.push(['export', blob.size]),
		onClose: () => calls.push(['close']),
	});
	await creator.open();
});

function studioExports() {
	const data = { source: 'characterstudio', type: 'export', glb: new ArrayBuffer(4) };
	window.dispatchEvent(new window.MessageEvent('message', { data, origin: 'https://studio.example' }));
}

test('an export closes the modal without calling onClose', () => {
	studioExports();
	assert.deepEqual(calls, [['export', 4]]);
	assert.equal(document.querySelector('iframe'), null);

	creator.dispose();
	assert.deepEqual(calls, [['export', 4]]);
});

test('onClose stays quiet when onExport itself calls close()', () => {
	creator.onExport = () => {
		calls.push(['export']);
		creator.close();
	};
	studioExports();
	assert.deepEqual(calls, [['export']]);
});

// Opens an Avaturn session and exports from it. The download of the GLB stays
// pending until the returned function is called.
async function avaturnExports(t) {
	creator._teardown();
	creator.avaturnSessionUrl = 'https://avaturn.example/session';
	await creator.open();
	let respond;
	t.mock.method(globalThis, 'fetch', () => new Promise((resolve) => { respond = resolve; }));
	const data = { source: 'avaturn', eventName: 'export', data: { url: 'https://avaturn.example/a.glb' } };
	window.dispatchEvent(new window.MessageEvent('message', { data, origin: 'https://avaturn.example' }));
	return async () => {
		respond(new Response(new ArrayBuffer(4)));
		await new Promise((resolve) => setTimeout(resolve, 20));
	};
}

test('an Avaturn export runs only onExport once the download is done', async (t) => {
	const finishDownload = await avaturnExports(t);
	assert.deepEqual(calls, []);
	await finishDownload();
	assert.deepEqual(calls, [['export', 4]]);
	assert.equal(document.querySelector('iframe'), null);
});

test('closing during the Avaturn download runs only onClose', async (t) => {
	const finishDownload = await avaturnExports(t);
	creator.close();
	await finishDownload();
	assert.deepEqual(calls, [['close']]);
});

test('an earlier Avaturn download leaves a reopened modal alone', async (t) => {
	const finishDownload = await avaturnExports(t);
	creator.close();
	await creator.open();
	await finishDownload();
	assert.deepEqual(calls, [['close']]);
	assert.ok(document.querySelector('iframe'));
	creator.close();
});

test('closing without an export calls onClose once', () => {
	document.querySelector('button[aria-label="Close"]').click();
	creator.close();
	assert.deepEqual(calls, [['close']]);
	assert.equal(document.querySelector('iframe'), null);
});
