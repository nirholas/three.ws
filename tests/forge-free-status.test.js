// @vitest-environment jsdom
//
// The free generation status line on /forge, /forge-studio and the homepage
// (src/forge-free-status.js): what it says for each answer, that a failed check
// is never shown as an outage, and that it only refreshes while it is looked at.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mountFreeStatus } from '../src/forge-free-status.js';
import { freeStatusCopy, FREE_STATUS_CODES } from '../src/forge-free-status-copy.js';

const answer = (code, state) => ({ ok: true, json: async () => ({ code, state }) });
const flush = () => vi.advanceTimersByTimeAsync(0);
const setHidden = (hidden) => {
	Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
	document.dispatchEvent(new Event('visibilitychange'));
};

let el;
let stop;
const mount = async (fetchImpl) => {
	stop = mountFreeStatus(el, { fetchImpl, refreshMs: 1000 });
	await flush();
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
	document.body.innerHTML = '<div data-forge-free-status></div>';
	el = document.body.firstElementChild;
});
afterEach(() => {
	stop?.();
	delete document.hidden;
	vi.useRealTimers();
});

describe('free status line', () => {
	it('says it is checking until the first answer', async () => {
		stop = mountFreeStatus(el, { fetchImpl: () => new Promise(() => {}) });
		expect(el.dataset.tone).toBe('checking');
		expect(el.textContent).toContain('Checking free generation');
	});

	it.each([
		['ready', 'healthy', 'ok'],
		['busy', 'degraded', 'warn'],
		['down', 'unavailable', 'bad'],
	])('shows %s as %s in words, not only colour', async (code, state, tone) => {
		await mount(vi.fn(async () => answer(code, state)));
		expect(el.dataset.tone).toBe(tone);
		expect(el.textContent).toContain(freeStatusCopy(code).headline);
		expect(el.textContent).toContain(freeStatusCopy(code).advice);
	});

	it('offers local generation only when no free engine can take a photo', async () => {
		await mount(vi.fn(async () => answer('down', 'unavailable')));
		const button = el.querySelector('a.local-offer-btn[data-local-generate]');
		expect(button.getAttribute('href')).toBe('/forge-local');
		expect(button.textContent).toBe('Generate on your computer instead (free, uses your GPU)');
		stop();
		await mount(vi.fn(async () => answer('text_only', 'degraded')));
		expect(el.querySelector('a[data-local-generate]')).not.toBeNull();
		stop();
		await mount(vi.fn(async () => answer('busy', 'degraded')));
		expect(el.querySelector('a')).toBeNull();
	});

	it('links to the photo tab only where the page has none', async () => {
		await mount(vi.fn(async () => answer('photos_only', 'degraded')));
		expect(el.querySelector('a').getAttribute('href')).toBe('/forge?mode=image');
		stop();
		document.body.insertAdjacentHTML('beforeend', '<button data-mode="image"></button>');
		await mount(vi.fn(async () => answer('photos_only', 'degraded')));
		expect(el.querySelector('a')).toBeNull();
	});

	it.each([
		['the request fails', async () => { throw new TypeError('offline'); }],
		['the server refuses', async () => ({ ok: false, json: async () => ({}) })],
		['the body is not a status', async () => ({ ok: true, json: async () => null })],
	])('says it could not check, not that free generation is down, when %s', async (_, fetchImpl) => {
		await mount(fetchImpl);
		expect(el.dataset.tone).toBe('unknown');
		expect(el.textContent).toContain('You can still try to generate.');
	});

	it('refreshes while in view, stops while hidden, and catches up on return', async () => {
		const fetchImpl = vi.fn(async () => answer('ready', 'healthy'));
		await mount(fetchImpl);
		await vi.advanceTimersByTimeAsync(1000);
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		setHidden(true);
		await vi.advanceTimersByTimeAsync(5000);
		expect(fetchImpl).toHaveBeenCalledTimes(2);
		fetchImpl.mockImplementation(async () => answer('down', 'unavailable'));
		setHidden(false);
		await flush();
		expect(fetchImpl).toHaveBeenCalledTimes(3);
		expect(el.dataset.tone).toBe('bad');
	});
});

describe('where it appears', () => {
	const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
	const read = (rel) => readFileSync(path.join(root, rel), 'utf8');

	it('is on the Forge, Studio and home pages, each with the module that fills it', () => {
		for (const page of ['pages/forge.html', 'pages/forge-studio.html', 'pages/home.html']) {
			expect(read(page).match(/data-forge-free-status/g), page).toHaveLength(1);
		}
		for (const page of ['pages/forge.html', 'pages/forge-studio.html']) expect(read(page)).toContain('src="/src/forge-free-status.js"');
		expect(read('src/home-forge.js')).toMatch(/^import .*'\.\/forge-free-status\.js';$/m);
	});

	it('has distinct copy for every code', () => {
		expect(new Set(FREE_STATUS_CODES.map((c) => freeStatusCopy(c).headline)).size).toBe(FREE_STATUS_CODES.length);
	});
});
