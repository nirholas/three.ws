// The service worker, run in Node with a small stand-in for the chrome API.

import assert from 'node:assert/strict';
import { afterEach, it } from 'node:test';

const KEY = 'sk_test_synthetic0000worker';
const GLB = 'https://three.ws/cdn/model.glb';
const realFetch = globalThis.fetch;
let loads = 0;

function event() {
	const listeners = [];
	return { addListener: (fn) => listeners.push(fn), fire: (...args) => Promise.all(listeners.map((fn) => fn(...args))) };
}

/** Load a new copy of the worker, as Chrome does after stopping the old one. */
async function loadWorker({ local = {}, sync = {}, fetch, hooks = {} }) {
	const stored = { apiKey: KEY, ...local };
	const alarms = new Set();
	const log = { badge: '', notifications: [], menus: [], tabs: [], optionsOpened: 0, apiCalls: 0, alarmClears: 0 };
	const area = (data) => ({
		get: async (keys) => structuredClone(Object.fromEntries([].concat(keys).filter((k) => k in data).map((k) => [k, data[k]]))),
		set: async (values) => void Object.assign(data, structuredClone(values)),
	});
	const chrome = {
		storage: { local: area(stored), sync: area(sync) },
		action: { setBadgeBackgroundColor: async () => {}, setBadgeText: async ({ text }) => void (log.badge = text) },
		alarms: {
			create: async (name) => void alarms.add(name),
			clear: async (name) => {
				alarms.delete(name);
				await hooks.onAlarmClear?.();
				log.alarmClears++;
			},
			onAlarm: event(),
		},
		notifications: {
			create: async (id, options) => void log.notifications.push({ id, ...options }),
			clear: async () => {},
			onClicked: event(),
		},
		contextMenus: { removeAll: (done) => done(), create: (item) => void log.menus.push(item), onClicked: event() },
		tabs: { create: ({ url }) => log.tabs.push(url) },
		runtime: {
			id: 'test',
			openOptionsPage: () => log.optionsOpened++,
			getPlatformInfo: async () => void log.apiCalls++,
			onMessage: event(),
			onInstalled: event(),
			onStartup: event(),
		},
	};
	globalThis.chrome = chrome;
	globalThis.fetch = fetch;
	await import(`../src/background.js?load=${++loads}`);
	const send = (message) => new Promise((resolve) => chrome.runtime.onMessage.fire(message, { id: 'test' }, resolve));
	return { chrome, stored, alarms, log, send };
}

const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
const queued = reply(202, { job_id: 'job_1', status: 'queued' });
const done = reply(200, { status: 'done', glb_url: GLB });

async function until(check) {
	for (let i = 0; i < 200; i++) {
		if (check()) return;
		await new Promise((resolve) => setImmediate(resolve));
	}
	assert.fail(`never became true: ${check}`);
}

/** The poll loop clears its alarm as the last thing it does. */
const idle = (w) => until(() => w.log.alarmClears && !w.alarms.size);

afterEach(() => {
	globalThis.fetch = realFetch;
	delete globalThis.chrome;
});

it('takes a prompt from submit to a finished model', async () => {
	const w = await loadWorker({ fetch: async (url, init) => (init?.method === 'POST' ? queued : done) });
	const { job } = await w.send({ type: 'forge', prompt: 'a brass telescope', tier: 'high' });
	assert.equal(job.status, 'pending');
	assert.equal(job.tier, 'high');
	await idle(w);
	assert.equal(w.stored.jobs[0].status, 'done');
	assert.equal(w.stored.jobs[0].glbUrl, GLB);
	assert.equal(w.log.badge, '');
	assert.equal(w.log.notifications.at(-1).title, 'Your 3D model is ready');
	await w.chrome.notifications.onClicked.fire(`forge:${job.id}`);
	assert.deepEqual(w.log.tabs, [`https://three.ws/viewer?src=${encodeURIComponent(GLB)}`]);
});

it('sends a right-clicked image and keeps only the host of its page', async () => {
	let body;
	const w = await loadWorker({
		fetch: async (url, init) => {
			if (init?.method !== 'POST') return done;
			body = JSON.parse(init.body);
			return queued;
		},
	});
	await w.chrome.contextMenus.onClicked.fire({
		menuItemId: 'forge-image',
		srcUrl: 'https://img.example.com/cat.jpg',
		pageUrl: 'https://www.example.com/private/page?q=1',
	});
	assert.deepEqual(body.image_urls, ['https://img.example.com/cat.jpg']);
	assert.equal(w.stored.jobs[0].pageHost, 'example.com');
	assert.doesNotMatch(JSON.stringify(w.stored), /private\/page/);
	await idle(w);
});

