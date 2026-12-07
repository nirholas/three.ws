// The community strip's state decision (src/forge-showcase-view.js). Each case
// is an answer /api/forge-gallery really gives.
import { describe, it, expect } from 'vitest';
import { showcaseView, dedupeCreations, SHOWCASE_MAX } from '../src/forge-showcase-view.js';

const creation = (id, prompt = `model ${id}`) => ({ id, prompt, glb_url: `https://three.ws/cdn/forge/${id}.glb` });

describe('showcaseView', () => {
	it('shows cards for a populated feed', () => {
		const view = showcaseView({ ok: true, sort: 'fresh', data: { enabled: true, creations: [creation(1), creation(2)] } });
		expect(view.kind).toBe('cards');
		expect(view.creations).toHaveLength(2);
	});

	// No durable store, or nothing forged yet: a first-time visitor never sees
	// a hollow strip.
	it('stays hidden when the deployment has no store or the fresh feed is empty', () => {
		expect(showcaseView({ ok: true, sort: 'fresh', data: { enabled: false, creations: [] } }).kind).toBe('hidden');
		expect(showcaseView({ ok: true, sort: 'fresh', data: { enabled: true, creations: [] } }).kind).toBe('hidden');
	});

	// On 2026-12-07 production answered Top this week with zero creations. The
	// strip used to hide itself, taking the Fresh/Top toggle with it, so one
	// click on "Top this week" removed the section with no way back.
	it('keeps the strip and its toggle when Top this week has no votes yet', () => {
		const view = showcaseView({ ok: true, sort: 'top', data: { enabled: true, creations: [], sort: 'top', window: 'week' } });
		expect(view.kind).toBe('empty-top');
	});

	// A 500 or 429 parsed to an error body, which has no `enabled`, so a server
	// failure looked exactly like an empty feed and the section vanished.
	it('shows the retryable error state for an HTTP error, not an empty strip', () => {
		expect(showcaseView({ ok: false, status: 503, sort: 'fresh', data: { error: 'unavailable' } }).kind).toBe('error');
		expect(showcaseView({ ok: false, status: 429, sort: 'top', data: {} }).kind).toBe('error');
	});
});

describe('dedupeCreations', () => {
	it('folds prompts that differ only in case and spacing', () => {
		const out = dedupeCreations([creation(1, 'A  Teapot'), creation(2, 'a teapot'), creation(3, 'a lamp')]);
		expect(out.map((c) => c.id)).toEqual([1, 3]);
	});

	it(`caps the strip at ${SHOWCASE_MAX}`, () => {
		const many = Array.from({ length: 30 }, (_, i) => creation(i));
		expect(dedupeCreations(many)).toHaveLength(SHOWCASE_MAX);
	});

	it('survives a missing list', () => {
		expect(dedupeCreations(undefined)).toEqual([]);
	});
});
