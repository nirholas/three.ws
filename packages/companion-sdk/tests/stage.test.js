import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createCompanionStage, holdMsFor } from '../src/stage.js';
import { fakeDocument } from './fake-dom.js';

const HOME = 'https://three.ws/avatars/michelle.glb';
const GLOBALS = ['window', 'customElements', 'Audio', 'fetch', 'SpeechSynthesisUtterance'];
let original;
let opened;
let spoken;
let clips;
let urls;
let doc;

beforeEach(() => {
	original = GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
	original.push(['create', URL.createObjectURL], ['revoke', URL.revokeObjectURL]);
	opened = [];
	spoken = [];
	clips = [];
	urls = new Set();
	doc = fakeDocument();
	const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
	define('window', {
		open: (...args) => opened.push(args),
		speechSynthesis: { speak: (u) => spoken.push(u.text), cancel() {} },
	});
	define('customElements', { get: () => true });
	define('SpeechSynthesisUtterance', class { constructor(text) { this.text = text; } });
	define('Audio', class {
		constructor(url) {
			this.url = url;
			this.playing = false;
			this.listeners = {};
			clips.push(this);
		}

		async play() { this.playing = true; }

		pause() { this.playing = false; }

		addEventListener(name, listener) { this.listeners[name] = listener; }
	});
	define('fetch', async () => new Response('mp3'));
	URL.createObjectURL = () => {
		const url = `blob:${urls.size + clips.length}`;
		urls.add(url);
		return url;
	};
	URL.revokeObjectURL = (url) => urls.delete(url);
	mock.timers.enable({ apis: ['setTimeout'] });
});

afterEach(() => {
	mock.timers.reset();
	for (const [name, value] of original) {
		if (name === 'create') URL.createObjectURL = value;
		else if (name === 'revoke') URL.revokeObjectURL = value;
		else if (value) Object.defineProperty(globalThis, name, value);
		else delete globalThis[name];
	}
});

// Lets pending promises run; timers only move when a test moves them.
const settle = async () => {
	for (let i = 0; i < 5; i += 1) await new Promise((resolve) => { setImmediate(resolve); });
};
const pass = async (ms) => {
	mock.timers.tick(ms);
	await settle();
};

function build(options = {}) {
	const stage = createCompanionStage({ document: doc, ...options });
	const [bubble, body] = stage.element.children;
	return {
		stage,
		bubble,
		text: () => bubble.children[1]?.textContent,
		button: (label) => bubble.find((n) => n.tag === 'button' && n.textContent === label),
		visible: () => stage.element.dataset.visible === '1' && !bubble.hidden,
		avatar: () => body.getAttribute('src'),
	};
}

