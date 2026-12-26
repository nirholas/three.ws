// @vitest-environment jsdom
//
// "Generate on your computer instead" (src/forge-local-offer.js): when a failed
// generation offers it, and that it then outranks Try again on every page.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createLocalOffer, failedForNoFreeLane, statusHasNoFreeLane, localOfferLabel } from '../src/forge-local-offer.js';

const LABEL = 'Generate on your computer instead (free, uses your GPU)';
const DOWN = { state: 'unavailable', code: 'down', accepts: { text: false, photo: false } };
const READY = { state: 'healthy', code: 'ready', accepts: { text: true, photo: true } };

describe('failedForNoFreeLane', () => {
	it.each(['free_lane_unavailable', 'provider_busy', 'generation_unavailable', 'no_engine_in_region', 'unconfigured', 'storage_unavailable'])('%s', (code) => {
		expect(failedForNoFreeLane({ code })).toBe(true);
	});

	it.each(['rate_limited', 'daily_limit_reached', 'image_not_usable', 'insufficient_credits', 'needs_key', 'generation_failed', undefined])(
		'not %s',
		(code) => {
			expect(failedForNoFreeLane({ code })).toBe(false);
		},
	);

	it('counts named alternatives only when none is free', () => {
		const isFree = (id) => id === 'nvidia';
		expect(failedForNoFreeLane({ code: 'provider_busy', retryBackends: ['nvidia', 'trellis'] }, isFree)).toBe(false);
		expect(failedForNoFreeLane({ code: 'generation_failed', retryBackends: ['trellis'] }, isFree)).toBe(true);
		expect(failedForNoFreeLane({ code: 'provider_busy', retryBackends: ['trellis'] })).toBe(false);
	});
});

describe('statusHasNoFreeLane', () => {
	it('reads the verdict for the input the person used', () => {
		const textOnly = { code: 'text_only', accepts: { text: true, photo: false } };
		expect(statusHasNoFreeLane(textOnly, 'photo')).toBe(true);
		expect(statusHasNoFreeLane(textOnly, 'text')).toBe(false);
		expect(statusHasNoFreeLane(DOWN, 'text')).toBe(true);
		expect(statusHasNoFreeLane(READY, 'photo')).toBe(false);
		// A status that could not be read says nothing about the engines.
		expect(statusHasNoFreeLane(null, 'photo')).toBe(false);
	});
});

describe('the offer in an error panel', () => {
	let host;
	let link;
	let retry;
	const make = (opts = {}) =>
		createLocalOffer({
			host,
			retry,
			primaryClass: 'btn--primary',
			secondaryClass: 'btn--ghost',
			readStatus: vi.fn(async () => READY),
			...opts,
		});

	beforeEach(() => {
		document.body.innerHTML = `<div id="panel">
			<div id="offer" hidden><a class="btn btn--primary" href="/forge-local">${LABEL}</a><p class="local-offer__note"></p></div>
			<button class="btn btn--primary" id="retry">Try again</button>
		</div><textarea></textarea>`;
		host = document.getElementById('offer');
		link = host.querySelector('a');
		retry = document.getElementById('retry');
	});
	afterEach(() => vi.restoreAllMocks());

	it('leads the panel and takes focus when the answer names no free engine', async () => {
		const readStatus = vi.fn();
		retry.focus();
		await make({ readStatus }).consider({ code: 'generation_unavailable' });
		expect(host.hidden).toBe(false);
		expect(link.className).toBe('btn btn--primary');
		expect(retry.className).toBe('btn btn--ghost');
		expect(document.activeElement).toBe(link);
		expect(readStatus).not.toHaveBeenCalled();
	});

	it('leaves focus with a reader who is typing', async () => {
		document.querySelector('textarea').focus();
		await make().consider({ code: 'generation_unavailable' });
		expect(document.activeElement.tagName).toBe('TEXTAREA');
	});

	it('asks the health verdict about any other failure', async () => {
		await make().consider({ code: 'generation_failed' });
		expect(host.hidden).toBe(true);
		expect(retry.className).toBe('btn btn--primary');
		await make({ readStatus: async () => DOWN }).consider({ code: 'generation_failed' });
		expect(host.hidden).toBe(false);
		expect(retry.className).toBe('btn btn--ghost');
	});

	it('drops a late verdict once the panel has moved on, and hands Try again its rank back', async () => {
		let answer;
		const offer = make({ readStatus: () => new Promise((r) => (answer = r)) });
		const pending = offer.consider({ code: 'generation_failed' });
		offer.hide();
		answer(DOWN);
		await pending;
		expect(host.hidden).toBe(true);

		await offer.consider({ code: 'unconfigured' });
		offer.hide();
		expect(host.hidden).toBe(true);
		expect(retry.className).toBe('btn btn--primary');
	});

	it('keeps Try again primary on a device that cannot build, and says why', async () => {
		vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15) Mobile');
		await make().consider({ code: 'generation_unavailable' });
		expect(host.hidden).toBe(false);
		expect(link.className).toBe('btn btn--ghost');
		expect(retry.className).toBe('btn btn--primary');
		expect(host.textContent).toContain('It needs a laptop or desktop.');
	});
});

describe('where it appears', () => {
	const read = (rel) => readFileSync(path.resolve(import.meta.dirname, '..', rel), 'utf8');

	it.each([
		['pages/forge.html', 2],
		['pages/forge-studio.html', 2],
		['pages/home.html', 1],
	])('%s carries the button with the shared label', (page, count) => {
		const doc = new DOMParser().parseFromString(read(page), 'text/html');
		const links = [...doc.querySelectorAll('a[data-local-generate]')];
		expect(links).toHaveLength(count);
		for (const a of links) {
			expect(a.textContent).toBe(localOfferLabel());
			expect(a.getAttribute('href')).toBe('/forge-local');
		}
		expect(localOfferLabel()).toBe(LABEL);
	});
});
