import { describe, it, expect } from 'vitest';
import {
	CLOSED_PRODUCTS,
	PRODUCT_CLOSED_ERROR,
	ProductClosedError,
	assertProductClosed,
	closedProduct,
	closedProductMessage,
	isProductClosedError,
	listClosedProducts,
	refuseClosedProduct,
} from '../api/_lib/closed-products.js';

function fakeRes() {
	const res = {
		statusCode: 0,
		headers: {},
		body: '',
		setHeader(k, v) {
			this.headers[k.toLowerCase()] = v;
		},
		getHeader(k) {
			return this.headers[k.toLowerCase()];
		},
		end(b) {
			this.body = b ?? '';
		},
	};
	return res;
}

describe('closed products', () => {
	it('every product says why it closed and how money still gets out', () => {
		for (const p of listClosedProducts()) {
			expect(p.key).toMatch(/^[a-z0-9_]+$/);
			expect(p.title.length).toBeGreaterThan(3);
			expect(p.why.length).toBeGreaterThan(20);
			expect(p.stillOpen.length).toBeGreaterThan(20);
			expect(CLOSED_PRODUCTS[p.key]).toBeTruthy();
		}
	});

	it('the list cannot be changed at runtime', () => {
		expect(Object.isFrozen(CLOSED_PRODUCTS)).toBe(true);
		expect(() => {
			'use strict';
			CLOSED_PRODUCTS.vaults = undefined;
		}).toThrow();
	});

	it('an unknown key fails loudly instead of refusing nothing', () => {
		expect(() => closedProduct('vualts')).toThrow(/unknown closed product/);
	});

	it('refuses with 451 product_closed and tells the client what still works', () => {
		const res = fakeRes();
		refuseClosedProduct(res, 'vaults');
		expect(res.statusCode).toBe(451);
		const body = JSON.parse(res.body);
		expect(body.error).toBe(PRODUCT_CLOSED_ERROR);
		expect(body.product).toBe('vaults');
		expect(body.error_description).toContain('nothing was charged or sent');
		expect(body.still_open).toContain('redeem');
		expect(body.info_path).toBe('/legal/closed-products');
		expect(res.headers['cache-control']).toBe('no-store');
	});

	it('the library error carries the same status, code and message', () => {
		let caught;
		try {
			assertProductClosed('gacha');
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(ProductClosedError);
		expect(caught.status).toBe(451);
		expect(isProductClosedError(caught)).toBe(true);
		expect(caught.message).toBe(closedProductMessage('gacha'));
		expect(isProductClosedError(new Error('x'))).toBe(false);
	});
});
