// @vitest-environment jsdom
// The Send to printer menu (src/slicer-handoff.js): every app gets the link and
// the file type it opens, and the page says what happened.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLICERS, buildSlicerLink, mountSendToPrinter, mountSlicerMenuItems, renderSlicerHandoff } from '../src/slicer-handoff.js';

const ID = '5b1e8c21-6516-4741-ab2b-1efc838c0cdc';
const FILE = 'https://three.ws/plate-1.stl';
const enc = encodeURIComponent(FILE);

let host;
let clicked;
beforeEach(() => {
	vi.useFakeTimers();
	localStorage.clear();
	host = document.body.appendChild(document.createElement('div'));
	clicked = [];
	vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
		clicked.push(this.getAttribute('href'));
	});
	// jsdom has no popovers: the menu is simply always in the page.
	const matches = Element.prototype.matches;
	vi.spyOn(Element.prototype, 'matches').mockImplementation(function (q) {
		return q === ':popover-open' ? false : matches.call(this, q);
	});
});
afterEach(() => {
	host.remove();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const names = () => [...host.querySelectorAll('[data-slicer]')].map((b) => b.dataset.slicer);
const agent = (ua) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);

describe('slicer links', () => {
	it('uses the form each app registers', () => {
		const links = Object.fromEntries(Object.keys(SLICERS).map((id) => [id, buildSlicerLink(id, FILE)]));
		expect(links).toEqual({
			orca: `orcaslicer://open?file=${enc}`,
			bambu: `bambustudio://open?file=${enc}`,
			cura: `cura://open?file=${enc}`,
			creality: `crealityprintlink://open?file=${enc}`,
			elegoo: `elegooslicer://open?file=${enc}`,
			snapmaker: `snapmaker-orca://open?file=${enc}`,
			flash: `orcaflashforge://open?file=${enc}`,
			lychee: `lycheeslicer://open/${enc}`,
			preform: `preform://open?file=${enc}`,
		});
		expect(buildSlicerLink('bambu', FILE, { mac: true })).toBe(`bambustudioopen://${enc}`);
		expect(buildSlicerLink('orca', FILE, { mac: true })).toBe(links.orca);
	});
});

describe('Send to printer', () => {
	const fileUrl = (format) => `https://three.ws/plate-1.${format}`;

	it('sends Bambu Studio a 3MF, on a Mac through its Mac link, and remembers the choice', async () => {
		agent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)');
		mountSendToPrinter(host, { fileUrl });
		host.querySelector('[data-slicer="bambu"]').click();
		expect(clicked).toEqual([`bambustudioopen://${encodeURIComponent('https://three.ws/plate-1.3mf')}`]);
		window.dispatchEvent(new Event('blur'));
		await vi.advanceTimersByTimeAsync(0);
		expect(host.querySelector('[role="status"]').textContent).toMatch(/^Sent to Bambu Studio/);
		mountSendToPrinter(host, { fileUrl });
		expect(names()[0]).toBe('bambu');
		expect(names()).toHaveLength(9);
	});

	it('offers the file and the install page when the app does not open', async () => {
		agent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
		mountSendToPrinter(host, { fileUrl });
		host.querySelector('[data-slicer="preform"]').click();
		expect(clicked[0]).toMatch(/^preform:.*plate-1\.stl$/);
		await vi.advanceTimersByTimeAsync(2500);
		const status = host.querySelector('[role="status"]');
		expect(status.textContent).toMatch(/^PreForm did not open\..*3\.66/);
		expect(status.querySelector('a[download]').getAttribute('href')).toBe(FILE);
	});

	it('leaves PreForm out on Linux, where it does not exist', () => {
		agent('Mozilla/5.0 (X11; Linux x86_64)');
		mountSendToPrinter(host, { fileUrl });
		expect(names()).not.toContain('preform');
	});

	it('sends the painted 3MF to every app once colors are picked', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { headers: { 'x-slicer-filaments': '1C2C6C:0.6,BC3424:0.4' } })));
		renderSlicerHandoff(host, { creationId: ID, origin: 'https://three.ws' });
		const colors = host.querySelector('[data-role="colors"]');
		colors.value = '2';
		colors.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.advanceTimersByTimeAsync(0);
		host.querySelector('[data-slicer="orca"]').click();
		expect(decodeURIComponent(clicked[0])).toBe(`orcaslicer://open?file=https://three.ws/api/slicer/${ID}/2color/model.3mf`);
		vi.unstubAllGlobals();
	});

	it('shows in the export menu only for a stored model', () => {
		const items = mountSlicerMenuItems(host);
		expect(host.querySelector('.export-item')).toBeNull();
		items.setCreation(ID);
		expect(host.querySelector('.export-item').getAttribute('role')).toBe('menuitem');
		expect(host.querySelector(`a[href="/print?creation=${ID}"]`)).not.toBeNull();
		items.setCreation(null);
		expect(host.querySelector('.export-item')).toBeNull();
	});
});
