// Consent state logic for the analytics cookie banner (src/shared/cookie-consent.js).
// PostHog may only run after an explicit "accept". Global Privacy Control always
// counts as a reject (11 CCR §7025); Do Not Track counts as a reject until the
// visitor chooses otherwise.
import { describe, it, expect, vi } from 'vitest';
import {
	CONSENT_KEY,
	readConsent,
	writeConsent,
	optOutSignal,
	resolveConsent,
	createConsentStore,
	applyToPosthog,
	isFramed,
	shouldAskUnprompted,
	isKioskPage,
	whenBodyReady,
} from '../src/shared/cookie-consent.js';

function memoryStorage(seed = {}) {
	const m = new Map(Object.entries(seed));
	return {
		getItem: (k) => (m.has(k) ? m.get(k) : null),
		setItem: (k, v) => void m.set(k, String(v)),
		removeItem: (k) => void m.delete(k),
		key: (i) => [...m.keys()][i] ?? null,
		get length() {
			return m.size;
		},
	};
}

describe('stored choice', () => {
	it('returns null when nothing is stored or the value is corrupt', () => {
		expect(readConsent(memoryStorage())).toBeNull();
		expect(readConsent(memoryStorage({ [CONSENT_KEY]: '{nope' }))).toBeNull();
		expect(readConsent(memoryStorage({ [CONSENT_KEY]: '{"analytics":"maybe"}' }))).toBeNull();
	});

	it('round-trips granted and denied', () => {
		const s = memoryStorage();
		writeConsent(s, 'granted');
		expect(readConsent(s).analytics).toBe('granted');
		writeConsent(s, 'denied');
		expect(readConsent(s).analytics).toBe('denied');
	});

	it('survives storage that throws', () => {
		const broken = {
			getItem() {
				throw new Error('blocked');
			},
			setItem() {
				throw new Error('blocked');
			},
		};
		expect(readConsent(broken)).toBeNull();
		expect(() => writeConsent(broken, 'granted')).not.toThrow();
	});
});

describe('browser opt-out signals', () => {
	it('detects Global Privacy Control and Do Not Track', () => {
		expect(optOutSignal({ globalPrivacyControl: true })).toBe('gpc');
		expect(optOutSignal({ doNotTrack: '1' })).toBe('dnt');
		expect(optOutSignal({ doNotTrack: 'yes' })).toBe('dnt');
		expect(optOutSignal({ doNotTrack: '0' })).toBeNull();
		expect(optOutSignal({})).toBeNull();
	});

	it('resolves to denied without asking when a signal is set and no choice is stored', () => {
		const r = resolveConsent(memoryStorage(), { globalPrivacyControl: true });
		expect(r).toEqual({ status: 'denied', source: 'gpc' });
	});

	it('keeps Global Privacy Control in force over a stored grant', () => {
		const s = memoryStorage();
		writeConsent(s, 'granted');
		expect(resolveConsent(s, { globalPrivacyControl: true })).toEqual({ status: 'denied', source: 'gpc' });
	});

	it('lets an explicit stored choice override Do Not Track', () => {
		const s = memoryStorage();
		writeConsent(s, 'granted');
		expect(resolveConsent(s, { doNotTrack: '1' })).toEqual({ status: 'granted', source: 'user' });
	});

	it('is unset with no choice and no signal', () => {
		expect(resolveConsent(memoryStorage(), {})).toEqual({ status: 'unset', source: null });
	});
});

describe('store', () => {
	it('persists a choice, reports it, and notifies listeners only on change', () => {
		const s = memoryStorage();
		const store = createConsentStore({ storage: s, navigator: {} });
		const seen = vi.fn();
		store.subscribe(seen);
		expect(store.get().status).toBe('unset');
		store.set('granted');
		store.set('granted');
		store.set('denied');
		expect(seen.mock.calls.map((c) => c[0].status)).toEqual(['granted', 'denied']);
		expect(readConsent(s).analytics).toBe('denied');
	});

	it('rejects values other than granted or denied', () => {
		const store = createConsentStore({ storage: memoryStorage(), navigator: {} });
		expect(() => store.set('yes')).toThrow();
	});
});

