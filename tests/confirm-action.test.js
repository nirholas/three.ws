// @vitest-environment jsdom
//
// The shared confirm dialog that replaced native confirm() on destructive
// actions. Guards the contract every call site relies on: it resolves true only
// on a real confirmation, user text never becomes HTML, a hold-to-confirm
// button cannot be completed by a quick click, and assistive tech has a
// two-step path that needs no timing gesture.

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import {
	confirmAction,
	attachHold,
	litSegments,
	holdSecondsLeft,
	DEFAULT_HOLD_MS,
	HOLD_SEGMENTS,
} from '../src/shared/confirm-action.js';

beforeAll(() => {
	// jsdom has no showModal(); give <dialog> the open/close behaviour Modal uses.
	if (!HTMLDialogElement.prototype.showModal) {
		HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
		HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
	}
});

// Drive requestAnimationFrame by hand so a hold's progress is exact.
let frames = [];
let now = 0;
function step(toMs) {
	now = toMs;
	const due = frames;
	frames = [];
	for (const cb of due) cb(now);
}

beforeEach(() => {
	document.body.innerHTML = '';
	frames = [];
	now = 0;
	vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length; });
	vi.spyOn(globalThis, 'cancelAnimationFrame').mockImplementation(() => { frames = []; });
	vi.spyOn(performance, 'now').mockImplementation(() => now);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

const settle = () => new Promise((r) => setTimeout(r, 260)); // Modal's 200ms exit transition

describe('pure helpers', () => {
	it('lights segments in proportion to progress and clamps', () => {
		expect(litSegments(0)).toBe(0);
		expect(litSegments(0.5)).toBe(HOLD_SEGMENTS / 2);
		expect(litSegments(0.99)).toBe(HOLD_SEGMENTS - 1);
		expect(litSegments(1)).toBe(HOLD_SEGMENTS);
		expect(litSegments(7)).toBe(HOLD_SEGMENTS);
		expect(litSegments(-1)).toBe(0);
		expect(litSegments(NaN)).toBe(0);
	});

	it('counts down the seconds left on a hold', () => {
		expect(holdSecondsLeft(0, 1200)).toBe('1.2');
		expect(holdSecondsLeft(0.5, 1200)).toBe('0.6');
		expect(holdSecondsLeft(1, 1200)).toBe('0.0');
		expect(holdSecondsLeft(3, 1200)).toBe('0.0');
	});
});

describe('confirmAction dialog', () => {
	it('resolves true when the confirm button is clicked', async () => {
		const p = confirmAction({ title: 'Revoke this session?', confirmLabel: 'Revoke' });
		const ok = document.querySelector('[data-act="confirm"]');
		expect(ok.textContent).toBe('Revoke');
		ok.click();
		await settle();
		await expect(p).resolves.toBe(true);
		expect(document.querySelector('dialog')).toBeNull();
	});

	it('resolves false on Cancel', async () => {
		const p = confirmAction({ title: 'Remove?' });
		document.querySelector('[data-act="cancel"]').click();
		await settle();
		await expect(p).resolves.toBe(false);
	});

	it('resolves false on Escape (the dialog cancel event)', async () => {
		const p = confirmAction({ title: 'Remove?' });
		document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
		await settle();
		await expect(p).resolves.toBe(false);
	});

	it('renders the title and message as text, never as HTML', async () => {
		const evil = '<img src=x onerror="window.__pwned=1">';
		const p = confirmAction({ title: `Delete "${evil}"?`, message: evil });
		expect(document.querySelector('dialog img')).toBeNull();
		expect(document.querySelector('.tws-modal-title').textContent).toContain(evil);
		expect(document.querySelector('.tws-confirm-message').textContent).toBe(evil);
		document.querySelector('[data-act="cancel"]').click();
		await settle();
		await p;
	});

	it('opens a danger dialog on Cancel as an alertdialog', async () => {
		const p = confirmAction({ title: 'Delete?', tone: 'danger', hold: true, confirmLabel: 'Delete' });
		expect(document.activeElement?.dataset.act).toBe('cancel');
		expect(document.querySelector('dialog').getAttribute('role')).toBe('alertdialog');
		expect(document.querySelector('[data-act="confirm"]').textContent).toContain('Hold to delete');
		document.querySelector('[data-act="cancel"]').click();
		await settle();
		await expect(p).resolves.toBe(false);
	});

	it('does not confirm a hold dialog on a single quick click', async () => {
		const p = confirmAction({ title: 'Delete?', tone: 'danger', hold: true, confirmLabel: 'Delete' });
		const ok = document.querySelector('[data-act="confirm"]');
		ok.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
		step(100);
		ok.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
		ok.click();
		await new Promise((r) => setTimeout(r, 0));
		expect(document.querySelector('dialog')).not.toBeNull();
		document.querySelector('[data-act="cancel"]').click();
		await settle();
		await expect(p).resolves.toBe(false);
	});

	it('confirms a hold dialog once the hold completes', async () => {
		const p = confirmAction({ title: 'Delete?', tone: 'danger', hold: true, confirmLabel: 'Delete' });
		const ok = document.querySelector('[data-act="confirm"]');
		ok.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
		step(DEFAULT_HOLD_MS + 16);
		await settle();
		await expect(p).resolves.toBe(true);
	});
});