it('keeps a right-click made without a key for the settings page', async () => {
	const w = await loadWorker({ local: { apiKey: undefined }, fetch: () => assert.fail('no request expected') });
	const srcUrl = 'https://img.example.com/cat.jpg';
	await w.chrome.contextMenus.onClicked.fire({ menuItemId: 'forge-image', srcUrl, pageUrl: 'https://example.com/a' });
	assert.deepEqual(w.stored.pendingImage, { imageUrl: srcUrl, pageUrl: 'https://example.com/', problem: null });
	assert.equal(w.log.optionsOpened, 1);
});

for (const [name, srcUrl] of [
	['a data: image', `data:image/png;base64,${'A'.repeat(1_000_000)}`],
	['a very long link', `https://example.com/${'A'.repeat(1_000_000)}`],
	['a link with a login', 'https://user:AAAA@example.com/a.png'],
]) it(`does not store ${name}, with or without a key`, async () => {
	for (const apiKey of [KEY, undefined]) {
		const w = await loadWorker({ local: { apiKey }, fetch: () => assert.fail('no request expected') });
		await w.chrome.contextMenus.onClicked.fire({ menuItemId: 'forge-image', srcUrl, pageUrl: 'https://example.com/' });
		assert.doesNotMatch(JSON.stringify(w.stored), /AAAA/);
		if (apiKey) assert.equal(w.stored.jobs[0].errorCode, 'invalid_image_url');
		else assert.ok(w.stored.pendingImage.problem && w.stored.pendingImage.imageUrl === null);
	}
});

it('calls an extension API while a submit is unanswered, so Chrome keeps the worker', async (t) => {
	t.mock.timers.enable({ apis: ['setInterval'] });
	let answer;
	const w = await loadWorker({
		fetch: async (url, init) => (init?.method === 'POST' ? new Promise((resolve) => (answer = resolve)) : done),
	});
	const sent = w.send({ type: 'forge', prompt: 'a chair' });
	await until(() => answer);
	t.mock.timers.tick(60_000);
	assert.equal(w.log.apiCalls, 3);
	assert.equal(w.alarms.size, 1);
	answer(queued);
	await sent;
	t.mock.timers.tick(60_000);
	assert.equal(w.log.apiCalls, 3);
	await idle(w);
});

it('reports a submit that died with the old worker as soon as the alarm fires', async () => {
	const jobs = [{ id: 'a', status: 'submitting', createdAt: Date.now() }];
	const w = await loadWorker({ local: { jobs }, fetch: () => assert.fail('no request expected') });
	await w.chrome.alarms.onAlarm.fire({ name: 'forge-poll' });
	assert.equal(w.stored.jobs[0].errorCode, 'interrupted');
	assert.match(w.stored.jobs[0].error, /may still be building/);
	await idle(w);
});

it('leaves a submit alone while this worker still waits for it', async () => {
	let answer;
	const w = await loadWorker({
		fetch: async (url, init) => (init?.method === 'POST' ? new Promise((resolve) => (answer = resolve)) : done),
	});
	const sent = w.send({ type: 'forge', prompt: 'a chair' });
	await until(() => answer);
	await w.send({ type: 'wake' });
	assert.equal(w.stored.jobs[0].status, 'submitting');
	answer(queued);
	await sent;
	await idle(w);
	assert.equal(w.stored.jobs[0].status, 'done');
});

it('polls a job that starts just as the poll loop is ending', async () => {
	let second;
	const hooks = {
		onAlarmClear: async () => {
			if (second) return;
			second = w.send({ type: 'forge', prompt: 'the second model' });
			await second;
		},
	};
	const w = await loadWorker({ hooks, fetch: async (url, init) => (init?.method === 'POST' ? queued : done) });
	await w.send({ type: 'forge', prompt: 'the first model' });
	await until(() => w.log.alarmClears === 2);
	assert.deepEqual(w.stored.jobs.map((j) => j.status), ['done', 'done']);
});

it('says nothing about a job removed while its status was being read', async () => {
	let answerPoll;
	const w = await loadWorker({
		fetch: async (url, init) => (init?.method === 'POST' ? queued : new Promise((resolve) => (answerPoll = resolve))),
	});
	const { job } = await w.send({ type: 'forge', prompt: 'a chair' });
	await until(() => answerPoll);
	await w.send({ type: 'remove', id: job.id });
	answerPoll(done);
	await idle(w);
	assert.deepEqual(w.log.notifications, []);
});

it('counts only the jobs it keeps on the badge', async () => {
	const jobs = Array.from({ length: 20 }, (_, i) => ({ id: `old${i}`, status: 'submitting', createdAt: Date.now() }));
	let badge;
	const w = await loadWorker({
		local: { jobs },
		fetch: async () => {
			badge = w.log.badge;
			return reply(400, {});
		},
	});
	await w.send({ type: 'forge', prompt: 'one more' });
	assert.equal(w.stored.jobs.length, 20);
	assert.equal(badge, '20');
});

