// @vitest-environment jsdom
// The cost line under Generate (renderQuote in src/forge-keep.js) is redrawn
// every time the estimate is: once for the catalog, again for the lane timings,
// the access read and the locale. On production /forge on 2026-12-08 that sent
// GET /api/forge-quote four times on every load with the same query, each one a
// fresh round trip, because the requests overlap and the browser cache cannot
// answer a request still in flight. The answer is the same for 30 seconds (the
// endpoint says private, max-age=30), so one request serves them all.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/three-access.js', () => ({ attachTierPass: (h) => h, getTierPass: async () => null }));
vi.mock('../src/shared/forge-paid-proofs.js', () => ({ forgetPaidProof: () => {} }));
vi.mock('../src/forge-errors.js', () => ({ describeForgeError: () => '' }));

const QUOTE = { generation: { model: 'free' } };

function okResponse(body) {
	return { ok: true, status: 200, json: async () => body };
}

async function freshModule() {
	vi.resetModules();
	return import('../src/forge-keep.js');
}

let el;
beforeEach(() => {
	document.body.innerHTML = '<p id="forge-quote" hidden></p>';
	el = document.getElementById('forge-quote');
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('renderQuote', () => {
	it('asks the server once when the same quote is drawn several times in a row', async () => {
		const fetch = vi.fn(async () => okResponse(QUOTE));
		vi.stubGlobal('fetch', fetch);
		const { renderQuote } = await freshModule();
		const opts = { tier: 'standard', path: 'image', backend: 'trellis_selfhost' };
		await Promise.all([renderQuote(el, opts), renderQuote(el, opts), renderQuote(el, opts), renderQuote(el, opts)]);
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(el.textContent).toBe('Free to generate');
		expect(el.hidden).toBe(false);
		await renderQuote(el, opts);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('asks again for a different engine, tier or input', async () => {
		const fetch = vi.fn(async () => okResponse(QUOTE));
		vi.stubGlobal('fetch', fetch);
		const { renderQuote } = await freshModule();
		await renderQuote(el, { tier: 'standard', path: 'image', backend: 'trellis_selfhost' });
		await renderQuote(el, { tier: 'high', path: 'image', backend: 'trellis_selfhost' });
		await renderQuote(el, { tier: 'high', path: 'image', backend: 'trellis_selfhost', images: true });
		expect(fetch).toHaveBeenCalledTimes(3);
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([
			'/api/forge-quote?tier=standard&path=image&backend=trellis_selfhost',
			'/api/forge-quote?tier=high&path=image&backend=trellis_selfhost',
			'/api/forge-quote?tier=high&path=image&backend=trellis_selfhost&images=1',
		]);
	});

	it('asks again once the 30 second answer has expired', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		const fetch = vi.fn(async () => okResponse(QUOTE));
		vi.stubGlobal('fetch', fetch);
		const { renderQuote } = await freshModule();
		const opts = { tier: 'standard', path: 'text' };
		await renderQuote(el, opts);
		vi.setSystemTime(Date.now() + 29_000);
		await renderQuote(el, opts);
		expect(fetch).toHaveBeenCalledTimes(1);
		vi.setSystemTime(Date.now() + 2_000);
		await renderQuote(el, opts);
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it('does not keep a failure: the next draw asks again and shows the line', async () => {
		const fetch = vi
			.fn()
			.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
			.mockResolvedValueOnce(okResponse(QUOTE));
		vi.stubGlobal('fetch', fetch);
		const { renderQuote } = await freshModule();
		const opts = { tier: 'standard', path: 'text' };
		await renderQuote(el, opts);
		expect(el.hidden).toBe(true);
		expect(el.textContent).toBe('');
		await renderQuote(el, opts);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(el.textContent).toBe('Free to generate');
	});

	it('still draws the newest choice when an older answer arrives last', async () => {
		let releaseSlow;
		const slow = new Promise((r) => (releaseSlow = r));
		const fetch = vi.fn(async (url) => {
			if (url.includes('tier=standard')) {
				await slow;
				return okResponse(QUOTE);
			}
			return okResponse({ generation: { model: 'byok' } });
		});
		vi.stubGlobal('fetch', fetch);
		const { renderQuote } = await freshModule();
		const first = renderQuote(el, { tier: 'standard', path: 'text' });
		await renderQuote(el, { tier: 'high', path: 'text' });
		releaseSlow();
		await first;
		expect(el.textContent).toBe('Billed to your own vendor key, free on three.ws');
	});
});
