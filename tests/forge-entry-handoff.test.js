// Forge's other front doors (the homepage hero bar and chamber, /forge-spark)
// park the visitor's composer while they sign in, and bring it back once.
// src/forge-entry-handoff.js holds that storage logic; these tests pin it.

import { describe, it, expect } from 'vitest';
import {
	ENTRY_DRAFT_KEYS,
	entryReturnPath,
	entryAuthHref,
	saveEntryDraft,
	hasEntryDraft,
	takeEntryDraft,
	restoredEntryNote,
	installEntryDraftCapture,
	forgeHandoffUrl,
	promptFromQuery,
} from '../src/forge-entry-handoff.js';
import { SIGN_IN_DRAFT_KEY, SIGN_IN_DRAFT_TTL_MS } from '../src/forge-sign-in-return.js';

function memoryStorage() {
	const m = new Map();
	return {
		getItem: (k) => (m.has(k) ? m.get(k) : null),
		setItem: (k, v) => m.set(k, String(v)),
		removeItem: (k) => m.delete(k),
		keys: () => [...m.keys()],
	};
}

const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);

describe('return address', () => {
	it('returns to the composer on the same page', () => {
		expect(entryReturnPath({ pathname: '/', search: '' }, { hash: '#home-forge' })).toBe('/#home-forge');
		expect(entryReturnPath({ pathname: '/forge-spark', search: '' })).toBe('/forge-spark');
	});

	it('drops the flags that would start a generation on return, keeps the rest', () => {
		expect(entryReturnPath({ pathname: '/', search: '?prompt=a+fox&remix=1&ref=x' }, { hash: '#home-forge' })).toBe(
			'/?ref=x#home-forge',
		);
		expect(entryReturnPath({ pathname: '/', search: '?p=fox&auto=1&forge=1' })).toBe('/');
	});

	it('never builds an off-site or malformed return address', () => {
		expect(entryReturnPath({ pathname: '//evil.example', search: '' })).toBe('/');
		expect(entryReturnPath({ pathname: '/', search: '' }, { hash: '#"><script>' })).toBe('/');
		expect(entryReturnPath(null)).toBe('/');
	});

	it('builds sign-in and registration links that come back', () => {
		const loc = { pathname: '/', search: '?remix=1&prompt=x' };
		expect(entryAuthHref('login', loc, { hash: '#home-forge' })).toBe('/login?next=%2F%23home-forge');
		expect(entryAuthHref('register', loc, { hash: '#home-forge' })).toBe('/register?next=%2F%23home-forge');
	});
});

describe('draft round trip through sign-in', () => {
	it('restores the signed-out prompt and its options after sign-in, once', () => {
		const s = memoryStorage();
		saveEntryDraft(s, 'home', { prompt: 'a brass compass', tier: 'draft', engineId: 'trellis_selfhost', aspect: '4:3' }, NOW);
		expect(hasEntryDraft(s, 'home')).toBe(true);
		const back = takeEntryDraft(s, 'home', NOW + 60_000);
		expect(back).toEqual({ prompt: 'a brass compass', tier: 'draft', engineId: 'trellis_selfhost', aspect: '4:3' });
		expect(takeEntryDraft(s, 'home', NOW + 61_000)).toBeNull();
		expect(hasEntryDraft(s, 'home')).toBe(false);
	});

	it('keeps each surface to its own key, apart from the /forge draft', () => {
		const s = memoryStorage();
		saveEntryDraft(s, 'spark', { prompt: 'a ceramic owl' }, NOW);
		expect(s.keys()).toEqual([ENTRY_DRAFT_KEYS.spark]);
		expect(s.getItem(SIGN_IN_DRAFT_KEY)).toBeNull();
		expect(takeEntryDraft(s, 'home', NOW)).toBeNull();
		expect(takeEntryDraft(s, 'spark', NOW)).toMatchObject({ prompt: 'a ceramic owl', tier: 'standard', aspect: '1:1' });
	});

	it('expires after two hours and refuses a draft dated in the future', () => {
		const s = memoryStorage();
		saveEntryDraft(s, 'home', { prompt: 'old' }, NOW);
		expect(takeEntryDraft(s, 'home', NOW + SIGN_IN_DRAFT_TTL_MS + 1)).toBeNull();
		saveEntryDraft(s, 'home', { prompt: 'future' }, NOW + 10_000);
		expect(takeEntryDraft(s, 'home', NOW)).toBeNull();
	});

	it('cleans what it stores and what it reads back', () => {
		const s = memoryStorage();
		s.setItem(
			ENTRY_DRAFT_KEYS.home,
			JSON.stringify({ prompt: 'x'.repeat(5000), tier: 'ultra', engineId: 'BAD id!', aspect: '7:3', savedAt: NOW }),
		);
		const back = takeEntryDraft(s, 'home', NOW);
		expect(back.prompt).toHaveLength(1000);
		expect(back).toMatchObject({ tier: 'standard', engineId: null, aspect: '1:1' });
		s.setItem(ENTRY_DRAFT_KEYS.home, '{not json');
		expect(takeEntryDraft(s, 'home', NOW)).toBeNull();
	});

	it('removes an old draft when the composer is empty and on defaults', () => {
		const s = memoryStorage();
		saveEntryDraft(s, 'home', { prompt: 'a fox' }, NOW);
		saveEntryDraft(s, 'home', { prompt: '   ' }, NOW);
		expect(hasEntryDraft(s, 'home')).toBe(false);
	});

	it('never throws when storage is unavailable', () => {
		const broken = {
			getItem() {
				throw new Error('denied');
			},
			setItem() {
				throw new Error('quota');
			},
			removeItem() {
				throw new Error('denied');
			},
		};
		expect(() => saveEntryDraft(broken, 'home', { prompt: 'a fox' })).not.toThrow();
		expect(takeEntryDraft(broken, 'home')).toBeNull();
		expect(hasEntryDraft(broken, 'home')).toBe(false);
		expect(() => saveEntryDraft(null, 'home', { prompt: 'a fox' })).not.toThrow();
		expect(takeEntryDraft(memoryStorage(), 'nope')).toBeNull();
	});

	it('tells the visitor the draft is back and what to press', () => {
		expect(restoredEntryNote('Forge')).toBe(
			'Welcome back. Your prompt and settings are back: press Forge when you are ready.',
		);
		expect(restoredEntryNote('Generate 3D model', { settings: false })).toBe(
			'Welcome back. Your prompt is back: press Generate 3D model when you are ready.',
		);
	});
});

