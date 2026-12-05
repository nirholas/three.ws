// The homepage: / serves pages/home.html (the site that used to live at
// /classic), and its inline forwards keep every old link that pointed at / when
// / was the web desktop or the model archive working. The scripts run in a vm
// against a fake location, so the redirects are proven, not grepped for.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(resolve(root, p), 'utf8');
const home = read('pages/home.html');
const desktop = read('pages/desktop.html');
const vercel = JSON.parse(read('vercel.json'));
const route = (src) => vercel.routes.find((r) => r.src === src);

function inlineScript(html, marker) {
	const m = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find((x) => x[1].includes(marker));
	if (!m) throw new Error(`no inline script containing ${marker}`);
	return m[1];
}

function runForward(url) {
	const u = new URL(url, 'https://three.ws');
	const replaced = [];
	const location = { search: u.search, hash: u.hash, replace: (to) => replaced.push(to) };
	vm.runInNewContext(inlineScript(home, 'Old-link forwards'), { location, URLSearchParams });
	return replaced[0] ?? null;
}

function runSidePanel(userAgent, brands) {
	const replaced = [];
	const navigator = { userAgent, userAgentData: brands ? { brands: brands.map((brand) => ({ brand })) } : undefined };
	vm.runInNewContext(inlineScript(home, 'Edge side panel'), { location: { replace: (to) => replaced.push(to) }, navigator });
	return replaced[0] ?? null;
}

// The desktop's saved-preference redirect, run with a stored view.
function runDesktopPreference(url, saved) {
	const u = new URL(url, 'https://three.ws');
	const replaced = [];
	const store = { 'tws:view': saved };
	const ctx = {
		location: { search: u.search, hash: u.hash, replace: (to) => replaced.push(to) },
		localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = v) },
		URLSearchParams,
	};
	vm.runInNewContext(inlineScript(desktop, 'View preference'), ctx);
	return replaced[0] ?? null;
}

describe('homepage routing', () => {
	it('serves the homepage at /, the archive at /archive and the desktop at /desktop', () => {
		expect(route('/').dest).toBe('/home.html');
		expect(route('/archive/?').dest).toBe('/front.html');
		expect(route('/desktop/?').dest).toBe('/desktop.html');
	});

	it('permanently redirects the old /classic address to /', () => {
		const r = route('/classic/?');
		expect(r.dest).toBeUndefined();
		expect(r.status).toBe(301);
		expect(r.headers.Location).toBe('/');
	});

	it('is canonical at /', () => {
		expect(home).toContain('<link rel="canonical" href="https://three.ws/" />');
		expect(home).toContain('<meta property="og:url" content="https://three.ws/" />');
	});
});

describe('old-link forwards', () => {
	it('sends every old desktop link to /desktop with its query and hash intact', () => {
		expect(runForward('/?view=desktop')).toBe('/desktop?view=desktop');
		expect(runForward('/?view=field')).toBe('/desktop?view=field');
		expect(runForward('/?world=1')).toBe('/desktop?world=1');
		expect(runForward('/?app=forge')).toBe('/desktop?app=forge');
		expect(runForward('/?go=%2Fpulse')).toBe('/desktop?go=%2Fpulse');
		expect(runForward('/?boot=0')).toBe('/desktop?boot=0');
		expect(runForward('/#world')).toBe('/desktop#world');
		expect(runForward('/#app=chat')).toBe('/desktop#app=chat');
	});

	it('forwards the installed app, whose manifest start_url is /?source=pwa', () => {
		expect(runForward('/?source=pwa')).toBe('/desktop?source=pwa');
		expect(read('vite.config.js')).toContain("start_url: '/?source=pwa'");
	});

	it('sends old archive filter links to /archive', () => {
		expect(runForward('/?category=avatar')).toBe('/archive?category=avatar');
		expect(runForward('/?sort=top')).toBe('/archive?sort=top');
		expect(runForward('/?category=scene&sort=top#fr-feed')).toBe('/archive?category=scene&sort=top#fr-feed');
	});

	it('leaves the homepage and its own params alone', () => {
		expect(runForward('/')).toBeNull();
		expect(runForward('/?utm_source=x')).toBeNull();
		expect(runForward('/?tour=start')).toBeNull();
		expect(runForward('/#features')).toBeNull();
	});

	it('runs before anything else in the head paints', () => {
		expect(home.indexOf('Old-link forwards')).toBeLessThan(home.indexOf('<meta charset'));
	});
});

describe('Edge side panel', () => {
	it('sends the pinned side-panel app to /sidebar and nobody else', () => {
		expect(runSidePanel('Mozilla/5.0 Edge Side Panel', null)).toBe('/sidebar');
		expect(runSidePanel('Mozilla/5.0', ['Edge Side Panel', 'Chromium'])).toBe('/sidebar');
		expect(runSidePanel('Mozilla/5.0 Edg/131', ['Microsoft Edge', 'Chromium'])).toBeNull();
	});
});

describe('desktop classic-view preference', () => {
	it('lands a classic-view visitor on the plain homepage', () => {
		expect(runDesktopPreference('/desktop', 'classic')).toBe('/');
		expect(runDesktopPreference('/desktop', 'desktop')).toBeNull();
		expect(runDesktopPreference('/desktop?view=desktop', 'classic')).toBeNull();
	});

	it('cannot bounce between / and /desktop', () => {
		// A classic-view visitor follows an old desktop link: / forwards to /desktop,
		// the preference sends them to /, and / must stop there.
		for (const start of ['/?app=forge', '/#world', '/?source=pwa']) {
			const toDesktop = runForward(start);
			expect(toDesktop, start).toMatch(/^\/desktop/);
			const back = runDesktopPreference(toDesktop, 'classic');
			expect(back, start).toBe('/');
			expect(runForward(back), start).toBeNull();
		}
	});
});