it('retries a failed job as a new one', async () => {
	const jobs = [{ id: 'a', status: 'failed', source: 'prompt', prompt: 'a chair', tier: 'standard' }];
	const w = await loadWorker({ local: { jobs }, fetch: async () => reply(402, { message: 'No credits left.' }) });
	const { job } = await w.send({ type: 'retry', id: 'a' });
	assert.equal(w.stored.jobs.length, 1);
	assert.notEqual(job.id, 'a');
	assert.equal(job.tier, 'standard');
	assert.equal(job.error, 'No credits left.');
});

it('adds the right-click item and opens the settings page on install', async () => {
	const w = await loadWorker({ local: { apiKey: undefined }, fetch: () => assert.fail('no request expected') });
	await w.chrome.runtime.onInstalled.fire({ reason: 'install' });
	assert.deepEqual(w.log.menus.map(({ id, contexts }) => ({ id, contexts })), [{ id: 'forge-image', contexts: ['image'] }]);
	assert.equal(w.log.optionsOpened, 1);
	await idle(w);
});

it('uses the saved quality and stays silent when notifications are off', async () => {
	const w = await loadWorker({
		sync: { settings: { tier: 'high', notify: false } },
		fetch: async (url, init) => (init?.method === 'POST' ? queued : done),
	});
	await w.chrome.contextMenus.onClicked.fire({ menuItemId: 'forge-image', srcUrl: 'https://img.example.com/cat.jpg' });
	await idle(w);
	assert.equal(w.stored.jobs[0].status, 'done');
	assert.equal(w.stored.jobs[0].tier, 'high');
	assert.deepEqual(w.log.notifications, []);
});

it('stops watching a job after 20 minutes, not before', async () => {
	const minutesAgo = (n) => Date.now() - n * 60_000;
	const jobs = [
		{ id: 'new', status: 'pending', jobId: 'j1', createdAt: minutesAgo(19) },
		{ id: 'old', status: 'pending', jobId: 'j2', createdAt: minutesAgo(21) },
	];
	const w = await loadWorker({ local: { jobs }, fetch: async () => done });
	await w.send({ type: 'wake' });
	await idle(w);
	assert.deepEqual(w.stored.jobs.map((j) => [j.id, j.status, j.errorCode]), [['new', 'done', undefined], ['old', 'failed', 'timeout']]);
});

it('clears only finished jobs', async () => {
	const jobs = ['submitting', 'pending', 'done', 'failed'].map((status) => ({ id: status, status, createdAt: Date.now() }));
	const w = await loadWorker({ local: { jobs }, fetch: () => assert.fail('no request expected') });
	await w.send({ type: 'clear-finished' });
	assert.deepEqual(w.stored.jobs.map((j) => j.id), ['submitting', 'pending']);
});

it('retries an image job with the same image', async () => {
	const imageUrl = 'https://img.example.com/cat.jpg';
	const jobs = [{ id: 'a', status: 'failed', source: 'image', prompt: null, imageUrl, pageHost: 'example.com', tier: 'draft' }];
	let body;
	const w = await loadWorker({
		local: { jobs },
		fetch: async (url, init) => {
			body = JSON.parse(init.body);
			return reply(400, {});
		},
	});
	const { job } = await w.send({ type: 'retry', id: 'a' });
	assert.deepEqual(body.image_urls, [imageUrl]);
	assert.equal(job.pageHost, 'example.com');
});

it('ignores messages from other senders', async () => {
	const jobs = [{ id: 'a', status: 'done' }];
	const w = await loadWorker({ local: { jobs }, fetch: () => assert.fail('no request expected') });
	const handled = await w.chrome.runtime.onMessage.fire({ type: 'remove', id: 'a' }, { id: 'another-extension' }, () => assert.fail('no answer expected'));
	assert.deepEqual(handled, [false]);
	assert.equal(w.stored.jobs.length, 1);
});

it('keeps the alarm while another submit is unanswered', async () => {
	let answer;
	const w = await loadWorker({
		local: { jobs: [{ id: 'a', status: 'pending', jobId: 'j1', createdAt: Date.now() }] },
		fetch: async (url, init) => (init?.method === 'POST' ? new Promise((resolve) => (answer = resolve)) : done),
	});
	const sent = w.send({ type: 'forge', prompt: 'a chair' });
	await until(() => answer);
	await w.send({ type: 'wake' });
	await until(() => w.stored.jobs[1].status === 'done');
	await new Promise((resolve) => setTimeout(resolve, 20));
	assert.equal(w.alarms.size, 1);
	answer(queued);
	await sent;
	await idle(w);
});
