// @vitest-environment jsdom
// The /walk Talk panel (src/walk-voice-walk.js) and the site's shared corner
// stack (public/corner-stack.js), which renders above every page layer.
// Regression (2026-12-19, live Grok proof on /temporary at 900x640): the
// language switcher and the "Getting started" pill sat on top of the open
// panel and covered Grok's latest reply. The panel holds the stack's modal
// flag while it is open, and gives it back only if it was the one to set it.
// Same proof: Grok's reply streams into its log line after the line is added,
// and the log stayed scrolled to where the empty line was, so the newest reply
// was cut off at the bottom of the panel.
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../src/voice/grok-realtime.js', () => ({
	GrokRealtime: class FakeGrok extends EventTarget {
		constructor(opts) {
			super();
			this.microphone = opts.microphone;
			FakeGrok.last = this;
		}
		async connect() {}
		injectContext() {
			return true;
		}
		reportEvent() {
			return true;
		}
		sendText() {
			return true;
		}
		close() {}
	},
}));

globalThis.requestAnimationFrame ??= (cb) => setTimeout(() => cb(0), 0);

const { mountWalkTalk } = await import('../src/walk-voice-walk.js');

const deps = {
	startWalk: async () => ({ place: null, target: { x: 0, z: 0 }, path_m: 0, eta_s: 0, done: Promise.resolve({ distance_m: 0 }) }),
	stopWalking: () => false,
	listPlaces: () => [],
	position: () => ({ x: 0, z: 0 }),
	worldName: () => 'park',
};

function mount() {
	document.body.innerHTML = '<div class="walk-actions"><button>Avatar</button></div>';
	document.body.className = '';
	mountWalkTalk(deps);
	return { button: document.getElementById('walk-talk-btn'), panel: document.getElementById('walk-talk-panel') };
}

describe('walk Talk panel and the corner stack', () => {
	beforeEach(() => {
		document.head.innerHTML = '';
	});

	it('hides the corner stack while the panel is open and brings it back on close', () => {
		const { button, panel } = mount();
		expect(document.body.classList.contains('tws-modal-open')).toBe(false);
		button.click();
		expect(panel.hidden).toBe(false);
		expect(document.body.classList.contains('tws-modal-open')).toBe(true);
		panel.querySelector('.walk-talk-x').click();
		expect(panel.hidden).toBe(true);
		expect(document.body.classList.contains('tws-modal-open')).toBe(false);
	});

	it('leaves the flag alone when another dialog already holds it', () => {
		const { button, panel } = mount();
		document.body.classList.add('tws-modal-open');
		button.click();
		button.click();
		expect(panel.hidden).toBe(true);
		expect(document.body.classList.contains('tws-modal-open')).toBe(true);
	});

	it('keeps the newest reply in view while it streams in, unless the visitor scrolled up', async () => {
		const { button, panel } = mount();
		button.click();
		const log = panel.querySelector('.walk-talk-log');
		let height = 300;
		let top = 0;
		Object.defineProperty(log, 'scrollHeight', { configurable: true, get: () => height });
		Object.defineProperty(log, 'clientHeight', { configurable: true, get: () => 200 });
		Object.defineProperty(log, 'scrollTop', { configurable: true, get: () => top, set: (v) => (top = v) });
		panel.querySelector('#walk-talk-input').value = 'walk to the far benches';
		panel.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
		await vi.waitFor(() => expect(panel.querySelector('#walk-talk-input').value).toBe(''));
		const { GrokRealtime } = await import('../src/voice/grok-realtime.js');
		const g = GrokRealtime.last;
		const say = (detail) => g.dispatchEvent(Object.assign(new Event('transcript'), { detail }));
		say({ role: 'assistant', text: "We've", delta: true, final: false });
		expect(top).toBe(300);
		height = 360;
		say({ role: 'assistant', text: ' arrived at the far benches.', delta: true, final: false });
		expect(top).toBe(360);
		// The visitor scrolls up to reread: the stream no longer pulls them down.
		top = 0;
		height = 420;
		say({ role: 'assistant', text: ' Want to sit?', delta: true, final: true });
		expect(top).toBe(0);
	});
});

