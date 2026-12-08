// /forge result viewer focus and description (src/forge-a11y.js), measured on
// 2026-12-08 against the dev server and model-viewer 4.4.0:
//   - Reset view called viewer.focus(), but the <model-viewer> host has no
//     tabindex and does not delegate focus, so focus stayed on the button and
//     the arrow, + and - keys the key hint promises went nowhere;
//   - the model description and the key hint were linked with aria-describedby
//     on the host, but the element a keyboard or screen reader user actually
//     lands on is model-viewer's own focusable div.userInput[role=img] inside
//     its shadow root, which an id reference on the host never reaches.
//
// The model-viewer here is a JSDOM custom element with the same shadow
// structure 4.4.0 renders: an open shadow root holding the focusable
// div.userInput with role="img" and the alt text as its aria-label.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';

const PAGE = `<!doctype html><html><body>
	<section class="result" id="state-result">
		<span id="result-label">a brass compass, weathered</span>
		<span id="result-made">NVIDIA NIM, Draft</span>
		<div class="viewer-shell" id="viewer-shell">
			<model-viewer id="viewer" camera-controls auto-rotate alt="3D model: a brass compass, weathered"></model-viewer>
		</div>
	</section>
	<button id="cinema">Cinema</button>
</body></html>`;

let dom;
const saved = {};
const GLOBALS = ['window', 'document', 'MutationObserver', 'HTMLElement', 'customElements', 'Node'];

function defineModelViewer(win) {
	class ModelViewer extends win.HTMLElement {
		constructor() {
			super();
			const root = this.attachShadow({ mode: 'open' });
			const input = win.document.createElement('div');
			input.className = 'userInput';
			input.setAttribute('tabindex', '0');
			input.setAttribute('role', 'img');
			root.appendChild(input);
			this.loaded = false;
		}
		static get observedAttributes() {
			return ['alt'];
		}
		attributeChangedCallback() {
			this.shadowRoot.querySelector('.userInput').setAttribute('aria-label', this.getAttribute('alt') || '');
		}
		getDimensions() {
			return { x: 0.12, y: 0.03, z: 0.12 };
		}
	}
	win.customElements.define('model-viewer', ModelViewer);
}

async function load() {
	dom = new JSDOM(PAGE, { url: 'https://three.ws/forge', pretendToBeVisual: true });
	defineModelViewer(dom.window);
	for (const k of GLOBALS) {
		saved[k] = globalThis[k];
		globalThis[k] = k === 'window' ? dom.window : dom.window[k];
	}
	vi.resetModules();
	await import('../src/forge-a11y.js');
	const doc = dom.window.document;
	const viewer = doc.getElementById('viewer');
	return { doc, viewer, input: viewer.shadowRoot.querySelector('.userInput') };
}

beforeEach(() => {
	dom = null;
});

afterEach(() => {
	for (const k of GLOBALS) globalThis[k] = saved[k];
	dom?.window.close();
});

describe('Forge viewer focus', () => {
	it('Reset view hands keyboard focus to the model, so the arrow and zoom keys work next', async () => {
		const { doc, viewer, input } = await load();
		const reset = doc.getElementById('viewer-reset');
		reset.focus();
		reset.click();
		expect(doc.activeElement).toBe(viewer);
		expect(viewer.shadowRoot.activeElement).toBe(input);
	});

	it('the + key typed on the focused model zooms it', async () => {
		const { doc, viewer, input } = await load();
		viewer.getCameraOrbit = () => ({ theta: 0, phi: 1.3, radius: 2 });
		doc.getElementById('viewer-reset').click();
		input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: '+', bubbles: true, composed: true }));
		expect(viewer.cameraOrbit).toBe('0rad 1.3rad 1.7m');
	});
});

describe('Forge viewer description', () => {
	it('the focusable part of the viewer carries the model description and the key hint', async () => {
		const { viewer, input } = await load();
		viewer.loaded = true;
		viewer.dispatchEvent(new dom.window.Event('load'));
		const said = input.getAttribute('aria-description') || '';
		expect(said).toContain('3D model of a brass compass, weathered.');
		expect(said).toContain('Made with NVIDIA NIM, Draft.');
		expect(said).toContain('arrows orbit, + and - zoom, 0 resets');
	});

	it('the description follows a new model, and the alt stays the accessible name', async () => {
		const { doc, viewer, input } = await load();
		viewer.dispatchEvent(new dom.window.Event('load'));
		doc.getElementById('result-label').textContent = 'a red lantern';
		viewer.setAttribute('alt', '3D model: a red lantern');
		viewer.dispatchEvent(new dom.window.Event('load'));
		expect(input.getAttribute('aria-description')).toContain('3D model of a red lantern.');
		expect(input.getAttribute('aria-label')).toBe('3D model: a red lantern');
	});
});
