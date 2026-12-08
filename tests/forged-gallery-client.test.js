// /forged client (src/forged-gallery.js) against a fetch stub that answers
// like GET /api/forged does: keyset pages, server-side sort, category and q.
//
// Measured on 2026-12-08 against https://three.ws/forged: the page fetched
// /api/forged?limit=100 once and filtered, sorted and searched those 100 rows
// in the browser, so 310 of the 410 props could never be reached, a search
// missed every prop past the first 100, there was no end of the list, every
// card was a live <model-viewer> (7.5 MB of GLBs on the first desktop screen),
// and a model that failed to load left a blank square. These tests pin the
// fixed behaviour: server paging with no duplicates, filters sent to the
// server, a designed end, a designed failed-page and failed-model state,
// thumbnails before 3D, and hostile feed text rendered as text.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';

const PAGE = `<!doctype html><html><body><main>
	<input type="search" data-role="search" aria-label="Search prompts" />
	<select data-role="sort" aria-label="Sort props">
		<option value="newest">Newest</option><option value="oldest">Oldest</option>
		<option value="priciest">Priciest</option><option value="novel">Novel</option>
	</select>
	<div data-role="chips"></div>
	<div data-role="loading"></div>
	<div data-role="grid" hidden></div>
	<div data-role="more" hidden>
		<div data-role="more-loading" hidden></div>
		<button data-role="load-more">Load more props</button>
		<div data-role="more-error" hidden><span data-role="more-error-msg"></span><button data-role="more-retry">Try again</button></div>
	</div>
	<div data-role="end" hidden><span data-role="end-count"></span><button data-role="to-top">Back to top</button></div>
	<div data-role="empty" hidden></div>
	<div data-role="empty-search" hidden><p data-role="empty-search-detail"></p><button data-role="clear-search">Clear</button></div>
	<div data-role="error" hidden><p data-role="error-msg"></p><button data-role="retry">Retry</button></div>
	<p data-role="count"></p><p data-role="hero-stats"></p>
</main></body></html>`;

function prop(id, extra = {}) {
	return {
		id,
		ts: new Date(Date.UTC(2026, 11, 1, 0, id)).toISOString(),
		prompt: `prop number ${id}`,
		category: id % 2 ? 'furniture' : 'vehicle',
		status: 'done',
		glb_url: `https://three.ws/cdn/forge/nvidia/${id}.glb`,
		thumb_url: null,
		novelty: 0.2,
		price_usdc: 0.15,
		payer_short: 'THRE…syn1',
		payer_kind: 'agent',
		explorer_url: `https://solscan.io/tx/sig${id}`,
		...extra,
	};
}

const STATS = { total: 5, done: 5, queued: 0, spent_usdc: 0.75, categories: { furniture: 3, vehicle: 2 } };

const GLOBALS = ['window', 'document', 'fetch', 'history', 'location'];
const saved = {};
let dom;
let calls;

// `pages` maps a request to a response: (URL) => body | { status, body }.
async function load(pages, { url = 'https://three.ws/forged' } = {}) {
	dom = new JSDOM(PAGE, { url });
	for (const k of GLOBALS) saved[k] = globalThis[k];
	globalThis.window = dom.window;
	globalThis.document = dom.window.document;
	globalThis.history = dom.window.history;
	globalThis.location = dom.window.location;
	calls = [];
	globalThis.fetch = vi.fn(async (input) => {
		const u = new URL(String(input), 'https://three.ws');
		calls.push(u);
		const out = await pages(u);
		const status = out?.status ?? 200;
		const body = out?.status ? out.body : out;
		return { ok: status < 400, status, json: async () => body };
	});
	vi.resetModules();
	await import('../src/forged-gallery.js');
	return dom.window.document;
}

const cards = (doc) => [...doc.querySelectorAll('.ch-card')];
const ids = (doc) => cards(doc).map((c) => Number(c.dataset.id));
const visible = (el) => el && !el.hidden;

afterEach(() => {
	for (const k of GLOBALS) globalThis[k] = saved[k];
	dom?.window.close();
});

