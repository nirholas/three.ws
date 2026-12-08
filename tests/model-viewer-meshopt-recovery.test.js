// @vitest-environment jsdom
//
// model-viewer starts fetching the meshopt decoder the moment
// `meshoptDecoderLocation` is set and keeps that one promise for the life of
// the page (CachingGLTFLoader.setMeshoptDecoderLocation, model-viewer 4.4.0).
// Measured on /forge on 2026-12-08: when the connection drops while a job is
// waiting, that fetch fails, the page logs an unhandled rejection (a bare
// "Event"), and every compressed model after it fails on the same rejected
// promise until a reload, including the finished model once the network is
// back. Both places that set the location (src/shared/model-viewer-loader.js
// and the classic shim public/model-viewer-meshopt.js) must recover.

import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { installMeshoptRecovery } from '../src/shared/model-viewer-loader.js';

const SHIM = fs.readFileSync(path.resolve(__dirname, '../public/model-viewer-meshopt.js'), 'utf8');

function makeWindow() {
	const dom = new JSDOM('<!doctype html><head></head><body></body>', {
		url: 'https://three.ws/forge',
		runScripts: 'outside-only',
		pretendToBeVisual: true,
	});
	const win = dom.window;
	const set = [];
	class FakeModelViewer extends win.HTMLElement {
		static get meshoptDecoderLocation() {
			return set[set.length - 1];
		}
		static set meshoptDecoderLocation(v) {
			set.push(v);
		}
	}
	win.customElements.define('model-viewer', FakeModelViewer);
	return { dom, win, set };
}

function failDecoderScript(win, src = '/vendor/meshopt_decoder.js') {
	const s = win.document.createElement('script');
	s.src = src;
	win.document.head.appendChild(s);
	s.dispatchEvent(new win.Event('error'));
	return s;
}

function rejectionFrom(win, reason) {
	const e = new win.Event('unhandledrejection', { cancelable: true });
	Object.defineProperty(e, 'reason', { value: reason });
	win.dispatchEvent(e);
	return e;
}

function setOnline(win, online) {
	Object.defineProperty(win.navigator, 'onLine', { configurable: true, get: () => online });
}

const installers = {
	'src/shared/model-viewer-loader.js': (win) => installMeshoptRecovery(win),
	'public/model-viewer-meshopt.js': (win) => win.eval(SHIM),
};

for (const [name, install] of Object.entries(installers)) {
	describe(`meshopt decoder recovery (${name})`, () => {
		let m;
		afterEach(() => {
			vi.useRealTimers();
			m?.dom.window.close();
		});

		it('keeps the failed decoder fetch out of the console', () => {
			m = makeWindow();
			install(m.win);
			const script = failDecoderScript(m.win);
			const e = rejectionFrom(m.win, Object.assign(new m.win.Event('error'), {}));
			expect(e.defaultPrevented).toBe(false);
			const ours = new m.win.Event('error');
			script.dispatchEvent(ours);
			expect(rejectionFrom(m.win, ours).defaultPrevented).toBe(true);
		});

		it('leaves other rejections alone', () => {
			m = makeWindow();
			install(m.win);
			expect(rejectionFrom(m.win, new Error('something else')).defaultPrevented).toBe(false);
			const other = m.win.document.createElement('script');
			other.src = '/some-other.js';
			m.win.document.head.appendChild(other);
			const ev = new m.win.Event('error');
			other.dispatchEvent(ev);
			expect(rejectionFrom(m.win, ev).defaultPrevented).toBe(false);
		});

		it('fetches the decoder again when the connection comes back', () => {
			m = makeWindow();
			install(m.win);
			const before = m.set.length;
			setOnline(m.win, false);
			failDecoderScript(m.win, m.set[m.set.length - 1] || '/vendor/meshopt_decoder.js');
			expect(m.set.length).toBe(before);
			setOnline(m.win, true);
			m.win.dispatchEvent(new m.win.Event('online'));
			expect(m.set.length).toBe(before + 1);
			expect(m.set[m.set.length - 1]).toMatch(/^\/vendor\/meshopt_decoder\.js\?retry=1$/);
		});

		it('retries a decoder fetch that failed while online, and gives up after a few tries', () => {
			m = makeWindow();
			vi.useFakeTimers();
			install(m.win);
			setOnline(m.win, true);
			const before = m.set.length;
			for (let i = 0; i < 10; i++) {
				failDecoderScript(m.win, m.set[m.set.length - 1] || '/vendor/meshopt_decoder.js');
				vi.advanceTimersByTime(60_000);
			}
			const retries = m.set.slice(before);
			expect(retries.length).toBeGreaterThan(0);
			expect(retries.length).toBeLessThanOrEqual(5);
			expect(retries.every((u) => /^\/vendor\/meshopt_decoder\.js\?retry=\d+$/.test(u))).toBe(true);
		});
	});
}
