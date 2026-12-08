// @vitest-environment jsdom
//
// The compare dialog (src/forge-compare.js createCompare) owns the screen
// while it is open. The site's floating corner widgets (the language picker,
// "Getting started", the walk companion) sit at z-index 2147482500 and up, far
// above any dialog, so a dialog has to tell them to step aside: the
// convention in public/corner-stack.js is the `tws-modal-open` class on
// <body>. Without it the walk companion covered model B's "Use this one"
// button in the bottom-right corner of a 1440x900 window and swallowed the
// click (seen in a real browser run of the dialog).

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCompare } from '../src/forge-compare.js';

const MODAL_CLASS = 'tws-modal-open';

const MARKUP = `
	<button type="button" id="compare-toggle" aria-pressed="false">Compare</button>
	<p class="compare-hint is-hidden" id="compare-hint"></p>
	<div class="creations-grid" id="creations-grid"></div>
	<div class="compare-tray is-hidden" id="compare-tray" role="status">
		<span class="compare-tray-label" id="compare-tray-label"></span>
		<button type="button" id="compare-clear">Clear</button>
		<button type="button" id="compare-open" disabled>Compare</button>
	</div>
	<div class="compare-modal is-hidden" id="compare-modal" role="dialog" aria-modal="true" aria-labelledby="compare-modal-title">
		<div class="compare-modal-inner">
			<div class="compare-modal-head">
				<h2 id="compare-modal-title">Compare generations</h2>
				<div class="compare-modal-tools">
					<label class="compare-sync"><input type="checkbox" id="compare-sync" checked /> Sync cameras</label>
					<button type="button" class="compare-close" id="compare-close" aria-label="Close compare">x</button>
				</div>
			</div>
			<p class="compare-prompt" id="compare-prompt"></p>
			<div class="compare-panes" id="compare-panes"></div>
		</div>
	</div>`;

const PAIR = [
	{ id: 'a1', backend: 'trellis_selfhost', tier: 'draft', prompt: 'a cyclist', glb_url: 'https://cdn.test/a1.glb' },
	{ id: 'b2', backend: 'nvidia', tier: 'draft', prompt: 'a cyclist', glb_url: 'https://cdn.test/b2.glb' },
];

// jsdom has no WebGL, so the real <model-viewer> cannot run here. Defining the
// element name lets ensureModelViewer() resolve at once (it checks
// customElements.get first) without reaching for a CDN.
// It counts how many are ever made, so the tests can prove the dialog reuses
// its two viewers instead of building new ones on every open.
class FakeModelViewer extends HTMLElement {
	static made = 0;
	constructor() {
		super();
		FakeModelViewer.made++;
	}
	jumpCameraToGoal() {}
}
if (!customElements.get('model-viewer')) customElements.define('model-viewer', FakeModelViewer);
// The dialog re-frames on pane resize; jsdom never lays out, so nothing fires.
globalThis.ResizeObserver ??= class {
	observe() {}
	disconnect() {}
};

const flush = () => new Promise((r) => setTimeout(r, 0));

let chosen;
let realFetch;

async function openDialog() {
	const compare = createCompare({
		engineLabel: (b) => b.toUpperCase(),
		onChoose: (c) => chosen.push(c.id),
	});
	document.getElementById('compare-toggle').click();
	for (const c of PAIR) compare.handleCardClick(c);
	const opener = document.getElementById('compare-open');
	opener.focus();
	opener.click();
	await flush();
	return compare;
}

beforeEach(() => {
	chosen = [];
	document.body.className = '';
	document.body.innerHTML = MARKUP;
	realFetch = globalThis.fetch;
	// The facts reads (/api/forge-creation and the GLB header) are not under
	// test; answer them as missing so each pane drops those rows.
	globalThis.fetch = async () => new Response('', { status: 404 });
});

afterEach(() => {
	globalThis.fetch = realFetch;
});

