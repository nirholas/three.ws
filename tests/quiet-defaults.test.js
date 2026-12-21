/**
 * What a visitor sees before they ask for anything (owner request, 2026-12-21):
 * no walking companion and no "Getting started" pill in the corner.
 *
 *   1. nav.js only retired companions carrying the old auto-start flag, so a
 *      browser saved as "on" without that flag kept the avatar on every page.
 *   2. The guide mounted its pill on every page until the visitor hid it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');
const GUIDE = read('public/getting-started.js');
const NAV = read('public/nav.js');
const retire = NAV.match(/function retireSavedCompanion\w*\(\) \{[\s\S]*?\n\}/)?.[0]
	|| NAV.match(/function retireCompanionAutoStart\(\) \{[\s\S]*?\n\}/)[0];

const ENABLED = 'walk:companion:enabled';

function page(url = 'https://three.ws/create', storage = {}) {
	const { window } = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
		runScripts: 'outside-only',
		url,
	});
	for (const [k, v] of Object.entries(storage)) window.localStorage.setItem(k, v);
	return window;
}

async function bootGuide(storage) {
	const win = page(undefined, storage);
	win.twsCornerStack = { mount: (n) => win.document.body.appendChild(n) };
	if (win.document.readyState === 'loading') {
		await new Promise((r) => win.addEventListener('DOMContentLoaded', r, { once: true }));
	}
	win.eval(GUIDE);
	await styled(win);
	return win;
}

// The guide mounts once its stylesheet settles; JSDOM never fetches it.
async function styled(win) {
	win.document.querySelectorAll('link[rel="stylesheet"]').forEach((l) => l.dispatchEvent(new win.Event('load')));
	await new Promise((r) => setTimeout(r, 0));
}

const visible = (win, sel) => {
	const n = win.document.querySelector(sel);
	return !!n && !n.closest('[hidden]');
};

describe('walk companion is off until asked for', () => {
	const run = (win) => win.eval(`(${retire})()`);

	it('turns off a companion saved as on without the auto-start flag', () => {
		const win = page(undefined, { [ENABLED]: '1' });
		run(win);
		expect(win.localStorage.getItem(ENABLED)).toBeNull();
	});

	it('resets once, so turning it on afterwards sticks', () => {
		const win = page(undefined, { [ENABLED]: '1' });
		run(win);
		win.localStorage.setItem(ENABLED, '1');
		run(win);
		expect(win.localStorage.getItem(ENABLED)).toBe('1');
	});

	it('keeps an explicit off', () => {
		const win = page(undefined, { [ENABLED]: '0', 'walk:companion:auto': '1' });
		run(win);
		expect(win.localStorage.getItem(ENABLED)).toBe('0');
		expect(win.localStorage.getItem('walk:companion:auto')).toBeNull();
	});
});

describe('Getting started pill is hidden until asked for', () => {
	it('does not mount for a new visitor', async () => {
		const win = await bootGuide();
		expect(win.document.querySelector('.twg-root')).toBeNull();
	});

	it('does not mount for a visitor who left the old panel open', async () => {
		const win = await bootGuide({ 'tws-guide:open': '1' });
		expect(win.document.querySelector('.twg-root')).toBeNull();
	});

	it('still records progress while hidden', async () => {
		const win = await bootGuide();
		win.__twsGuide.complete('create');
		expect(win.__twsGuide.progress().create).toBeGreaterThan(0);
	});

	it('opens on request, stays on the next page, and "Hide this" removes it', async () => {
		const win = await bootGuide();
		win.__twsGuide.open();
		await styled(win);
		expect(visible(win, '.twg-panel')).toBe(true);

		const saved = Object.fromEntries(Object.entries(win.localStorage));
		const next = await bootGuide(saved);
		expect(visible(next, '.twg-panel')).toBe(true);

		[...next.document.querySelectorAll('.twg-link')].find((b) => b.textContent === 'Hide this').click();
		expect(visible(next, '.twg-root')).toBe(false);
		const after = await bootGuide(Object.fromEntries(Object.entries(next.localStorage)));
		expect(after.document.querySelector('.twg-root')).toBeNull();
	});

	it('is reachable from the command palette', () => {
		expect(read('public/search.js')).toMatch(/title: 'Getting started checklist'/);
	});
});
