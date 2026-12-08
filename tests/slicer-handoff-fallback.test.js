// @vitest-environment jsdom
// What happens when a slicer deep link goes nowhere (src/slicer-handoff.js).
//
// A browser cannot ask whether an app is registered for orcaslicer:// or
// bambustudio://, so openInSlicer fires the link and watches for the page to
// lose focus. If nothing takes focus inside the hand-off window, the slicer is
// almost certainly not installed and the page must offer the file itself, with
// instructions, instead of a button that silently did nothing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SLICERS, missedHandoffHtml, openInSlicer } from '../src/slicer-handoff.js';

const FILE = 'https://three.ws/api/slicer/5b1e8c21-6516-4741-ab2b-1efc838c0cdc/50.8mm/model.stl';

describe('openInSlicer', () => {
	let clicked;
	beforeEach(() => {
		vi.useFakeTimers();
		clicked = [];
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
			clicked.push(this.getAttribute('href'));
		});
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('fires the slicer scheme and reports false when nothing takes focus, so the page can offer the file', async () => {
		const result = openInSlicer('orca', FILE);
		expect(clicked).toEqual([`orcaslicer://open?file=${encodeURIComponent(FILE)}`]);
		await vi.advanceTimersByTimeAsync(2500);
		await expect(result).resolves.toBe(false);
		expect(document.querySelector('a[href^="orcaslicer:"]')).toBeNull();
	});

	it('reports true when the slicer or the browser prompt takes focus', async () => {
		const result = openInSlicer('bambu', FILE);
		expect(clicked[0]).toMatch(/^bambustudio:\/\/open\?file=https%3A/);
		window.dispatchEvent(new Event('blur'));
		await expect(result).resolves.toBe(true);
	});

	it('reports true when the page is hidden by the app switch', async () => {
		const result = openInSlicer('orca', FILE);
		Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
		document.dispatchEvent(new Event('visibilitychange'));
		await expect(result).resolves.toBe(true);
		delete document.visibilityState;
	});
});

describe('missedHandoffHtml', () => {
	function render(slicer, url) {
		const p = document.createElement('p');
		p.innerHTML = missedHandoffHtml(slicer, url);
		return p;
	}

	it('links the installer and a direct download of the same file, with how to use it', () => {
		const p = render('orca', FILE);
		expect(p.textContent).toMatch(/^OrcaSlicer did not open\./);
		expect(p.textContent).toMatch(/drag it into any slicer/);
		const install = p.querySelector(`a[href="${SLICERS.orca.install}"]`);
		expect(install.textContent).toBe('get OrcaSlicer');
		expect(install.getAttribute('rel')).toBe('noopener');
		const download = p.querySelector('a[download]');
		expect(download.getAttribute('href')).toBe(FILE);
		expect(download.textContent).toBe('download the STL');
	});

	it('names a painted 3MF as a 3MF and works from the slicer record too', () => {
		const p = render(SLICERS.bambu, FILE.replace('model.stl', 'model.3mf'));
		expect(p.textContent).toMatch(/^Bambu Studio did not open\./);
		expect(p.querySelector('a[download]').textContent).toBe('download the 3MF');
	});

	it('escapes the file URL into the attribute', () => {
		const p = render('orca', 'https://three.ws/x"onmouseover="alert(1).stl');
		const download = p.querySelector('a[download]');
		expect(download.getAttribute('onmouseover')).toBeNull();
		expect(download.getAttribute('href')).toContain('"onmouseover=');
	});
});
