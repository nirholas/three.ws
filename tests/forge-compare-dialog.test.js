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
if (!customElements.get('model-viewer')) {
	customElements.define(
		'model-viewer',
		class extends HTMLElement {
			jumpCameraToGoal() {}
		},
	);
}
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