describe('capture on any sign-in link', () => {
	function fakeDoc() {
		const listeners = {};
		return {
			defaultView: { location: { origin: 'https://three.ws' } },
			addEventListener: (t, fn) => ((listeners[t] ??= []).push(fn)),
			removeEventListener: (t, fn) => (listeners[t] = (listeners[t] || []).filter((f) => f !== fn)),
			fire: (t, anchor) => (listeners[t] || []).forEach((fn) => fn({ target: { closest: () => anchor } })),
		};
	}
	const link = (href) => ({ getAttribute: () => href, href: new URL(href, 'https://three.ws').href });

	it('saves the composer for sign-in and registration links only', () => {
		const s = memoryStorage();
		const doc = fakeDoc();
		const off = installEntryDraftCapture('home', () => ({ prompt: 'a lantern', tier: 'high' }), { doc, storage: s });
		doc.fire('click', link('/pricing'));
		expect(hasEntryDraft(s, 'home')).toBe(false);
		doc.fire('click', link('/register?next=%2F'));
		expect(JSON.parse(s.getItem(ENTRY_DRAFT_KEYS.home))).toMatchObject({ prompt: 'a lantern', tier: 'high' });
		off();
		s.removeItem(ENTRY_DRAFT_KEYS.home);
		doc.fire('auxclick', link('/login'));
		expect(hasEntryDraft(s, 'home')).toBe(false);
	});
});

describe('hand-off to /forge', () => {
	it('carries prompt, a non-default tier and an engine', () => {
		expect(forgeHandoffUrl({ prompt: ' a fox ', tier: 'high', backend: 'trellis_selfhost' })).toBe(
			'/forge?prompt=a+fox&tier=high&engine=trellis_selfhost',
		);
		expect(forgeHandoffUrl({ prompt: 'a fox', tier: 'standard' })).toBe('/forge?prompt=a+fox');
		expect(forgeHandoffUrl({ prompt: '', tier: 'bogus', backend: '../x' })).toBe('/forge');
	});

	it('reads a prompt with a literal percent sign without throwing', () => {
		const url = forgeHandoffUrl({ prompt: 'a 100% cotton tee' });
		expect(promptFromQuery(url.slice(url.indexOf('?')))).toBe('a 100% cotton tee');
		expect(promptFromQuery('?prompt=100%25+wool')).toBe('100% wool');
		expect(promptFromQuery('?prompt=50%')).toBe('50%');
		expect(promptFromQuery('?other=1')).toBe('');
		expect(promptFromQuery(`?prompt=${'y'.repeat(1200)}`, 300)).toHaveLength(300);
	});
});