describe('createCompanionStage', () => {
	it('goes on to the next delivery after one is dismissed', async () => {
		const { stage, text, button, visible } = build();
		stage.deliver({ spoken_line: 'one' }).deliver({ spoken_line: 'two' });
		await settle();
		assert.equal(text(), 'one');
		button('Got it').click();
		await settle();
		assert.equal(visible(), false);
		await pass(700);
		assert.equal(text(), 'two');
		assert.equal(visible(), true);
	});

	it('holds a line for its reading time, then moves on by itself', async () => {
		const { stage, text, visible } = build({ voice: false });
		stage.deliver({ spoken_line: 'one' }).deliver({ spoken_line: 'two' });
		await settle();
		await pass(holdMsFor('one') - 1);
		assert.equal(visible(), true);
		await pass(1);
		assert.equal(visible(), false);
		await pass(700);
		assert.equal(text(), 'two');
	});

	it('stays silent when dismissed before the speech arrives', async () => {
		let answer;
		globalThis.fetch = () => new Promise((resolve) => { answer = resolve; });
		const { stage, button } = build();
		stage.deliver({ spoken_line: 'one' });
		await settle();
		button('Got it').click();
		answer(new Response('mp3'));
		await settle();
		assert.equal(clips.length, 0);
		assert.deepEqual(spoken, []);
	});

	it('uses the browser voice when hosted speech fails or never answers', async () => {
		globalThis.fetch = async () => new Response('', { status: 500 });
		build().stage.deliver({ spoken_line: 'one' });
		await settle();
		assert.deepEqual(spoken, ['one']);

		globalThis.fetch = (url, { signal }) => new Promise((resolve, reject) => {
			signal.addEventListener('abort', () => reject(signal.reason));
		});
		build().stage.deliver({ spoken_line: 'two' });
		await settle();
		await pass(15_000);
		assert.deepEqual(spoken, ['one', 'two']);
	});

	it('stops the clip and releases it', async () => {
		const { stage } = build();
		stage.deliver({ spoken_line: 'one' });
		await settle();
		assert.equal(clips[0].playing, true);
		assert.equal(urls.size, 1);
		stage.hide();
		assert.equal(clips[0].playing, false);
		assert.equal(urls.size, 0);
	});

	it('lets a clip finish that is longer than the reading time, up to a minute', async () => {
		const { stage, visible, text } = build();
		stage.deliver({ spoken_line: 'one' }).deliver({ spoken_line: 'two' });
		await settle();
		await pass(30_000);
		assert.equal(visible(), true);
		assert.equal(clips[0].playing, true);
		clips[0].listeners.ended();
		await settle();
		assert.equal(visible(), false);
		await pass(700);
		assert.equal(text(), 'two');
		await pass(59_999);
		assert.equal(visible(), true);
		await pass(1);
		assert.equal(visible(), false);
	});

	it('shows a short clip for the whole reading time', async () => {
		const { stage, visible } = build();
		stage.deliver({ spoken_line: 'one' });
		await settle();
		clips[0].listeners.ended();
		await settle();
		await pass(holdMsFor('one') - 1);
		assert.equal(visible(), true);
		await pass(1);
		assert.equal(visible(), false);
	});

	it('goes on after a delivery it cannot show', async (t) => {
		const logged = mock.method(console, 'error', () => {});
		t.after(() => logged.mock.restore());
		const { stage, text, visible } = build({ voice: false });
		stage.deliver({ spoken_line: Object.create(null) }).deliver({ spoken_line: 'two' });
		await settle();
		await pass(700);
		assert.equal(text(), 'two');
		assert.equal(visible(), true);
		assert.equal(logged.mock.callCount(), 1);
	});

	it('keeps a delivery on screen that arrives while the last one fades', async () => {
		const { stage, visible, text } = build({ voice: false });
		stage.deliver({ spoken_line: 'one' });
		await settle();
		stage.hide();
		await settle();
		stage.deliver({ spoken_line: 'two' });
		await pass(1000);
		assert.equal(text(), 'two');
		assert.equal(visible(), true);
	});

	it('goes back to the default avatar after a sender\'s own', async () => {
		const { stage, avatar } = build({ voice: false });
		assert.equal(avatar(), HOME);
		stage.deliver({ spoken_line: 'one', avatar_glb_url: 'https://example.test/sarah.glb' });
		await settle();
		assert.equal(avatar(), 'https://example.test/sarah.glb');
		stage.hide();
		await pass(400);
		assert.equal(avatar(), HOME);
	});

	it('offers Open for web links only', async () => {
		const bad = ['javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '/relative', null];
		for (const url of bad) {
			const { stage, button } = build({ voice: false });
			stage.deliver({ spoken_line: 'x', url });
			await settle();
			assert.equal(button('Open'), null, String(url));
		}
		const { stage, button } = build({ voice: false });
		stage.deliver({ spoken_line: 'x', url: 'https://example.test/a' });
		await settle();
		button('Open').click();
		assert.deepEqual(opened, [['https://example.test/a', '_blank', 'noopener']]);
	});

	it('honours voice, corner and onOpen', async () => {
		const requests = [];
		globalThis.fetch = async (url, init) => {
			requests.push([url, init.credentials]);
			return new Response('mp3');
		};
		const seen = [];
		const { stage, button } = build({ voice: false, corner: 'top-left', onOpen: (d) => seen.push(d.id) });
		assert.equal(stage.element.dataset.corner, 'top-left');
		stage.deliver({ id: 'e1', spoken_line: 'x', url: 'https://example.test/a' });
		await settle();
		button('Open').click();
		assert.deepEqual([seen, opened, requests, spoken], [['e1'], [], [], []]);
		build().stage.deliver({ spoken_line: 'x' });
		await settle();
		assert.deepEqual(requests, [['https://three.ws/api/tts/speak', 'include']]);
	});

	it('marks a delivery when it is performed, not when it is queued', async () => {
		const marked = [];
		let send;
		let stops = 0;
		const client = {
			stream: ({ onDelivery }) => {
				send = onDelivery;
				return () => { stops += 1; };
			},
			markDelivered: async (id) => { marked.push(id); },
		};
		const { stage } = build({ client, voice: false });
		stage.listen().listen();
		assert.equal(stops, 1);
		send({ id: 'e1', spoken_line: 'one' });
		send({ id: 'e2', spoken_line: 'two' });
		await settle();
		assert.deepEqual(marked, ['e1']);
		stage.hide();
		await settle();
		await pass(700);
		assert.deepEqual(marked, ['e1', 'e2']);
	});

	it('performs nothing after destroy', async () => {
		const { stage, text } = build();
		stage.deliver({ spoken_line: 'one' }).deliver({ spoken_line: 'two' });
		await settle();
		stage.destroy();
		await settle();
		await pass(60_000);
		stage.deliver({ spoken_line: 'three' });
		await settle();
		assert.equal(text(), 'one');
		assert.equal(clips[0].playing, false);
		assert.equal(stage.element.removed, true);
	});

	it('opens no stream after destroy', () => {
		let streams = 0;
		const { stage } = build({ client: { stream() { streams += 1; return () => {}; } } });
		stage.destroy();
		assert.equal(stage.listen(), stage);
		assert.equal(streams, 0);
	});

	it('refuses a delivery that is not an object', () => {
		assert.throws(() => build().stage.deliver(null), TypeError);
	});
});