describe('/forged paging', () => {
	it('asks the server for a page, follows next_cursor, never repeats a card, and ends with a designed end state', async () => {
		// The second page repeats id 3: a row the client already holds must not
		// be drawn twice even if the server ever sends it again.
		const doc = await load((u) => {
			if (!u.searchParams.get('cursor')) return { props: [prop(5), prop(4), prop(3)], next_cursor: 'c1', stats: STATS };
			return { props: [prop(3), prop(2), prop(1)], next_cursor: null };
		});
		await vi.waitFor(() => expect(ids(doc)).toEqual([5, 4, 3]));
		expect(calls[0].pathname).toBe('/api/forged');
		expect(Number(calls[0].searchParams.get('limit'))).toBeLessThanOrEqual(30);
		expect(visible(doc.querySelector('[data-role="end"]'))).toBe(false);
		expect(visible(doc.querySelector('[data-role="more"]'))).toBe(true);

		doc.querySelector('[data-role="load-more"]').click();
		await vi.waitFor(() => expect(ids(doc)).toEqual([5, 4, 3, 2, 1]));
		expect(calls[1].searchParams.get('cursor')).toBe('c1');
		expect(visible(doc.querySelector('[data-role="end"]'))).toBe(true);
		expect(visible(doc.querySelector('[data-role="more"]'))).toBe(false);
		expect(doc.querySelector('[data-role="end-count"]').textContent).toMatch(/5/);
		expect(doc.querySelector('[data-role="count"]').textContent).toMatch(/5 of 5/);
	});

	it('a failed next page keeps the cards, says what went wrong, and retries the same cursor', async () => {
		let fail = true;
		const doc = await load((u) => {
			if (!u.searchParams.get('cursor')) return { props: [prop(5), prop(4)], next_cursor: 'c1', stats: STATS };
			if (fail) return { status: 503, body: { error: 'db_unavailable', error_description: 'The gallery database is briefly unavailable. Retry shortly.' } };
			return { props: [prop(3)], next_cursor: null };
		});
		await vi.waitFor(() => expect(ids(doc)).toEqual([5, 4]));
		doc.querySelector('[data-role="load-more"]').click();
		await vi.waitFor(() => expect(visible(doc.querySelector('[data-role="more-error"]'))).toBe(true));
		expect(doc.querySelector('[data-role="more-error-msg"]').textContent).toMatch(/briefly unavailable/);
		expect(ids(doc)).toEqual([5, 4]);
		expect(visible(doc.querySelector('[data-role="error"]'))).toBe(false);

		fail = false;
		doc.querySelector('[data-role="more-retry"]').click();
		await vi.waitFor(() => expect(ids(doc)).toEqual([5, 4, 3]));
		expect(calls.at(-1).searchParams.get('cursor')).toBe('c1');
		expect(visible(doc.querySelector('[data-role="more-error"]'))).toBe(false);
	});
});

