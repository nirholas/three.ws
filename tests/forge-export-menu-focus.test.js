// The /forge format menu (src/forge-export.js) belongs to its caret button.
// Measured on 2026-12-08 in tests/e2e/forge-a11y.spec.js: open the menu from
// the keyboard, Shift+Tab to the caret, Shift+Tab again to Download GLB, and
// the menu stayed open (caret aria-expanded="true") over the button the user
// had moved to, because Download sits in the same .export-split wrapper and
// the focusout rule only closed the menu when focus left that wrapper.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';

const PAGE = `<!doctype html><html><body>
	<section id="state-result" class="panel result">
		<div class="actions">
			<a id="download" class="btn" href="https://cdn.example.test/m.glb" download="model.glb">Download GLB</a>
			<button id="after" type="button">Materialize</button>
		</div>
	</section>
</body></html>`;

const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Element', 'Node', 'CustomEvent', 'Event', 'FocusEvent', 'KeyboardEvent', 'getComputedStyle', 'innerWidth', 'innerHeight', 'addEventListener', 'removeEventListener', 'localStorage', 'location', 'matchMedia'];
const saved = {};
let dom;

async function load() {
	dom = new JSDOM(PAGE, { url: 'https://three.ws/forge', pretendToBeVisual: true });
	const w = dom.window;
	w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
	for (const k of GLOBALS) {
		saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
		const v = w[k];
		Object.defineProperty(globalThis, k, {
			value: typeof v === 'function' && !/^[A-Z]/.test(k) ? v.bind(w) : v,
			configurable: true,
			writable: true,
		});
	}
	vi.resetModules();
	await import('../src/forge-export.js');
	const doc = w.document;
	return {
		doc,
		caret: doc.querySelector('.export-caret'),
		download: doc.getElementById('download'),
		after: doc.getElementById('after'),
		firstItem: () => doc.querySelector('.export-item'),
	};
}

afterEach(() => {
	for (const k of GLOBALS) {
		if (saved[k]) Object.defineProperty(globalThis, k, saved[k]);
		else delete globalThis[k];
	}
	dom?.window.close();
});

// What a browser does on Tab: move focus and fire focusout with relatedTarget.
function moveFocus(from, to) {
	to.focus();
	from.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true, relatedTarget: to }));
}

describe('/forge format menu focus', () => {
	it('opens from the caret and puts focus on the first format', async () => {
		const { caret, firstItem, doc } = await load();
		caret.click();
		expect(caret.getAttribute('aria-expanded')).toBe('true');
		expect(doc.activeElement).toBe(firstItem());
	});

	it('stays open while focus moves between the menu and its caret', async () => {
		const { caret, firstItem } = await load();
		caret.click();
		moveFocus(firstItem(), caret);
		expect(caret.getAttribute('aria-expanded')).toBe('true');
	});

	it('closes when focus moves on to Download GLB, inside the same split button', async () => {
		const { caret, download, firstItem } = await load();
		caret.click();
		moveFocus(firstItem(), caret);
		moveFocus(caret, download);
		expect(caret.getAttribute('aria-expanded')).toBe('false');
	});

	it('closes when focus leaves the split button altogether', async () => {
		const { caret, after, firstItem } = await load();
		caret.click();
		moveFocus(firstItem(), after);
		expect(caret.getAttribute('aria-expanded')).toBe('false');
	});
});
