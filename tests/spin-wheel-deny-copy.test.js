// @vitest-environment jsdom
//
// Paid Wheel of Fortune spins are closed (paid_spins, docs/closed-products.md):
// paying for a spin of a prize wheel is a game of chance. The world server
// refuses every paid prep with reason product_closed, so the modal must never
// offer a paid button, never listen for a paid-spin quote, and must read a
// product_closed refusal as "closed, your free spin still works" rather than a
// retryable error.

import { describe, it, expect, beforeAll, vi } from 'vitest';

const subscribed = new Set();

function makeNet() {
	return {
		on: (event) => {
			subscribed.add(event);
			return () => {};
		},
		isLive: () => true,
		spinInfo: () => true,
		requestProfile: () => true,
	};
}

let wheel;
beforeAll(async () => {
	const noop = () => {};
	const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 0 }) : noop), set: () => true });
	vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
	const mod = await import('../src/game/spin-wheel-ui.js');
	wheel = mod.openSpinWheel({ net: makeNet() });
});

describe('spin wheel with paid spins closed', () => {
	it('shows the closed notice where the paid button was', () => {
		expect(document.querySelector('.kg-spin-paid')).toBeNull();
		const notice = document.querySelector('.kg-spin-actions [data-closed-product="paid_spins"]');
		expect(notice).not.toBeNull();
		expect(notice.textContent).toMatch(/free spin every 12 hours/i);
		expect(notice.querySelector('a')?.getAttribute('href')).toBe('/legal/closed-products');
	});

	it('never listens for a paid-spin quote', () => {
		expect(subscribed.has('spinInfo')).toBe(true);
		expect(subscribed.has('spinPrep')).toBe(false);
	});

	it('reads a product_closed refusal as closed, pointing at the free spin, with no retry', () => {
		const text = wheel._denyText({ reason: 'product_closed', product: 'paid_spins' });
		expect(text).toMatch(/closed/i);
		expect(text).toMatch(/free spin/i);
		expect(text).not.toMatch(/briefly|try again|right now|not switched on/i);
	});
});
