// Pages the site-wide walk companion sits out. The rule is the SDK's
// (walk-sdk/src/companion.js isExcludedRoute): a prefix matches itself and
// anything below it.
// Regression (2026-12-02): on /scene-forge/<id> at 1440x900 the corner mascot's
// canvas sat on top of the gym panel's "Start episode" button and swallowed the
// click, so the gym could not be started without scrolling it out from under.
// Regression (2026-12-05): on /splat-avatar the mascot ran a second WebGL
// context beside the creator's Spark preview and the rigged result (both the
// user's own body), and in software GL its frames held the compositor long
// enough that a single page screenshot took 44 seconds.
// Regression (2026-12-08): on the /audio2face booth kiosk the corner mascot
// stood beside the digital human, a second avatar and a second WebGL context
// next to the one the visitor is talking to.
import { describe, expect, it } from 'vitest';
import { COMPANION_EXCLUDED_ROUTES } from '../src/walk-companion-routes.js';

const excluded = (path) => COMPANION_EXCLUDED_ROUTES.some((p) => path === p || path.startsWith(`${p}/`));

describe('walk companion excluded routes', () => {
	it('keeps the SDK defaults and the platform pages that already opted out', () => {
		for (const p of ['/walk', '/studio', '/avatar-studio', '/concierge', '/agent-studio', '/timeline', '/crawl']) expect(excluded(p)).toBe(true);
	});

	it('sits out the Scene Forge editor and player, whose controls fill the corner', () => {
		expect(excluded('/scene-forge')).toBe(true);
		expect(excluded('/scene-forge/0b6f3c52-1f0e-4f39-9a51-2f7e0c9d8a11')).toBe(true);
		expect(excluded('/scene-forge/play')).toBe(true);
	});

	it('sits out the Splat Avatar creator, a live 3D stage of the user\'s own scan', () => {
		expect(excluded('/splat-avatar')).toBe(true);
		expect(excluded('/splat-avatars')).toBe(false);
	});

	it('sits out the Audio2Face digital human, a full-screen avatar the visitor talks to', () => {
		expect(excluded('/audio2face')).toBe(true);
		expect(excluded('/demos/audio2face.html')).toBe(true);
	});

	it('sits out Asset Studio and its /foliage alias, a full-bleed WebGL editor', () => {
		expect(excluded('/asset-studio')).toBe(true);
		expect(excluded('/foliage')).toBe(true);
	});

	it('sits out the Grok world builder, whose own avatar is the stage', () => {
		// Regression (2026-12-19): the headless proof's screenshot showed the
		// mascot walking over the transcript and session cards beside the stage.
		expect(excluded('/voice/grok/world')).toBe(true);
		expect(excluded('/voice/grok')).toBe(false);
	});

	it('sits out /temporary, where the /walk runtime now runs with its own avatar', () => {
		// Regression (2026-12-19): /walk became a landing page and the walk world
		// moved to /temporary, which the SDK's /walk prefix does not cover; the
		// live Grok voice proof found the mascot's canvas over the Talk panel's
		// Send button, swallowing the click, and a second WebGL context beside
		// the walk scene.
		expect(excluded('/temporary')).toBe(true);
		expect(excluded('/temporary.html')).toBe(true);
	});

	it('still runs on ordinary pages', () => {
		for (const p of ['/', '/create', '/scene-forger', '/launches']) expect(excluded(p)).toBe(false);
	});
});
