// @vitest-environment jsdom
//
// The free generation status line on the generation pages outside Forge itself:
// Daily Forge and the Workbench. /forge, /forge-studio and the homepage are
// covered in tests/forge-free-status.test.js.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountFreeStatus } from '../src/forge-free-status.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (rel) => new DOMParser().parseFromString(readFileSync(path.join(root, rel), 'utf8'), 'text/html');
const PAGES = ['pages/daily.html', 'pages/workbench.html'];

let stop;
afterEach(() => {
	stop?.();
	stop = null;
	document.body.replaceChildren();
});

async function show(page, body) {
	const el = document.importNode(load(page).querySelector('[data-forge-free-status]'), true);
	document.body.replaceChildren(el);
	stop = mountFreeStatus(el, { fetchImpl: async () => ({ ok: true, json: async () => body }) });
	await vi.waitFor(() => expect(el.dataset.tone).not.toBe('checking'));
	return el;
}

describe('free status line on other generation pages', () => {
	it.each(PAGES)('%s has one line and the module that fills it', (page) => {
		const doc = load(page);
		expect(doc.querySelectorAll('[data-forge-free-status]')).toHaveLength(1);
		expect(doc.querySelectorAll('script[type="module"][src="/src/forge-free-status.js"]')).toHaveLength(1);
	});

	it('sits under the Daily Forge prompt and above the Workbench Generate button', () => {
		expect(load(PAGES[0]).querySelector('#ask').nextElementSibling.matches('[data-forge-free-status]')).toBe(true);
		expect(load(PAGES[1]).querySelector('#wb-run').previousElementSibling.matches('[data-forge-free-status]')).toBe(true);
	});

	it('sends a prompt-only page to Forge for a photo, but not the Workbench, which takes one', async () => {
		const photosOnly = { state: 'degraded', code: 'photos_only', accepts: { text: false, photo: true } };
		expect((await show(PAGES[0], photosOnly)).querySelector('a').getAttribute('href')).toBe('/forge?mode=image');
		stop();
		expect((await show(PAGES[1], photosOnly)).querySelector('a')).toBeNull();
	});

	it.each(PAGES)('%s offers local generation when free generation is down', async (page) => {
		const el = await show(page, { state: 'unavailable', code: 'down', accepts: { text: false, photo: false } });
		expect(el.dataset.tone).toBe('bad');
		expect(el.querySelector('a').getAttribute('href')).toBe('/forge-local');
	});
});
