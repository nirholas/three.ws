// @vitest-environment jsdom
//
// The community strip on /forge ("Fresh from the Forge") is written by
// src/forge-showcase.js. On 2026-12-08, /forge?lang=ar and ?lang=de showed the
// strip in English: the script rewrote the section's sub-copy in bare English
// over the markup's translated sentence (and, by changing it, made the i18n
// runtime stand back from that element for good), and every card line it
// built (time ago, Details, Remix, the vote button's label, the category badge,
// the count, the empty and error states) was a hard-coded English string.
//
// These tests run the real module against a stubbed feed and a German runtime.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const DE = {
	'forge.ui.showcase_sub_fresh': 'Was andere gerade geschmiedet haben.',
	'forge.ui.showcase_sub_top': 'Die meistgewählten Modelle dieser Woche.',
	'forge.ui.showcase_sort_fresh': 'Neu',
	'forge.ui.showcase_sort_top': 'Top der Woche',
	'forge.ui.showcase_sort_label': 'Community-Modelle sortieren',
	'forge.ui.showcase_details': 'Details ansehen',
	'forge.ui.showcase_remix': 'Remixen',
	'forge.ui.showcase_recent.other': '{{count}} neue',
	'forge.ui.showcase_vote_add_label.other': 'Hochwählen: {{count}} Stimmen',
	'forge.ui.showcase_error_title': 'Community-Feed nicht geladen',
	'forge.ui.slot_retry': 'Erneut versuchen',
	'forge.avatar': 'Avatar (DE)',
};

const runtime = (table) => ({
	getLocale: () => 'de',
	t: (key, vars = {}) =>
		table[key] === undefined ? key : table[key].replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? '')),
});

const FEED = {
	enabled: true,
	creations: [
		{
			id: 'c1',
			prompt: 'a brass pocket watch, open lid',
			glb_url: 'https://example.invalid/c1.glb',
			preview_image_url: 'https://example.invalid/c1.webp',
			backend: 'trellis_selfhost',
			model_category: 'avatar',
			vote_count: 3,
			created_at: new Date(Date.now() - 5 * 60_000).toISOString(),
		},
		{
			id: 'c2',
			prompt: 'a ceramic teapot, glossy glaze',
			glb_url: 'https://example.invalid/c2.glb',
			preview_image_url: 'https://example.invalid/c2.webp',
			backend: 'trellis_selfhost',
			vote_count: 2,
			created_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
		},
	],
};

function mount() {
	document.body.innerHTML = `
		<section id="showcase" class="is-hidden">
			<div class="showcase-head-right"><a class="showcase-view-all" href="/gallery">View all</a></div>
			<p class="showcase-sub" data-i18n-html="forge.what_other_people_just_forged_open_one">What other people just forged.</p>
			<div class="creations-grid" id="showcase-grid"></div>
			<span id="showcase-count"></span>
		</section>`;
}

async function load(feedResponse) {
	vi.stubGlobal('fetch', vi.fn(async () => feedResponse));
	// jsdom has no media queries; a touch device skips the hover preview.
	vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
	await import('../src/forge-showcase.js');
	await vi.waitFor(() => {
		const grid = document.getElementById('showcase-grid');
		expect(grid.getAttribute('aria-busy')).toBeNull();
	});
}

const ok = (body) => ({ ok: true, status: 200, json: async () => body });

