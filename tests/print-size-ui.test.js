// @vitest-environment jsdom
//
// The print size field as a buyer uses it, in both places it appears.
//
// The slicer hand-off used to offer five fixed millimetre sizes and the
// Craftcloud panel offered none (it always priced the automatic size), so a
// buyer who measures in inches could not ask for a 2 in figure anywhere, and
// a Craftcloud price was for a size they never saw. These tests drive the
// real DOM code; only the network is answered locally.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderSlicerHandoff } from '../src/slicer-handoff.js';
import { craftcloudErrorMessage, renderCraftcloudPrint } from '../src/craftcloud-print.js';

const ID = '5b1e8c21-6516-4741-ab2b-1efc838c0cdc';

function type(input, value) {
	input.value = value;
	input.dispatchEvent(new Event('input', { bubbles: true }));
	input.dispatchEvent(new Event('change', { bubbles: true }));
}

function pick(select, value) {
	select.value = value;
	select.dispatchEvent(new Event('change', { bubbles: true }));
}

let host;
beforeEach(() => {
	localStorage.clear();
	host = document.createElement('div');
	document.body.appendChild(host);
	globalThis.CSS ??= { escape: (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`) };
});
afterEach(() => {
	host.remove();
	vi.unstubAllGlobals();
});

describe('slicer hand-off size field', () => {
	it('sends an inch size as tenths of a millimetre in every link', () => {
		renderSlicerHandoff(host, { creationId: ID, origin: 'https://three.ws' });
		pick(host.querySelector('.psf-unit'), 'in');
		type(host.querySelector('.psf-input'), '2');
		const stl = host.querySelector('a[data-format="stl"]');
		expect(stl.getAttribute('href')).toBe(`https://three.ws/api/slicer/${ID}/50.8mm/model.stl`);
		expect(host.querySelector('.psf-note').textContent).toBe('Longest side 2 in (50.8 mm). Volume and price scale with it.');
		expect(localStorage.getItem('three.ws:print-unit')).toBe('in');
	});

	it('keeps the size when the unit changes, rewriting the number', () => {
		renderSlicerHandoff(host, { creationId: ID, origin: 'https://three.ws' });
		pick(host.querySelector('.psf-unit'), 'mm');
		type(host.querySelector('.psf-input'), '80');
		pick(host.querySelector('.psf-unit'), 'in');
		expect(host.querySelector('.psf-input').value).toBe('3.15');
		expect(host.querySelector('a[data-format="stl"]').getAttribute('href')).toContain('/80mm/');
	});

	it('makes the downloads and slicer buttons inert and says why for a size no printer can make', () => {
		renderSlicerHandoff(host, { creationId: ID, origin: 'https://three.ws' });
		pick(host.querySelector('.psf-unit'), 'mm');
		type(host.querySelector('.psf-input'), '900');
		const note = host.querySelector('.psf-note');
		expect(note.textContent).toBe('Pick a size from 5 mm to 500 mm.');
		expect(note.classList.contains('is-error')).toBe(true);
		expect(host.querySelector('.psf-input').getAttribute('aria-invalid')).toBe('true');
		for (const a of host.querySelectorAll('a[data-format]')) {
			expect(a.hasAttribute('href')).toBe(false);
			expect(a.getAttribute('aria-disabled')).toBe('true');
		}
		for (const b of host.querySelectorAll('[data-slicer]')) expect(b.disabled).toBe(true);

		type(host.querySelector('.psf-input'), '');
		expect(host.querySelector('a[data-format="stl"]').getAttribute('href')).toBe(`https://three.ws/api/slicer/${ID}/model.stl`);
		for (const b of host.querySelectorAll('[data-slicer]')) expect(b.disabled).toBe(false);
	});

	it('explains text it cannot read as a length', () => {
		renderSlicerHandoff(host, { creationId: ID, origin: 'https://three.ws' });
		pick(host.querySelector('.psf-unit'), 'mm');
		type(host.querySelector('.psf-input'), 'big');
		expect(host.querySelector('.psf-note').textContent).toMatch(/Type a length such as 80 or 3 in/);
	});
});

