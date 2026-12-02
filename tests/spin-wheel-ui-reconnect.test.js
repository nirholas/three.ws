// @vitest-environment jsdom
//
// The Wheel of Fortune with the room socket down. Meetup #3 client audit
// (failure states): a spin request sent through a dead socket had its `false`
// ignored, and the modal sat on its spinner forever. Spins are free (paid spins
// are closed, docs/closed-products.md), so the honest answer is that nothing
// was spent and the player can try again once the world is back.

import { describe, it, expect, beforeEach, vi } from 'vitest';

function makeNet() {
	const handlers = new Map();
	return {
		live: true,
		frees: 0,
		on(event, fn) {
			if (!handlers.has(event)) handlers.set(event, new Set());
			handlers.get(event).add(fn);
			return () => handlers.get(event)?.delete(fn);
		},
		emit(event, ...args) { for (const fn of [...(handlers.get(event) || [])]) fn(...args); },
		isLive() { return this.live; },
		spinInfo() { return this.live; },
		spinFree() { if (!this.live) return false; this.frees++; return true; },
	};
}

// jsdom has no 2D canvas; the wheel only draws, so a context that accepts and
// ignores every call is enough to construct it. It stays for the whole file: a
// queued animation frame can draw after a test ends.
const noop = () => {};
const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 0 }) : noop), set: () => true });
vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);

const statusText = () => document.querySelector('.kg-spin-status')?.textContent || '';

let mod;
beforeEach(async () => {
	document.body.innerHTML = '';
	vi.resetModules();
	mod = await import('../src/game/spin-wheel-ui.js');
});

describe('free spin with a dropped socket', () => {
	it('says nothing was spent instead of spinning forever', () => {
		const net = makeNet();
		const w = mod.openSpinWheel({ net });
		net.emit('spinInfo', { segments: [], now: 1000, nextFreeSpinAt: 0, avgLevel: 10, minLevel: 1, eligible: true, paidAvailable: false, paidClosed: true });
		net.live = false;
		w._free();
		expect(net.frees).toBe(0);
		expect(w.busy).toBe(false);
		expect(statusText()).toMatch(/Nothing was spent/i);
		w._teardown();
	});

	it('spins once the world is back', () => {
		const net = makeNet();
		const w = mod.openSpinWheel({ net });
		net.emit('spinInfo', { segments: [], now: 1000, nextFreeSpinAt: 0, avgLevel: 10, minLevel: 1, eligible: true, paidAvailable: false, paidClosed: true });
		w._free();
		expect(net.frees).toBe(1);
		expect(w.phase).toBe('spinning');
		w._teardown();
	});
});