describe('compare dialog clears the floating corner widgets', () => {
	it('sets tws-modal-open on <body> while open and clears it on close', async () => {
		await openDialog();
		expect(document.getElementById('compare-modal').classList.contains('is-hidden')).toBe(false);
		expect(document.body.classList.contains(MODAL_CLASS)).toBe(true);

		document.getElementById('compare-close').click();
		expect(document.body.classList.contains(MODAL_CLASS)).toBe(false);
		expect(document.activeElement?.id).toBe('compare-open');
	});

	it('clears it when Escape closes the dialog', async () => {
		await openDialog();
		document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(document.getElementById('compare-modal').classList.contains('is-hidden')).toBe(true);
		expect(document.body.classList.contains(MODAL_CLASS)).toBe(false);
	});

	it('clears it when a winner is picked', async () => {
		await openDialog();
		const [, chooseB] = document.querySelectorAll('.compare-choose');
		chooseB.click();
		expect(chosen).toEqual(['b2']);
		expect(document.body.classList.contains(MODAL_CLASS)).toBe(false);
	});

	it('leaves the class alone when another modal set it first', async () => {
		document.body.classList.add(MODAL_CLASS);
		await openDialog();
		document.getElementById('compare-close').click();
		expect(document.body.classList.contains(MODAL_CLASS)).toBe(true);
	});
});

describe('compare dialog loads both models at once', () => {
	// On a phone the panes stack and model B starts below the fold. model-viewer's
	// default loading waits until an element nears the viewport, so B sat on its
	// skeleton until the user scrolled, the linked camera had nothing to follow
	// and the "both models ready" status never came (seen at 390x844).
	it('asks each viewer to load eagerly', async () => {
		await openDialog();
		const viewers = [...document.querySelectorAll('#compare-panes model-viewer')];
		expect(viewers).toHaveLength(2);
		for (const v of viewers) expect(v.getAttribute('loading')).toBe('eager');
	});
});

describe('compare names an unrecorded engine honestly', () => {
	// forge.js engineLabel(id) answers 'the engine' for a missing id: wording made
	// for the middle of a sentence ("the engine is warming up"). A creation saved
	// before its backend was recorded has none, so both pane headers, the facts
	// list and the tray read "the engine · standard" (seen at 1440x900 with two
	// public go-kart models).
	const sentenceLabel = (id) => (id ? id.toUpperCase() : 'the engine');
	const UNRECORDED = PAIR.map((c) => ({ ...c, backend: null, tier: 'standard' }));

	it('labels a creation with no backend as an unknown engine, never as "the engine"', async () => {
		const compare = createCompare({ engineLabel: sentenceLabel, onChoose: () => {} });
		document.getElementById('compare-toggle').click();
		for (const c of UNRECORDED) compare.handleCardClick(c);
		expect(document.getElementById('compare-tray-label').textContent).toBe(
			'Unknown engine · standard vs Unknown engine · standard',
		);
		document.getElementById('compare-open').click();
		await flush();
		const titles = [...document.querySelectorAll('.compare-pane-engine')].map((n) => n.textContent);
		expect(titles).toEqual(['Unknown engine · standard', 'Unknown engine · standard']);
		expect(document.getElementById('compare-panes').textContent).not.toContain('the engine');
	});

	it('still uses the page label for a recorded backend', async () => {
		const compare = createCompare({ engineLabel: sentenceLabel, onChoose: () => {} });
		document.getElementById('compare-toggle').click();
		for (const c of PAIR) compare.handleCardClick(c);
		document.getElementById('compare-open').click();
		await flush();
		const titles = [...document.querySelectorAll('.compare-pane-engine')].map((n) => n.textContent);
		expect(titles).toEqual(['TRELLIS_SELFHOST · draft', 'NVIDIA · draft']);
	});
});

