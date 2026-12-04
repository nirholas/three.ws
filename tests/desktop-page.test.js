import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPS, NATIVE_APPS, ALL_APPS } from '../src/desktop/apps.js';
import { isInternalPath } from '../src/desktop/layout.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');
const vercel = JSON.parse(read('vercel.json'));

describe('desktop page', () => {
	const html = read('pages/desktop.html');

	it('lists every windowed app as a crawlable link', () => {
		// Seasonal apps (src/desktop/seasonal.js) exist for one weekend; a static link would outlive them.
		for (const app of APPS.filter((a) => !a.seasonal)) expect(html, app.title).toContain(`href="${app.href}"`);
		expect(html).toContain('href="/classic"');
		expect(html).toContain('href="/desktop?world=1"');
		expect(html).toContain('href="/"');
	});

	it('only registers apps with same-origin paths and unique ids', () => {
		for (const a of APPS) expect(isInternalPath(a.href), a.id).toBe(true);
		const ids = ALL_APPS.map((a) => a.id);
		expect(new Set(ids).size).toBe(ids.length);
		NATIVE_APPS.forEach((a) => expect(a.native).toBe(true));
	});

	it('is canonical at /desktop now that / is the model archive', () => {
		expect(html).toContain('<link rel="canonical" href="https://three.ws/desktop" />');
	});

	it('honours the saved classic-view preference', () => {
		expect(html).toContain("localStorage.getItem('tws:view')==='classic'");
		expect(html).toContain("localStorage.setItem('tws:view','desktop')");
	});
});

describe('desktop routing', () => {
	const route = (src) => vercel.routes.find((r) => r.src === src);
	it('serves the desktop at /desktop, the model archive at / and the previous homepage at /classic', () => {
		expect(route('/').dest).toBe('/front.html');
		expect(route('/desktop/?').dest).toBe('/desktop.html');
		expect(route('/classic/?').dest).toBe('/home.html');
	});
	it('offers the way back from the classic page', () => {
		expect(read('pages/home.html')).toContain('href="/desktop?view=desktop"');
	});
});
