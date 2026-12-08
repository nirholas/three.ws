// @vitest-environment jsdom
// The coin page's domain suggestions spend the registrar's daily lookup quota
// (300 calls). The panel fetched the moment every /coin/:id page rendered,
// including the many page views that never scroll to it, so by 2026-12-08 the
// quota read 432 of 300 used and every visitor got a quota-exhausted 429.
// It now waits until the panel is about to scroll into view.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const suggest = vi.fn(async () => ({ results: [{ domain: 'orbit.xyz', registrationUsd: 2 }] }));
vi.mock('../src/domains/api.js', () => ({
	domainsApi: { suggest },
	esc: (s) => String(s),
	fmtUsd: (n) => `$${n}`,
}));

let observers;
class FakeObserver {
	constructor(cb, opts) {
		this.cb = cb;
		this.opts = opts;
		this.targets = [];
		observers.push(this);
	}
	observe(el) {
		this.targets.push(el);
	}
	disconnect() {
		this.targets = [];
	}
	fire(isIntersecting) {
		this.cb(this.targets.map((target) => ({ target, isIntersecting })), this);
	}
}

beforeEach(() => {
	observers = [];
	suggest.mockClear();
	vi.stubGlobal('IntersectionObserver', FakeObserver);
});
afterEach(() => vi.unstubAllGlobals());

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('mountDomainSuggestions', () => {
	it('does not call the registrar until the panel nears the viewport', async () => {
		const { mountDomainSuggestions } = await import('../src/domains/suggest-panel.js');
		const el = document.createElement('section');
		mountDomainSuggestions(el, 'Orbit');
		await flush();
		expect(suggest).not.toHaveBeenCalled();
		expect(el.textContent).toContain('Domains for Orbit');

		observers[0].fire(false);
		await flush();
		expect(suggest).not.toHaveBeenCalled();

		observers[0].fire(true);
		await flush();
		expect(suggest).toHaveBeenCalledTimes(1);
		expect(el.textContent).toContain('orbit.xyz');

		observers[0].fire(true);
		await flush();
		expect(suggest).toHaveBeenCalledTimes(1);
	});

	it('loads right away where IntersectionObserver is unavailable', async () => {
		vi.stubGlobal('IntersectionObserver', undefined);
		const { mountDomainSuggestions } = await import('../src/domains/suggest-panel.js');
		const el = document.createElement('section');
		await mountDomainSuggestions(el, 'Orbit');
		expect(suggest).toHaveBeenCalledTimes(1);
	});
});