describe('/forged filters run on the server', () => {
	it('sort, category chip and search each start a fresh first page with the filter in the query', async () => {
		const doc = await load((u) => ({
			props: [prop(u.searchParams.get('category') === 'vehicle' ? 2 : 5)],
			next_cursor: null,
			stats: STATS,
		}));
		await vi.waitFor(() => expect(cards(doc).length).toBe(1));

		// Chips come from the server's per-category counts, not the loaded rows.
		const chips = [...doc.querySelectorAll('[data-role="chips"] .ch-chip')];
		expect(chips.map((c) => c.dataset.cat)).toEqual(['', 'furniture', 'vehicle']);
		expect(chips[2].textContent).toMatch(/vehicle\s*2/);

		const sort = doc.querySelector('[data-role="sort"]');
		sort.value = 'priciest';
		sort.dispatchEvent(new dom.window.Event('change'));
		await vi.waitFor(() => expect(calls.at(-1).searchParams.get('sort')).toBe('priciest'));
		expect(calls.at(-1).searchParams.get('cursor')).toBeNull();

		doc.querySelector('[data-role="chips"] [data-cat="vehicle"]').click();
		await vi.waitFor(() => expect(ids(doc)).toEqual([2]));
		expect(calls.at(-1).searchParams.get('category')).toBe('vehicle');
		expect(calls.at(-1).searchParams.get('sort')).toBe('priciest');
		expect(doc.querySelector('[data-cat="vehicle"]').getAttribute('aria-pressed')).toBe('true');

		const search = doc.querySelector('[data-role="search"]');
		search.value = 'lamp';
		search.dispatchEvent(new dom.window.Event('input'));
		await vi.waitFor(() => expect(calls.at(-1).searchParams.get('q')).toBe('lamp'), { timeout: 2000 });
		expect(calls.at(-1).searchParams.get('category')).toBe('vehicle');
		// The view is shareable: the filters ride in the page URL.
		await vi.waitFor(() => expect(dom.window.location.search).toMatch(/q=lamp/));
		expect(dom.window.location.search).toMatch(/category=vehicle/);
		expect(dom.window.location.search).toMatch(/sort=priciest/);
	});

	it('opens with the filters from a shared link', async () => {
		await load(() => ({ props: [prop(2)], next_cursor: null, stats: STATS }), { url: 'https://three.ws/forged?category=vehicle&sort=novel&q=car' });
		await vi.waitFor(() => expect(calls.length).toBe(1));
		expect(calls[0].searchParams.get('category')).toBe('vehicle');
		expect(calls[0].searchParams.get('sort')).toBe('novel');
		expect(calls[0].searchParams.get('q')).toBe('car');
		expect(document.querySelector('[data-role="search"]').value).toBe('car');
	});

	it('a late answer to an old filter never overwrites the newer one', async () => {
		let releaseOld;
		const doc = await load((u) => {
			if (u.searchParams.get('category') === 'vehicle') return { props: [prop(2)], next_cursor: null, stats: STATS };
			if (calls.length === 1) return { props: [prop(5)], next_cursor: null, stats: STATS };
			return new Promise((r) => { releaseOld = () => r({ props: [prop(9)], next_cursor: null, stats: STATS }); });
		});
		await vi.waitFor(() => expect(ids(doc)).toEqual([5]));
		const sort = doc.querySelector('[data-role="sort"]');
		sort.value = 'oldest';
		sort.dispatchEvent(new dom.window.Event('change'));
		await vi.waitFor(() => expect(typeof releaseOld).toBe('function'));
		doc.querySelector('[data-role="chips"] [data-cat="vehicle"]').click();
		await vi.waitFor(() => expect(ids(doc)).toEqual([2]));
		releaseOld();
		await new Promise((r) => setTimeout(r, 20));
		expect(ids(doc)).toEqual([2]);
	});

	it('no match shows the designed empty-filter state naming the search, and Clear brings every prop back', async () => {
		const doc = await load((u) => (u.searchParams.get('q')
			? { props: [], next_cursor: null, stats: STATS }
			: { props: [prop(5)], next_cursor: null, stats: STATS }));
		await vi.waitFor(() => expect(cards(doc).length).toBe(1));
		const search = doc.querySelector('[data-role="search"]');
		search.value = 'zeppelin';
		search.dispatchEvent(new dom.window.Event('input'));
		await vi.waitFor(() => expect(visible(doc.querySelector('[data-role="empty-search"]'))).toBe(true), { timeout: 2000 });
		expect(doc.querySelector('[data-role="empty-search-detail"]').textContent).toMatch(/zeppelin/);
		expect(visible(doc.querySelector('[data-role="end"]'))).toBe(false);
		doc.querySelector('[data-role="clear-search"]').click();
		await vi.waitFor(() => expect(cards(doc).length).toBe(1));
		expect(search.value).toBe('');
		expect(calls.at(-1).searchParams.get('q')).toBeNull();
	});
});

