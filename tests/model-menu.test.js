// @vitest-environment jsdom
// The "..." menu on model cards (src/model-menu.js): what it offers for each
// kind of model, and what happens when a printing app does or does not open.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { modelMenuButton, openModelMenu } from '../src/model-menu.js';
import { SLICERS } from '../src/slicer-handoff.js';
import { slicerIconHtml } from '../src/slicer-icons.js';

const ID = '5b1e8c21-6516-4741-ab2b-1efc838c0cdc';
let open = false;
let clicked;

// jsdom has no popovers: this is the part of one the menu relies on.
const toggle = (menu, state) => {
	open = state === 'open';
	for (const type of ['beforetoggle', 'toggle']) menu.dispatchEvent(Object.assign(new Event(type), { newState: state }));
};
beforeEach(() => {
	vi.useFakeTimers();
	localStorage.clear();
	clicked = [];
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
		clicked.push(this.getAttribute('href'));
	});
	const matches = Element.prototype.matches;
	vi.spyOn(Element.prototype, 'matches').mockImplementation(function (q) {
		return q === ':popover-open' ? open : matches.call(this, q);
	});
	HTMLElement.prototype.hidePopover = function () {
		toggle(this, 'closed');
	};
});
afterEach(() => {
	const menu = document.querySelector('.sp-menu');
	if (menu && open) toggle(menu, 'closed');
	document.querySelectorAll('.card, #tw-toast-region').forEach((el) => el.remove());
	delete HTMLElement.prototype.hidePopover;
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function show(model, name = 'Dragon') {
	const card = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'card' }));
	const button = card.appendChild(modelMenuButton({ name, className: 'x' }, model));
	button.click();
	toggle(button.popoverTargetElement, 'open');
	return { card, button, menu: button.popoverTargetElement };
}
const rows = (menu) => [...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent.replace('›', '').trim());
const row = (menu, text) => [...menu.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent.includes(text));

describe('model card menu', () => {
	it('offers every step for a model made here', () => {
		const { menu, button } = show({ creationId: ID, href: `/m/${ID}` });
		expect(rows(menu)).toEqual(['Open', 'Send to printer', 'Print and ship to me', 'Download STL', 'Copy link']);
		expect(row(menu, 'Print and ship').getAttribute('href')).toBe(`/print?creation=${ID}`);
		expect(row(menu, 'Download STL').getAttribute('href')).toMatch(new RegExp(`/api/slicer/${ID}/model\\.stl$`));
		expect(button.getAttribute('aria-label')).toBe('More actions for Dragon');
		expect(button.getAttribute('aria-expanded')).toBe('true');
	});

	it('offers no print file for a private model and says how to get one', () => {
		const { menu } = show({ creationId: ID, isPrivate: true });
		expect(rows(menu)).toEqual([]);
		expect(menu.textContent).toContain('Set it to Link only');
	});

	it('sends other models to the page that prints them, and offers nothing for one that is not free', () => {
		expect(rows(show({ href: '/models/1', printHref: '/print?listing=1' }).menu)).toEqual(['Open', 'Print this model', 'Copy link']);
		expect(rows(show({ href: '/models/2' }).menu)).toEqual(['Open', 'Copy link']);
	});

	it('serves the card it was opened from last, with one menu for the page', () => {
		const first = show({ creationId: ID, href: '/m/a' });
		const second = show({ href: '/models/2' }, 'Boat');
		expect(second.menu).toBe(first.menu);
		expect(first.button.getAttribute('aria-expanded')).toBe('false');
		expect(second.menu.getAttribute('aria-label')).toBe('More actions for Boat');
		expect(row(second.menu, 'Open').getAttribute('href')).toBe('/models/2');
	});

	it('does not open the card behind it', () => {
		const card = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'card' }));
		const opened = vi.fn();
		card.addEventListener('click', opened);
		card.appendChild(modelMenuButton({ name: 'A', className: 'x' }, { href: '/m/a' })).click();
		expect(opened).not.toHaveBeenCalled();
	});

	it('lists the apps, goes back, and hands Bambu Studio a 3MF', async () => {
		const { menu } = show({ creationId: ID, href: '/m/a' });
		row(menu, 'Send to printer').click();
		expect(rows(menu)[0]).toBe('‹ Back');
		expect(menu.querySelectorAll('[data-slicer]').length).toBeGreaterThanOrEqual(8);
		row(menu, 'Back').click();
		expect(rows(menu)).toContain('Copy link');

		row(menu, 'Send to printer').click();
		menu.querySelector('[data-slicer="bambu"]').click();
		expect(clicked).toHaveLength(1);
		expect(decodeURIComponent(clicked[0])).toMatch(/^bambustudio:\/\/open\?file=.*\/model\.3mf$/);
		window.dispatchEvent(new Event('blur'));
		await vi.advanceTimersByTimeAsync(0);
		expect(open).toBe(false);
		expect(document.getElementById('tw-toast-region').textContent).toContain('Sent to Bambu Studio');
	});

	it('explains an app that did not open, in the menu or, once that is closed, on the page', async () => {
		const { menu, button } = show({ creationId: ID });
		row(menu, 'Send to printer').click();
		menu.querySelector('[data-slicer="orca"]').click();
		expect(menu.textContent).toContain('Opening OrcaSlicer');
		await vi.advanceTimersByTimeAsync(3000);
		expect(menu.textContent).toContain('OrcaSlicer did not open');
		expect(menu.querySelector('a[download]').getAttribute('href')).toMatch(/model\.stl$/);
		expect(rows(menu)).toEqual(['‹ Back']);

		openModelMenu(button, { creationId: ID });
		toggle(menu, 'open');
		row(menu, 'Send to printer').click();
		menu.querySelector('[data-slicer="orca"]').click();
		menu.hidePopover();
		await vi.advanceTimersByTimeAsync(3000);
		expect(document.getElementById('tw-toast-region').textContent).toContain('OrcaSlicer did not open');
	});
});

describe('app icons', () => {
	it('gives every app a mark or its first letter', () => {
		for (const s of Object.values(SLICERS)) expect(slicerIconHtml(s)).toMatch(/<path d="[^"]+"|>[A-Z]<\/span>/);
	});
});
