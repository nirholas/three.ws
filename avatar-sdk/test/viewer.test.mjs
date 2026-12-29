// <three-ws-viewer>: removing the element and attaching it again.
// ===============================================================
// Runs the real three.js renderer in jsdom on a stand-in WebGL2 context that
// draws nothing. Like a browser, a canvas has one context for life, and a lost
// context answers null.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><body><div id="a"></div><div id="b"></div></body>', {
	url: 'https://site.example/',
	pretendToBeVisual: true,
});
const { document } = window;

const contexts = new WeakMap();
function fakeContext(canvas) {
	let lost = false;
	const answers = {
		canvas,
		drawingBufferWidth: 320,
		drawingBufferHeight: 320,
		isContextLost: () => lost,
		getContextAttributes: () => ({ alpha: true }),
		getExtension: (name) => (name === 'WEBGL_lose_context' ? { loseContext: () => { lost = true; } } : null),
		getShaderPrecisionFormat: () => ({ precision: 23, rangeMin: 127, rangeMax: 127 }),
		getParameter: (name) => ({ VERSION: 'WebGL 2.0', SCISSOR_BOX: [0, 0, 1, 1], VIEWPORT: [0, 0, 1, 1] })[name] ?? 16,
		getProgramParameter: (_program, name) => (name.startsWith('ACTIVE') ? 0 : true),
		getShaderParameter: () => true,
		getProgramInfoLog: () => '',
		getShaderInfoLog: () => '',
		getAttribLocation: () => 0,
		checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
	};
	return new Proxy(answers, {
		get(target, name) {
			// Constants answer with their own name, any other call with an object.
			const value = name in target ? target[name] : /^[A-Z]/.test(name) ? name : () => ({});
			if (typeof value !== 'function' || name === 'isContextLost') return value;
			return (...args) => (lost ? null : value(...args));
		},
	});
}
window.HTMLCanvasElement.prototype.getContext = function getContext() {
	if (!contexts.has(this)) contexts.set(this, fakeContext(this));
	return contexts.get(this);
};

for (const key of ['HTMLElement', 'customElements', 'CustomEvent', 'requestAnimationFrame', 'cancelAnimationFrame']) {
	globalThis[key] = window[key];
}
globalThis.ProgressEvent = window.ProgressEvent;
globalThis.ResizeObserver = class {
	observe() {}
	disconnect() {}
};
Object.assign(globalThis, { window, document });

globalThis.fetch = async ({ url }) => {
	if (url.endsWith('.hdr')) return new Response('', { status: 404 });
	const scene = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{}] };
	return new Response(JSON.stringify(scene));
};

await import('../src/viewer.js');

test('the viewer renders again after it moves to another parent', async () => {
	const viewer = document.createElement('three-ws-viewer');
	viewer.setAttribute('src', 'https://site.example/model.gltf');
	const attachTo = (id) =>
		new Promise((resolve, reject) => {
			viewer.addEventListener('load', resolve, { once: true });
			viewer.addEventListener('error', (event) => reject(event.detail.error), { once: true });
			// jsdom reports what a connectedCallback throws as a window error.
			window.addEventListener('error', (event) => reject(event.error), { once: true });
			document.getElementById(id).append(viewer);
		});
	const canvases = () => [...viewer.shadowRoot.querySelectorAll('canvas')];

	await attachTo('a');
	const [first] = canvases();
	const hint = viewer.shadowRoot.querySelector('.tws-hint');
	assert.equal(hint.hidden, false);

	await attachTo('b');
	const [second, ...others] = canvases();
	assert.equal(others.length, 0);
	assert.equal(contexts.get(first).isContextLost(), true, 'the first context is released');
	assert.equal(contexts.get(second).isContextLost(), false);
	assert.equal(viewer.classList.contains('is-ready'), true);
	assert.equal(second.getAttribute('role'), 'img');
	assert.equal(second.getAttribute('aria-label'), '3D model viewer');
	assert.equal(second.tabIndex, 0);

	// The second canvas takes keyboard input like the first one did.
	const key = new window.KeyboardEvent('keydown', { key: 'ArrowLeft', cancelable: true });
	second.dispatchEvent(key);
	assert.equal(key.defaultPrevented, true);

	// The one-time "Drag to rotate" cue does not stay on screen after the move.
	await new Promise((resolve) => setTimeout(resolve, 350));
	assert.equal(hint.hidden, true);
	viewer.remove();
});
