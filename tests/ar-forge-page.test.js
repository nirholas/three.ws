// The /ar page (public/ar-forge.html, "AR Forge") booted in jsdom with its
// real markup and its real inline script, once per device. An emulated
// iPhone run on 2026-12-08 showed the page treating the phone in your hand as
// a desktop:
//
//   1. On iPhone the main button read "Open AR on your phone" and the page
//      offered "No AR on this device? Send it to your phone." with a QR code.
//      <model-viewer> here has no ios-src, so it either reports no AR (the
//      button then pointed at a phone the visitor is already holding) or opens
//      Quick Look on its own USDZ, which skips the floor grounding and unit
//      correction only /ar/view does (src/ar-view.js, src/usdz-pipeline.js).
//      Every iPhone and iPad now goes to /ar/view.
//   2. Inside Instagram and other in-app browsers the button tried in-page AR
//      the WebView cannot open. They now go to /ar/view, whose notice and copy
//      button say to open Safari or Chrome.
//   3. On desktop the button navigated away from a page that already showed
//      the QR code, and a QR library that failed to load left no hand-off at
//      all. The hand-off now always shows the link to copy, the QR is drawn
//      when the library arrives, and the button brings the hand-off into view.
//
// <model-viewer> is a third-party custom element jsdom cannot run, so each
// window registers a minimal element with the members the page reads.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { detectArDevice, arViewUrl } from '../src/ar-links.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = readFileSync(path.join(ROOT, 'public/ar-forge.html'), 'utf8');
const GLB = 'https://three.ws/cdn/forge/nvidia/768d11c3-62d7-4c15-bb16-630e22706913.glb';
const TITLE = 'Desk fan';

const UA = {
	iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
	ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
	instagramIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 309.0.0.40.113 (iPhone15,2; iOS 17_4; en_US)',
	androidWebView: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36',
	android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
	desktop: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
	mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
	quest: 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/33.0 SamsungBrowser/4.0 Chrome/124.0.0.0 VR Safari/537.36',
};