describe('/forged cards', () => {
	it('show the rendered thumbnail as a sized lazy image and load no 3D viewer for it', async () => {
		const doc = await load(() => ({
			props: [prop(5, { thumb_url: 'https://three.ws/cdn/forge/thumb/forged-5.webp' })],
			next_cursor: null,
			stats: STATS,
		}));
		await vi.waitFor(() => expect(cards(doc).length).toBe(1));
		const card = cards(doc)[0];
		const img = card.querySelector('img.ch-card-img');
		expect(img.getAttribute('src')).toBe('https://three.ws/cdn/forge/thumb/forged-5.webp');
		expect(img.getAttribute('width')).toBe('512');
		expect(img.getAttribute('height')).toBe('512');
		expect(img.getAttribute('decoding')).toBe('async');
		expect(card.querySelector('model-viewer')).toBeNull();
	});

	it('a thumbnail that fails to load falls back to the 3D viewer', async () => {
		const doc = await load(() => ({
			props: [prop(5, { thumb_url: 'https://three.ws/cdn/forge/thumb/forged-5.webp' })],
			next_cursor: null,
			stats: STATS,
		}));
		await vi.waitFor(() => expect(cards(doc).length).toBe(1));
		cards(doc)[0].querySelector('img.ch-card-img').dispatchEvent(new dom.window.Event('error'));
		const mv = cards(doc)[0].querySelector('model-viewer');
		expect(mv.getAttribute('src')).toBe('https://three.ws/cdn/forge/nvidia/5.glb');
		expect(mv.getAttribute('loading')).toBe('lazy');
		expect(mv.hasAttribute('inert')).toBe(true);
	});

	it('a model that fails to load becomes a designed tile with the download still offered', async () => {
		const doc = await load(() => ({ props: [prop(5)], next_cursor: null, stats: STATS }));
		await vi.waitFor(() => expect(cards(doc).length).toBe(1));
		const card = cards(doc)[0];
		card.querySelector('model-viewer').dispatchEvent(new dom.window.Event('error'));
		expect(card.querySelector('model-viewer')).toBeNull();
		const tile = card.querySelector('.ch-card-fail');
		expect(tile.textContent).toMatch(/preview could not load/i);
		expect(card.querySelector('a[download]').getAttribute('href')).toBe('https://three.ws/cdn/forge/nvidia/5.glb');
	});
});

describe('/forged renders hostile feed text as text', () => {
	const HOSTILE = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>" onmouseover="x';

	it('prompt, category, payer and price never become markup or attributes', async () => {
		const doc = await load(() => ({
			props: [prop(5, {
				prompt: HOSTILE,
				category: '"><svg onload=alert(1)>',
				payer_short: '<b>bold</b>',
				price_usdc: '<i>1</i>',
			})],
			next_cursor: null,
			stats: { ...STATS, categories: { '"><svg onload=alert(1)>': 1 } },
		}));
		await vi.waitFor(() => expect(cards(doc).length).toBe(1));
		const card = cards(doc)[0];
		expect(card.querySelector('script, svg, b, i, img[onerror]')).toBeNull();
		expect(doc.querySelector('[data-role="chips"] svg')).toBeNull();
		for (const el of card.querySelectorAll('*')) {
			for (const a of el.attributes) expect(a.name.startsWith('on')).toBe(false);
		}
		expect(card.querySelector('.ch-card-name').textContent).toBe(HOSTILE);
		expect(card.querySelector('.fg-receipt-payer').textContent).toBe('<b>bold</b>');
		expect(dom.window.__pwned).toBeUndefined();
	});

	it('a URL that is not http(s) or same-origin never reaches an href or src', async () => {
		const doc = await load(() => ({
			props: [prop(5, {
				glb_url: 'javascript:alert(1)',
				thumb_url: 'javascript:alert(2)',
				explorer_url: 'javascript:alert(3)',
			})],
			next_cursor: null,
			stats: STATS,
		}));
		await vi.waitFor(() => expect(cards(doc).length).toBe(1));
		const card = cards(doc)[0];
		for (const el of card.querySelectorAll('[href], [src]')) {
			expect(el.getAttribute('href') || '').not.toMatch(/javascript:/i);
			expect(el.getAttribute('src') || '').not.toMatch(/javascript:/i);
			expect(decodeURIComponent(el.getAttribute('href') || '')).not.toMatch(/javascript:/i);
		}
	});
});