describe('applyToPosthog', () => {
	it('starts analytics only on granted', () => {
		const start = vi.fn();
		const win = { __threewsStartAnalytics: start, posthog: {} };
		applyToPosthog('unset', win, memoryStorage(), null);
		applyToPosthog('denied', win, memoryStorage(), null);
		expect(start).not.toHaveBeenCalled();
		applyToPosthog('granted', win, memoryStorage(), null);
		expect(start).toHaveBeenCalledTimes(1);
	});

	it('never starts analytics under Global Privacy Control, even on granted', () => {
		const start = vi.fn();
		const ph = { __loaded: true, opt_in_capturing: vi.fn() };
		const win = { __threewsStartAnalytics: start, posthog: ph, navigator: { globalPrivacyControl: true } };
		applyToPosthog('granted', win, memoryStorage(), null);
		expect(start).not.toHaveBeenCalled();
		expect(ph.opt_in_capturing).not.toHaveBeenCalled();
	});

	it('on denied: opts out, stops replay, and wipes ph_ storage and cookies', () => {
		const ph = { __loaded: true, opt_out_capturing: vi.fn(), stopSessionRecording: vi.fn(), reset: vi.fn() };
		const storage = memoryStorage({ ph_abc_posthog: '{}', __ph_opt_in_out_abc: '0', keep: '1', [CONSENT_KEY]: 'x' });
		const cookies = { list: ['ph_abc_posthog=1', 'session=2'], expired: [] };
		const doc = {
			get cookie() {
				return cookies.list.join('; ');
			},
			set cookie(v) {
				cookies.expired.push(v.split('=')[0]);
			},
		};
		applyToPosthog('denied', { posthog: ph }, storage, doc);
		expect(ph.opt_out_capturing).toHaveBeenCalled();
		expect(ph.stopSessionRecording).toHaveBeenCalled();
		expect(storage.getItem('ph_abc_posthog')).toBeNull();
		expect(storage.getItem('__ph_opt_in_out_abc')).toBeNull();
		expect(storage.getItem('keep')).toBe('1');
		expect(storage.getItem(CONSENT_KEY)).toBe('x');
		expect(cookies.expired).toContain('ph_abc_posthog');
		expect(cookies.expired).not.toContain('session');
	});

	it('on granted after a reject: opts back in when the library already loaded', () => {
		const ph = { __loaded: true, opt_in_capturing: vi.fn() };
		applyToPosthog('granted', { posthog: ph, __threewsStartAnalytics: vi.fn() }, memoryStorage(), null);
		expect(ph.opt_in_capturing).toHaveBeenCalled();
	});
});

describe('embedded pages never ask', () => {
	// /forge/embed and the other viewers run inside other people's sites. A
	// banner there covers the customer's model, and the visitor cannot give
	// three.ws consent from inside someone else's page (storage is partitioned
	// per top-level site anyway), so a framed page stays silent and collects nothing.
	it('detects a page running inside an iframe, including a cross-origin one', () => {
		const top = {};
		expect(isFramed({ self: top, top })).toBe(false);
		expect(isFramed({ self: {}, top: {} })).toBe(true);
		const crossOrigin = { self: {} };
		Object.defineProperty(crossOrigin, 'top', { get() { throw new Error('SecurityError'); } });
		expect(isFramed(crossOrigin)).toBe(true);
	});

	it('asks on a first visit only for a top-level page that runs analytics', () => {
		expect(shouldAskUnprompted({ status: 'unset', hasAnalytics: true, framed: false })).toBe(true);
		expect(shouldAskUnprompted({ status: 'unset', hasAnalytics: true, framed: true })).toBe(false);
		expect(shouldAskUnprompted({ status: 'unset', hasAnalytics: false, framed: false })).toBe(false);
		expect(shouldAskUnprompted({ status: 'granted', hasAnalytics: true, framed: false })).toBe(false);
		expect(shouldAskUnprompted({ status: 'denied', hasAnalytics: true, framed: false })).toBe(false);
	});

	// The booth digital human (/audio2face?kiosk=1) opened the banner over its
	// big talk button, so a visitor's press landed on the banner and the avatar
	// never heard them (found by the 30-minute kiosk soak, 2026-12-08). A kiosk
	// is an unattended shared screen: no passer-by can consent for the device.
	it('detects a page running as an unattended kiosk', () => {
		expect(isKioskPage({ search: '?kiosk=1' })).toBe(true);
		expect(isKioskPage({ search: '?avatar=/a.glb&kiosk=1&key=abc' })).toBe(true);
		expect(isKioskPage({ search: '?kiosk=0' })).toBe(false);
		expect(isKioskPage({ search: '' })).toBe(false);
		expect(isKioskPage(undefined)).toBe(false);
	});

	it('never asks unprompted on a kiosk, even on its first visit', () => {
		expect(shouldAskUnprompted({ status: 'unset', hasAnalytics: true, framed: false, kiosk: true })).toBe(false);
		expect(shouldAskUnprompted({ status: 'unset', hasAnalytics: true, framed: false, kiosk: false })).toBe(true);
	});
});

describe('the banner does not wait for the page scripts', () => {
	// The banner used to open on DOMContentLoaded. Module scripts hold that event
	// back until they have downloaded and run, so on a Pixel 5 profile (slow 4G,
	// 4x CPU) the banner first painted at 52 s on /play, 7.2 s on /forge and
	// 4.7 s on an agent profile (2026-12-08), and its paragraph was the page's
	// largest paint. A visitor could use the page for most of a minute before
	// being asked. It needs only <body>, which exists long before that.
	function fakeDoc({ body }) {
		const listeners = [];
		return {
			body,
			readyState: 'loading',
			addEventListener: (type, fn, opts) => listeners.push({ type, fn, opts }),
			fire(type) {
				for (const l of listeners.filter((x) => x.type === type)) l.fn();
			},
			listeners,
		};
	}

	it('opens straight away while the document is still loading, once <body> exists', () => {
		const doc = fakeDoc({ body: {} });
		const show = vi.fn();
		whenBodyReady(doc, show);
		expect(show).toHaveBeenCalledTimes(1);
		expect(doc.listeners).toHaveLength(0);
	});

	it('waits for DOMContentLoaded only when there is no <body> yet, and opens once', () => {
		const doc = fakeDoc({ body: null });
		const show = vi.fn();
		whenBodyReady(doc, show);
		expect(show).not.toHaveBeenCalled();
		doc.body = {};
		doc.fire('DOMContentLoaded');
		expect(show).toHaveBeenCalledTimes(1);
		expect(doc.listeners[0].opts).toEqual({ once: true });
	});
});
