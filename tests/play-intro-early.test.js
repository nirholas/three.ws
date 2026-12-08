// @vitest-environment jsdom
//
// /play put its first-visit intro card behind the whole 3D world. The page's
// module scripts were folded into one entry chunk (three.js, Rapier, the world,
// about 700 KB gzip before anything ran), and the card was only mounted at the
// end of the world's constructor. On a Pixel 5 profile (slow 4G, 4x CPU) the
// card's body text was the page's largest paint at 37.7 s (2026-07-29) and
// 50.3 s (2026-11-15): a newcomer stared at a loader for most of a minute
// before learning what the page was.
//
// The fix splits the page: a tiny entry shows the card at once, above the
// loader, and imports the world behind it. "Drop in now" pressed before the
// world is ready waits for it instead of being lost.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const staticImports = (src) =>
	[...src.matchAll(/^\s*import\s+(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)].map((m) => m[1]);
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

describe('/play loads a light entry before the world', () => {
	it('play.html has exactly one module script, the light entry', () => {
		const html = read('pages/play.html');
		const modules = [...html.matchAll(/<script[^>]*type=["']module["'][^>]*src=["']([^"']+)["']/g)].map((m) => m[1]);
		expect(modules).toEqual(['/src/game/play-entry.js']);
	});

	it('the entry statically imports only the intro card, which imports nothing', () => {
		expect(staticImports(read('src/game/play-entry.js'))).toEqual(['./play-intro.js']);
		expect(staticImports(read('src/game/play-intro.js'))).toEqual([]);
		expect(read('src/game/play-entry.js')).toMatch(/import\(\s*['"]\.\/play-world\.js['"]\s*\)/);
	});

	it('the world module keeps the original evaluation order, boot avatar first', () => {
		expect(staticImports(read('src/game/play-world.js'))).toEqual([
			'./boot-avatar.js',
			'./coincommunities.js',
			'./ambient-crowd.js',
			'./event-countdown.js',
			'./halloween.js',
			'./halloween-decor.js',
			'./meetup-event.js',
			'./world-pa.js',
			'./gift-claim-play.js',
		]);
	});
});

describe('showPlayIntroEarly', () => {
	let mod;
	beforeEach(async () => {
		vi.resetModules();
		localStorage.clear();
		document.head.innerHTML = '';
		document.body.innerHTML = '<div id="kx-loading"><div class="kx-loading-card"></div></div>';
		mod = await import('../src/game/play-intro.js');
	});

	it('mounts the card above the boot loader and focuses its primary action', async () => {
		const h = mod.showPlayIntroEarly({ search: '' });
		expect(h).toBeTruthy();
		const overlay = document.getElementById('pi-overlay');
		expect(overlay.classList.contains('pi-early')).toBe(true);
		expect(document.getElementById('pi-styles').textContent).toMatch(/#pi-overlay\.pi-early\s*\{\s*z-index:\s*81/);
		await frame();
		expect(document.activeElement).toBe(overlay.querySelector('.pi-btn-primary'));
	});

	it('queues "Drop in now" until the world reports ready, then drops in once', async () => {
		mod.showPlayIntroEarly({ search: '' });
		await frame();
		const dropIn = vi.fn();
		document.querySelector('.pi-btn-primary').click();
		expect(dropIn).not.toHaveBeenCalled();
		window.dispatchEvent(new CustomEvent('cc:app-ready', { detail: { dropIn } }));
		expect(dropIn).toHaveBeenCalledTimes(1);
		window.dispatchEvent(new CustomEvent('cc:app-ready', { detail: { dropIn } }));
		expect(dropIn).toHaveBeenCalledTimes(1);
	});

	it('drops in straight away once the world is ready', async () => {
		mod.showPlayIntroEarly({ search: '' });
		const dropIn = vi.fn();
		window.dispatchEvent(new CustomEvent('cc:app-ready', { detail: { dropIn } }));
		document.querySelector('.pi-btn-primary').click();
		expect(dropIn).toHaveBeenCalledTimes(1);
	});

	it('drops back to the normal stacking once the loader is gone', async () => {
		mod.showPlayIntroEarly({ search: '' });
		await frame();
		document.getElementById('kx-loading').classList.add('kx-hidden');
		await new Promise((r) => setTimeout(r, 0));
		expect(document.getElementById('pi-overlay').classList.contains('pi-early')).toBe(false);
	});

	it('stays out of the way of a shared world link and the projector view', () => {
		expect(mod.showPlayIntroEarly({ search: '?coin=FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump' })).toBeNull();
		expect(mod.showPlayIntroEarly({ search: '?director=1' })).toBeNull();
		expect(document.getElementById('pi-overlay')).toBeNull();
	});

	it('gets out of the way of a boot error without marking the intro as seen', () => {
		mod.showPlayIntroEarly({ search: '' });
		window.dispatchEvent(new Event('kx:boot-failed'));
		expect(document.getElementById('pi-overlay')).toBeNull();
		expect(localStorage.getItem('cc-lobby-intro-v1')).toBeNull();
	});

	it('is not shown again to a visitor who already dismissed it', () => {
		localStorage.setItem('cc-lobby-intro-v1', '1');
		expect(mod.showPlayIntroEarly({ search: '' })).toBeNull();
	});
});
