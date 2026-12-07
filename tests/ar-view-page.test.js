// @vitest-environment jsdom
//
// The /ar/view page itself (src/ar-view.js over pages/ar-view.html), booted in
// jsdom with the page's real markup. Two regressions an emulated iPhone run
// showed on a model that had loaded and was ready to place:
//
//   1. The heading said "Loading…" instead of the model's title. The heading
//      carries data-i18n="ar_view.loading"; the page wrote the title before the
//      i18n runtime first saw the element, so the runtime took the title as the
//      markup's text and the catalog pass put "Loading…" back over it.
//   2. The download bar stayed on screen, full, after the model was showing.
//      <model-viewer> fires a last progress event (totalProgress 1) after
//      load, and the handler revealed the bar again.
//
// <model-viewer> is a third-party custom element jsdom cannot run, so the test
// registers a minimal element with the two members the page reads before AR.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const GLB = 'https://three.ws/cdn/forge/nvidia/768d11c3-62d7-4c15-bb16-630e22706913.glb';
const realFetch = globalThis.fetch;

function pageBody() {
	const html = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../pages/ar-view.html'), 'utf8');
	const body = html.slice(html.indexOf('<body'), html.lastIndexOf('</body>'));
	return body.slice(body.indexOf('>') + 1).replace(/<script[\s\S]*?<\/script>/g, '');
}

let applyCatalog;

beforeAll(async () => {
	// Offline: the size probe and the locale fetch both fail the way they do on
	// a dropped connection, and the page has to carry on without them.
	globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
	window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
	customElements.define('model-viewer', class extends HTMLElement {
		get canActivateAR() { return false; }
		getDimensions() { return { x: 0.72, y: 1, z: 0.59 }; }
	});
	document.body.innerHTML = pageBody();
	window.history.replaceState(null, '', `/ar/view?src=${encodeURIComponent(GLB)}&title=${encodeURIComponent('Desk fan')}`);
	await import('../src/ar-view.js');
	({ applyCatalog } = await import('../src/i18n.js'));
});

afterAll(() => {
	globalThis.fetch = realFetch;
});

describe('/ar/view page', () => {
	it('keeps the model title in the heading when the translation pass lands after it', () => {
		const heading = document.getElementById('ar-title');
		expect(heading.textContent).toBe('Desk fan');
		applyCatalog(document, (key) => (key === 'ar_view.loading' ? 'Loading…' : key));
		expect(heading.textContent).toBe('Desk fan');
	});

	it('hides the download bar for good once the model is showing', async () => {
		const viewer = document.getElementById('ar-viewer');
		const bar = document.getElementById('ar-progress');
		viewer.dispatchEvent(new CustomEvent('progress', { detail: { totalProgress: 0.4 } }));
		expect(bar.hidden).toBe(false);
		viewer.dispatchEvent(new Event('load'));
		viewer.dispatchEvent(new CustomEvent('progress', { detail: { totalProgress: 1 } }));
		expect(bar.hidden).toBe(true);
		await new Promise((r) => setTimeout(r, 0));
		expect(bar.hidden).toBe(true);
		expect(document.getElementById('ar-size').textContent).toContain('0.72 × 1.0 × 0.59 m');
	});
});
