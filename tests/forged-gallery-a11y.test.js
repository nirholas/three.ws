// /forged card keyboard order (src/forged-gallery.js), measured on 2026-12-08
// against https://three.ws/forged: each card's control-free <model-viewer>
// sits inside the card's preview link, and model-viewer 4.4.0 keeps its own
// div.userInput focusable (tabindex 0, role img) even without camera-controls.
// So every card cost an extra Tab stop that does nothing, a focusable image
// nested inside a link, with only the browser's faint 1px auto outline to show
// it. The link already names the card, so the viewer must leave the tab order
// and the accessibility tree.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';

const PAGE = `<!doctype html><html><body><main>
	<input type="search" data-role="search" aria-label="Search prompts" />
	<select data-role="sort" aria-label="Sort props"><option value="newest">Newest</option></select>
	<div data-role="chips"></div>
	<div data-role="loading"></div>
	<div data-role="grid" hidden></div>
	<div data-role="empty" hidden></div>
	<div data-role="empty-search" hidden><button data-role="clear-search">Clear</button></div>
	<div data-role="error" hidden><p data-role="error-msg"></p><button data-role="retry">Retry</button></div>
	<p data-role="count"></p><p data-role="hero-stats"></p>
</main><footer><input type="email" id="newsletter" aria-label="Email" /></footer></body></html>`;

const FEED = {
	props: [1, 2].map((n) => ({
		id: n,
		ts: '2026-12-01T10:00:00.000Z',
		prompt: `test prop ${n}, 3D prop`,
		category: 'furniture',
		status: 'done',
		glb_url: `https://cdn.example.test/forged/${n}.glb`,
		novelty: 0.1,
		payer_short: 'THRE…syn1',
		payer_kind: 'fresh',
		explorer_url: null,
	})),
	stats: { done: 2, queued: 0 },
};

const GLOBALS = ['window', 'document', 'fetch'];
const saved = {};
let dom;

async function load(feed) {
	dom = new JSDOM(PAGE, { url: 'https://three.ws/forged' });
	for (const k of GLOBALS) saved[k] = globalThis[k];
	globalThis.window = dom.window;
	globalThis.document = dom.window.document;
	globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => feed }));
	vi.resetModules();
	await import('../src/forged-gallery.js');
	const doc = dom.window.document;
	await vi.waitFor(() => expect(doc.querySelectorAll('.ch-card').length).toBe(feed.props.length));
	return doc;
}

afterEach(() => {
	for (const k of GLOBALS) globalThis[k] = saved[k];
	dom?.window.close();
});

describe('/forged cards', () => {
	it('keep the turntable out of the tab order and the accessibility tree, behind the named link', async () => {
		const doc = await load(FEED);
		for (const card of doc.querySelectorAll('.ch-card')) {
			const link = card.querySelector('a.ch-card-thumb');
			const mv = card.querySelector('model-viewer');
			expect(link.getAttribute('aria-label')).toMatch(/^furniture: preview test prop \d, 3D prop in 3D$/);
			expect(link.contains(mv)).toBe(true);
			expect(mv.hasAttribute('inert')).toBe(true);
		}
	});

	// With no model there is nothing to preview: the tile is unlinked and holds
	// no viewer at all (an empty <model-viewer> was a focus stop with no model).
	it('a prop still being written has an unlinked tile with no focusable viewer', async () => {
		const doc = await load({ props: [{ ...FEED.props[0], glb_url: '' }], stats: FEED.stats });
		const card = doc.querySelector('.ch-card');
		expect(card.querySelector('a.ch-card-thumb')).toBeNull();
		expect(card.querySelector('model-viewer')).toBeNull();
		expect(card.querySelector('.ch-card-pending').textContent).toMatch(/still being written/);
	});

	// The page binds "/" to the search box. Measured on 2026-12-08: it fired in
	// every field but the search box itself, so a "/" typed into the footer's
	// newsletter field was swallowed and focus jumped to the search.
	it('"/" jumps to search from the page, but types normally in any other field', async () => {
		const doc = await load(FEED);
		const search = doc.querySelector('[data-role="search"]');
		const press = (target, init = {}) => {
			const e = new dom.window.KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true, ...init });
			target.dispatchEvent(e);
			return e;
		};

		doc.body.focus();
		expect(press(doc.body).defaultPrevented).toBe(true);
		expect(doc.activeElement).toBe(search);

		const email = doc.getElementById('newsletter');
		email.focus();
		expect(press(email).defaultPrevented).toBe(false);
		expect(doc.activeElement).toBe(email);

		doc.body.focus();
		expect(press(doc.body, { ctrlKey: true }).defaultPrevented).toBe(false);
		expect(doc.activeElement).not.toBe(search);
	});
});