describe('the Forge community strip reads in the reader language', () => {
	beforeEach(() => {
		vi.resetModules();
		mount();
	});
	afterEach(() => {
		delete globalThis.threewsI18n;
		vi.unstubAllGlobals();
	});

	it('writes the sub-copy, the sort tabs and every card line through the catalog', async () => {
		globalThis.threewsI18n = runtime(DE);
		await load(ok(FEED));

		const sub = document.querySelector('#showcase .showcase-sub');
		expect(sub.textContent).toBe(DE['forge.ui.showcase_sub_fresh']);
		// The script owns the line now; the catalog pass must not put the markup's sentence back.
		expect(sub.hasAttribute('data-i18n-html')).toBe(false);

		const tabs = [...document.querySelectorAll('.showcase-sort-btn')].map((b) => b.textContent);
		expect(tabs).toEqual(['Neu', 'Top der Woche']);
		expect(document.querySelector('.showcase-sort').getAttribute('aria-label')).toBe('Community-Modelle sortieren');

		const card = document.querySelector('#showcase-grid > *');
		const text = card.textContent;
		expect(text).toContain('Details ansehen');
		expect(text).toContain('Remixen');
		expect(text).toContain('Avatar (DE)');
		expect(text).not.toMatch(/\b\d+m ago\b/);
		expect(text).toContain(new Intl.RelativeTimeFormat('de', { numeric: 'auto', style: 'short' }).format(-5, 'minute'));
		expect(card.querySelector('.showcase-vote').getAttribute('aria-label')).toBe('Hochwählen: 3 Stimmen');
		expect(document.getElementById('showcase-count').textContent).toBe('2 neue');
	});

	it('rewrites the strip in the new language when the catalog lands after the feed', async () => {
		await load(ok(FEED));
		expect(document.querySelector('.showcase-remix').textContent).toBe('Details');

		globalThis.threewsI18n = runtime(DE);
		window.dispatchEvent(new CustomEvent('i18n:change', { detail: { locale: 'de' } }));

		expect(document.querySelector('.showcase-remix').textContent).toBe('Details ansehen');
		expect(document.querySelector('#showcase .showcase-sub').textContent).toBe(DE['forge.ui.showcase_sub_fresh']);
		expect(document.querySelector('.showcase-sort-btn').textContent).toBe('Neu');
	});

	it('shows the feed error and its retry button in the reader language', async () => {
		globalThis.threewsI18n = runtime(DE);
		await load({ ok: false, status: 503, json: async () => ({}) });
		const grid = document.getElementById('showcase-grid');
		expect(grid.querySelector('.tws-es-title').textContent).toBe('Community-Feed nicht geladen');
		expect(grid.querySelector('[data-sk-action="showcase-retry"]').textContent).toBe('Erneut versuchen');
	});

	// The real runtime answers a key its locale lacks with the English catalog
	// value. Arabic translates the markup's earlier sentence but not yet the
	// newer one this script writes, so the strip read in English (seen in a real
	// browser on /forge?lang=ar at 390 px, 2026-12-08).
	it('keeps the translated earlier sentence while a locale lacks the newer one', async () => {
		const en = JSON.parse(readFileSync(`${process.cwd()}/public/locales/en.json`, 'utf8'));
		const lookup = (table, key) => key.split('.').reduce((o, k) => (o == null ? undefined : o[k]), table);
		const AR = 'ما قام الآخرون بإنشائه للتو. افتح واحدًا في العارض، أو <strong>Remix</strong> موجهه واجعله خاصًا بك.';
		const ar = { forge: { what_other_people_just_forged_open_one: AR } };
		globalThis.threewsI18n = {
			getLocale: () => 'ar',
			t: (key) => lookup(ar, key) ?? lookup(en, key) ?? key,
		};
		await load(ok(FEED));
		expect(document.querySelector('#showcase .showcase-sub').innerHTML).toBe(AR);
	});

	it('falls back to complete English with no runtime at all', async () => {
		await load(ok(FEED));
		expect(document.querySelector('#showcase .showcase-sub').innerHTML).toBe(
			'What other people just forged. Open one in the viewer, <strong>Remix</strong> its prompt, or <strong>upvote</strong> the best.',
		);
		expect(document.getElementById('showcase-count').textContent).toBe('2 recent');
		expect(document.querySelector('.showcase-vote').getAttribute('aria-label')).toBe('Upvote: 3 votes');
	});
});