describe('Craftcloud panel', () => {
	const okBody = {
		estimate: true,
		currency: 'EUR',
		countryCode: 'DE',
		countryName: 'Germany',
		sizeMm: 50.8,
		sizeMode: 'requested',
		vendorCount: 1,
		quoteCount: 1,
		allComplete: true,
		shipsToRegion: true,
		quotes: [{ vendorId: 'shop-a', materialLabel: 'PLA', price: 9.5, currency: 'EUR', shipping: { price: 4, currency: 'EUR', deliveryTime: '3-5' } }],
		uploadPageUrl: 'https://craftcloud3d.com/upload',
		stlFileName: 'a-test-cube-50.8mm.stl',
		voucherApplied: false,
	};

	it('sends the size and country the buyer picked and labels the prices as estimates in their currency', async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(okBody), { status: 200, headers: { 'content-type': 'application/json' } }));
		vi.stubGlobal('fetch', fetchMock);
		renderCraftcloudPrint(host, { creationId: ID });
		pick(host.querySelector('.psf-unit'), 'in');
		type(host.querySelector('.psf-input'), '2');
		pick(host.querySelector('.ccp-select'), 'DE');
		host.querySelector('[data-role="go"]').click();
		await vi.waitFor(() => expect(host.querySelector('.ccp-table')).toBeTruthy());

		expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ creationId: ID, country: 'DE', sizeMm: 50.8 });
		const summary = host.querySelector('.ccp-summary').textContent;
		expect(summary).toMatch(/^Estimate /);
		expect(summary).toMatch(/in EUR, shipping to Germany, at 2 in \(50.8 mm\) on the longest side/);
		expect(host.querySelector('.ccp-caption').textContent).toMatch(/Estimated prices in EUR/);
		expect(host.querySelector('.ccp-price').textContent).toMatch(/€|EUR/);
		expect(localStorage.getItem('three.ws:print-country')).toBe('DE');
	});

	it('shows the server sentence for a failure and offers the sized STL instead', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				new Response(JSON.stringify({ error: 'craftcloud_timeout', error_description: 'Craftcloud took too long to price this model.', retryable: true }), { status: 504 }),
			),
		);
		renderCraftcloudPrint(host, { creationId: ID });
		pick(host.querySelector('.psf-unit'), 'mm');
		type(host.querySelector('.psf-input'), '80');
		host.querySelector('[data-role="go"]').click();
		await vi.waitFor(() => expect(host.querySelector('.ccp-error')).toBeTruthy());
		expect(host.querySelector('.ccp-error').textContent).toBe('Craftcloud took too long to price this model.');
		expect(host.querySelector('.ccp-next a[download]').getAttribute('href')).toContain(`/api/slicer/${ID}/80mm/model.stl`);
		expect(host.querySelector('[data-role="retry"]')).toBeTruthy();
	});

	it('says no shop ships there rather than listing prices nobody can receive', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...okBody, countryName: 'Antarctica', shipsToRegion: false }), { status: 200 })));
		renderCraftcloudPrint(host, { creationId: ID });
		host.querySelector('[data-role="go"]').click();
		await vi.waitFor(() => expect(host.querySelector('.ccp-summary')).toBeTruthy());
		expect(host.querySelector('.ccp-summary').textContent).toMatch(/none in Craftcloud's network ships to Antarctica/);
		expect(host.querySelector('.ccp-table')).toBeNull();
	});

	it('lists a material once with the colors it comes in, and ranks a shop that cannot ship last', async () => {
		const body = {
			...okBody,
			vendorCount: 2,
			quoteCount: 2,
			quotes: [
				{ vendorId: 'far-shop', materialLabel: 'SLS Nylon PA12 Standard', price: 3, currency: 'EUR', shipping: null, colorCount: 1, colors: [{ name: 'Solid White', code: '#fcf9f9' }] },
				{
					vendorId: 'shop-a',
					materialLabel: 'PLA Standard',
					price: 9.5,
					currency: 'EUR',
					shipping: { price: 4, currency: 'EUR', deliveryTime: '3-5' },
					colorCount: 3,
					colors: [
						{ name: 'Light Blue', code: '#9fc5e8' },
						{ name: 'Red', code: '#cc0000' },
						{ name: 'White', code: 'url(x)' },
					],
				},
			],
		};
		vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
		renderCraftcloudPrint(host, { creationId: ID });
		host.querySelector('[data-role="go"]').click();
		await vi.waitFor(() => expect(host.querySelector('.ccp-table')).toBeTruthy());
		expect(host.querySelector('.ccp-summary').textContent).toMatch(/2 shops quoted 2 materials/);
		const rows = [...host.querySelectorAll('.ccp-table tbody tr')];
		expect(rows.map((r) => r.cells[0].textContent)).toEqual(['shop-a', 'far-shop']);
		expect(rows[0].classList.contains('is-cheapest')).toBe(true);
		expect(rows[0].querySelector('.ccp-colors').textContent).toMatch(/3 colors, from Light Blue/);
		const swatches = [...rows[0].querySelectorAll('.ccp-swatch')];
		expect(swatches.map((s) => s.title)).toEqual(['Light Blue', 'Red', 'White']);
		expect(swatches[2].getAttribute('style')).not.toContain('url(');
		expect(rows[1].querySelector('.ccp-colors').textContent).toBe('Solid White');
		expect(rows[1].cells[3].textContent).toMatch(/does not ship to Germany/);
	});

	it('will not ask for a price at a size no shop can make', () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		renderCraftcloudPrint(host, { creationId: ID });
		pick(host.querySelector('.psf-unit'), 'mm');
		type(host.querySelector('.psf-input'), '2');
		expect(host.querySelector('[data-role="go"]').disabled).toBe(true);
		host.querySelector('[data-role="go"]').click();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('words failures that never reached the server', () => {
		expect(craftcloudErrorMessage({ error: 'unsupported_region', error_description: 'Pick a country.' }, 422)).toBe('Pick a country.');
		expect(craftcloudErrorMessage(null, 429)).toMatch(/Wait a minute/);
		expect(craftcloudErrorMessage(null, 500)).toMatch(/HTTP 500/);
	});
});
