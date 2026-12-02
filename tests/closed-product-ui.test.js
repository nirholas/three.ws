// @vitest-environment jsdom
import { test, expect } from 'vitest';
import { isProductClosed, renderClosedNotice, mountClosedNotice, noticeFromResponse, CLOSED_COPY } from '../src/shared/closed-product.js';
import { CLOSED_PRODUCTS } from '../api/_lib/closed-products.js';

const body = { error: 'product_closed', error_description: 'Closed.', product: 'vaults', title: 'Agent vaults', still_open: 'Redeem.', info_path: '/legal/closed-products' };

test('isProductClosed matches only the closed error', () => {
	expect(isProductClosed(body)).toBe(true);
	expect(isProductClosed({ error: 'nope' })).toBe(false);
	expect(isProductClosed(null)).toBe(false);
});

test('notice is a labelled status region with a link to the info page', () => {
	const el = renderClosedNotice(body);
	expect(el.getAttribute('role')).toBe('status');
	expect(el.textContent).toContain('Agent vaults is closed');
	expect(el.textContent).toContain('Redeem.');
	expect(el.querySelector('a').getAttribute('href')).toBe('/legal/closed-products');
});

test('a 451 response renders the notice and leaves the response readable', async () => {
	const target = document.createElement('div');
	const res = new Response(JSON.stringify(body), { status: 451 });
	expect(await noticeFromResponse(target, res)).toBe(true);
	expect(target.querySelector('[role=status]')).not.toBeNull();
	expect((await res.json()).product).toBe('vaults');
	expect(await noticeFromResponse(target, new Response('{}', { status: 500 }))).toBe(false);
});

test('bundled copy matches the server list for every key it carries', () => {
	for (const [key, c] of Object.entries(CLOSED_COPY)) {
		expect(CLOSED_PRODUCTS[key], key).toBeTruthy();
		expect(c.title).toBe(CLOSED_PRODUCTS[key].title);
		expect(c.still_open).toBe(CLOSED_PRODUCTS[key].stillOpen);
	}
	const t = document.createElement('div');
	t.innerHTML = '<button>Open</button>';
	mountClosedNotice(t, 'gacha');
	expect(t.querySelector('button')).toBeNull();
});