describe('compare dialog keeps memory flat across opens', () => {
	// Measured on the dev server (1440x900, Chromium): every open built two new
	// <model-viewer> elements, and after close Chromium's style cache kept each
	// one alive through the SVG icon (clip-path url(#clip0)) in its shadow root.
	// Ten open and close cycles left 19 detached viewers and 772 detached DOM
	// nodes after a forced GC. The dialog now owns two viewers for its lifetime.
	const OTHER = [
		{ id: 'c3', backend: 'trellis_selfhost', tier: 'draft', prompt: 'a lamp', glb_url: 'https://cdn.test/c3.glb' },
		{ id: 'd4', backend: 'nvidia', tier: 'draft', prompt: 'a lamp', glb_url: 'https://cdn.test/d4.glb' },
	];

	function pickPair(compare, pair) {
		for (const c of pair) compare.handleCardClick(c);
	}

	it('builds two viewers once and reuses them on every later open', async () => {
		const madeBefore = FakeModelViewer.made;
		const compare = await openDialog();
		const first = [...document.querySelectorAll('#compare-panes model-viewer')];
		for (let i = 0; i < 9; i++) {
			document.getElementById('compare-close').click();
			document.getElementById('compare-open').click();
			await flush();
		}
		const last = [...document.querySelectorAll('#compare-panes model-viewer')];
		expect(FakeModelViewer.made - madeBefore).toBe(2);
		expect(last).toEqual(first);
		expect(compare.isActive()).toBe(true);
	});

	it('unloads each viewer on close and loads the next pair into the same elements', async () => {
		const compare = await openDialog();
		const viewers = [...document.querySelectorAll('#compare-panes model-viewer')];
		expect(viewers.map((v) => v.getAttribute('src'))).toEqual(PAIR.map((c) => c.glb_url));
		document.getElementById('compare-close').click();
		for (const v of viewers) {
			expect(v.isConnected).toBe(false);
			expect(v.hasAttribute('src')).toBe(false);
		}
		document.getElementById('compare-clear').click();
		pickPair(compare, OTHER);
		document.getElementById('compare-open').click();
		await flush();
		const again = [...document.querySelectorAll('#compare-panes model-viewer')];
		expect(again).toEqual(viewers);
		expect(again.map((v) => v.getAttribute('src'))).toEqual(OTHER.map((c) => c.glb_url));
		expect(again[0].getAttribute('alt')).toContain('a lamp');
	});

	it('drops the listeners of a closed session, so a reopened pane counts its load once', async () => {
		await openDialog();
		const [viewerA] = document.querySelectorAll('#compare-panes model-viewer');
		document.getElementById('compare-close').click();
		const status = document.querySelector('.compare-status');
		viewerA.dispatchEvent(new Event('load'));
		expect(status.textContent).toBe('');
		document.getElementById('compare-open').click();
		await flush();
		viewerA.dispatchEvent(new Event('load'));
		expect(status.textContent).toBe('Loaded 1 of 2 models.');
		const panes = document.querySelectorAll('.compare-pane');
		expect(panes[0].getAttribute('aria-busy')).toBe('false');
		expect(panes[1].getAttribute('aria-busy')).toBe('true');
	});
});

describe('compare dialog hands focus to the chosen model', () => {
	// After "Use this one" the dialog focuses the element forge.js returns, the
	// main <model-viewer>. Its host has no tabindex, so focus() on it did nothing
	// and focus fell to <body> (seen in Chromium at 1440x900): a keyboard user
	// lost their place. The focusable part lives in the viewer's shadow root.
	it('focuses the focusable part inside the returned viewer', async () => {
		const host = document.createElement('div');
		host.id = 'main-viewer';
		const inner = document.createElement('div');
		inner.className = 'userInput';
		inner.tabIndex = 0;
		host.attachShadow({ mode: 'open' }).appendChild(inner);
		document.body.appendChild(host);
		const compare = createCompare({ engineLabel: (b) => b, onChoose: () => host });
		document.getElementById('compare-toggle').click();
		for (const c of PAIR) compare.handleCardClick(c);
		document.getElementById('compare-open').click();
		await flush();
		document.querySelectorAll('.compare-choose')[1].click();
		expect(document.activeElement).toBe(host);
		expect(host.shadowRoot.activeElement).toBe(inner);
	});

	it('falls back to the Compare toggle when the returned element cannot take focus', async () => {
		const inert = document.createElement('div');
		document.body.appendChild(inert);
		const compare = createCompare({ engineLabel: (b) => b, onChoose: () => inert });
		document.getElementById('compare-toggle').click();
		for (const c of PAIR) compare.handleCardClick(c);
		document.getElementById('compare-open').click();
		await flush();
		document.querySelectorAll('.compare-choose')[0].click();
		expect(document.activeElement?.id).toBe('compare-toggle');
	});
});