/** The page's own inline script: the one classic script that drives the page. */
function pageScript() {
	const scripts = [...HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
	const main = scripts.find((s) => s.includes('runSeq'));
	if (!main) throw new Error('public/ar-forge.html: page script not found');
	return main;
}

/** Markup with every script removed, so jsdom runs only what the test evaluates. */
function pageMarkup() {
	return HTML.replace(/<script[\s\S]*?<\/script>/g, '');
}

/**
 * Boot the page for one device with a shared model in the URL, and let the
 * model "load". Returns the window and the calls the page made.
 */
function boot({ ua, touch = 0, canActivateAR = false, event = 'load', search = `?src=${encodeURIComponent(GLB)}&title=${encodeURIComponent(TITLE)}` }) {
	const virtualConsole = new VirtualConsole();
	const dom = new JSDOM(pageMarkup(), {
		url: `https://three.ws/ar${search}`,
		runScripts: 'outside-only',
		pretendToBeVisual: true,
		virtualConsole,
	});
	const { window } = dom;
	Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
	Object.defineProperty(window.navigator, 'maxTouchPoints', { value: touch, configurable: true });
	// Offline: the QR library (a dynamic import) and every fetch fail, the way
	// they do on a dropped connection, and the page has to carry on.
	window.fetch = async () => {
		throw new window.TypeError('Failed to fetch');
	};
	const calls = { activateAR: 0, scrolled: 0 };
	window.HTMLElement.prototype.scrollIntoView = function () {
		calls.scrolled += 1;
	};
	window.customElements.define(
		'model-viewer',
		class extends window.HTMLElement {
			get canActivateAR() {
				return canActivateAR;
			}
			activateAR() {
				calls.activateAR += 1;
			}
		},
	);
	window.eval(pageScript());
	window.document.getElementById('mv').dispatchEvent(new window.Event(event));
	return { window, doc: window.document, calls };
}

const expectedViewUrl = arViewUrl(GLB, { title: TITLE });

describe('AR Forge (/ar): the main button on each device', () => {
	it('sends an iPhone to /ar/view for a floor-grounded Quick Look, even when <model-viewer> offers its own', () => {
		for (const canActivateAR of [true, false]) {
			const { doc, calls } = boot({ ua: UA.iphone, canActivateAR });
			const btn = doc.getElementById('ar-btn');
			expect(btn.textContent).toContain('View in your space');
			expect(btn.dataset.arAction).toBe('page');
			expect(btn.dataset.arHref).toBe(expectedViewUrl);
			expect(doc.getElementById('handoff').classList.contains('show')).toBe(false);
			btn.click();
			expect(calls.activateAR).toBe(0);
		}
	});

	it('treats an iPad (a Mac user agent with a touch screen) as an iPhone, and a Mac as a desktop', () => {
		const ipad = boot({ ua: UA.ipad, touch: 5 });
		expect(ipad.doc.getElementById('ar-btn').dataset.arAction).toBe('page');
		expect(ipad.doc.getElementById('handoff').classList.contains('show')).toBe(false);
		const mac = boot({ ua: UA.mac, touch: 0 });
		expect(mac.doc.getElementById('ar-btn').dataset.arAction).toBe('phone');
	});

	it('never tries in-page AR inside an in-app browser: /ar/view tells the visitor which browser to open', () => {
		for (const ua of [UA.instagramIos, UA.androidWebView]) {
			const { doc, calls } = boot({ ua, canActivateAR: true });
			const btn = doc.getElementById('ar-btn');
			expect(btn.dataset.arAction).toBe('page');
			expect(btn.dataset.arHref).toBe(expectedViewUrl);
			expect(doc.getElementById('handoff').classList.contains('show')).toBe(false);
			btn.click();
			expect(calls.activateAR).toBe(0);
		}
	});

	it('starts AR in place on Android Chrome when the viewer can, from the tap itself', () => {
		const { doc, calls } = boot({ ua: UA.android, canActivateAR: true });
		const btn = doc.getElementById('ar-btn');
		expect(btn.textContent).toContain('View in your space');
		expect(btn.dataset.arAction).toBe('ar');
		btn.click();
		expect(calls.activateAR).toBe(1);
	});

	it('sends an Android phone without AR to /ar/view, which explains what it needs, instead of a phone QR', () => {
		const { doc } = boot({ ua: UA.android, canActivateAR: false });
		const btn = doc.getElementById('ar-btn');
		expect(btn.textContent).toContain('View in your space');
		expect(btn.dataset.arAction).toBe('page');
		expect(doc.getElementById('handoff').classList.contains('show')).toBe(false);
	});

	it('starts AR in place in a headset browser that supports WebXR', () => {
		const { doc, calls } = boot({ ua: UA.quest, canActivateAR: true });
		doc.getElementById('ar-btn').click();
		expect(calls.activateAR).toBe(1);
	});
});

describe('AR Forge (/ar): the desktop hand-off', () => {
	it('shows the hand-off with a link to copy even when the QR library cannot load', () => {
		const { doc } = boot({ ua: UA.desktop });
		const btn = doc.getElementById('ar-btn');
		expect(btn.textContent).toContain('Open AR on your phone');
		expect(btn.dataset.arAction).toBe('phone');
		const handoff = doc.getElementById('handoff');
		expect(handoff.classList.contains('show')).toBe(true);
		expect(doc.getElementById('handoff-url').value).toBe(expectedViewUrl);
		expect(handoff.textContent).not.toMatch(/No AR on this device/);
	});

	it('brings the hand-off into view on click instead of leaving the page', () => {
		const { window, doc, calls } = boot({ ua: UA.desktop });
		const before = window.location.href;
		doc.getElementById('ar-btn').click();
		expect(calls.scrolled).toBeGreaterThan(0);
		expect(doc.activeElement.id).toBe('handoff');
		expect(window.location.href).toBe(before);
	});

	it('keeps the hand-off and the right button when this browser could not draw the model', () => {
		const desktop = boot({ ua: UA.desktop, event: 'error' });
		expect(desktop.doc.getElementById('failed').classList.contains('hidden')).toBe(false);
		expect(desktop.doc.getElementById('ar-btn').dataset.arAction).toBe('phone');
		expect(desktop.doc.getElementById('handoff').classList.contains('show')).toBe(true);
		const iphone = boot({ ua: UA.iphone, event: 'error' });
		expect(iphone.doc.getElementById('ar-btn').dataset.arAction).toBe('page');
		expect(iphone.doc.getElementById('ar-btn').textContent).toContain('View in your space');
	});

	it('hands phones the full .glb when a shared link carries the meshopt display copy', () => {
		const web = GLB.replace(/\.glb$/, '.web.glb');
		const { doc } = boot({ ua: UA.desktop, search: `?src=${encodeURIComponent(web)}&title=${encodeURIComponent(TITLE)}` });
		expect(doc.getElementById('handoff-url').value).toBe(expectedViewUrl);
	});
});

describe('AR Forge (/ar) agrees with the shared device rules', () => {
	it('classifies every test device the way detectArDevice does', () => {
		const expected = {
			iphone: 'page',
			instagramIos: 'page',
			androidWebView: 'page',
			android: 'page',
			desktop: 'phone',
			mac: 'phone',
		};
		for (const [key, action] of Object.entries(expected)) {
			const device = detectArDevice({ userAgent: UA[key], maxTouchPoints: 0 });
			const shared = device.os === 'desktop' ? 'phone' : 'page';
			expect(shared, key).toBe(action);
			expect(boot({ ua: UA[key] }).doc.getElementById('ar-btn').dataset.arAction, key).toBe(action);
		}
	});
});