describe('attachHold', () => {
	function setup(opts = {}) {
		const button = document.createElement('button');
		document.body.appendChild(button);
		const onComplete = vi.fn();
		const announce = vi.fn();
		const ctl = attachHold(button, { label: 'Delete', holdMs: 1200, onComplete, announce, ...opts });
		const lit = () => button.querySelectorAll('.tws-confirm-seg[data-on]').length;
		return { button, onComplete, announce, ctl, lit };
	}

	it('fills the segmented bar while held and completes at the end', () => {
		const { button, onComplete, lit } = setup();
		button.dispatchEvent(new PointerEvent('pointerdown', { button: 0 }));
		step(600);
		expect(lit()).toBe(HOLD_SEGMENTS / 2);
		expect(button.textContent).toContain('Keep holding 0.6s');
		expect(onComplete).not.toHaveBeenCalled();
		step(1200);
		expect(onComplete).toHaveBeenCalledTimes(1);
		expect(lit()).toBe(HOLD_SEGMENTS);
		expect(button.dataset.state).toBe('done');
		expect(button.getAttribute('aria-disabled')).toBe('true');
	});

	it('drains instead of completing when released early', () => {
		const { button, onComplete, lit, ctl } = setup();
		button.dispatchEvent(new PointerEvent('pointerdown', { button: 0 }));
		step(900);
		button.dispatchEvent(new PointerEvent('pointerup'));
		expect(ctl.state).toBe('idle');
		step(1000);
		step(1400);
		expect(lit()).toBe(0);
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('ignores right and middle mouse buttons', () => {
		const { button, ctl } = setup();
		button.dispatchEvent(new PointerEvent('pointerdown', { button: 2 }));
		expect(ctl.state).toBe('idle');
	});

	it('holds with the keyboard, and key repeat does not restart the hold', () => {
		const { button, onComplete } = setup();
		button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', cancelable: true }));
		step(700);
		button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', repeat: true, cancelable: true }));
		step(1250);
		expect(onComplete).toHaveBeenCalledTimes(1);
	});

	it('cancels a keyboard hold on keyup and when focus leaves', () => {
		const { button, onComplete, ctl } = setup();
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
		step(500);
		button.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', cancelable: true }));
		expect(ctl.state).toBe('idle');
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
		step(900);
		button.dispatchEvent(new FocusEvent('blur'));
		expect(ctl.state).toBe('idle');
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('gives assistive tech a two-step path: a bare click arms, a second confirms', () => {
		const { button, onComplete, announce, ctl } = setup();
		button.click();
		expect(ctl.state).toBe('armed');
		expect(button.textContent).toContain('Activate again to delete');
		expect(announce).toHaveBeenCalledWith(expect.stringContaining('Activate again'));
		expect(onComplete).not.toHaveBeenCalled();
		button.click();
		expect(onComplete).toHaveBeenCalledTimes(1);
	});

	it('disarms when the second activation does not come in time', () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { button, onComplete, ctl } = setup();
		button.click();
		expect(ctl.state).toBe('armed');
		vi.advanceTimersByTime(6001);
		expect(ctl.state).toBe('idle');
		button.click();
		expect(ctl.state).toBe('armed');
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('swallows the click that follows a short press, then still honours a later bare click', async () => {
		const { button, onComplete, ctl } = setup();
		button.dispatchEvent(new PointerEvent('pointerdown', { button: 0 }));
		step(80);
		button.dispatchEvent(new PointerEvent('pointerup'));
		button.click();
		expect(ctl.state).not.toBe('armed');
		await new Promise((r) => setTimeout(r, 0));
		button.click();
		expect(ctl.state).toBe('armed');
		expect(onComplete).not.toHaveBeenCalled();
	});

	it('does not leave an early Enter release stuck so the next bare click is lost', async () => {
		const { button, ctl } = setup();
		button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
		step(200);
		button.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', cancelable: true }));
		await new Promise((r) => setTimeout(r, 0));
		button.click();
		expect(ctl.state).toBe('armed');
	});
});
