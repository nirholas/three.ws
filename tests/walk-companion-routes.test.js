// Pages the site-wide walk companion sits out. The rule is the SDK's
// (walk-sdk/src/companion.js isExcludedRoute): a prefix matches itself and
// anything below it.
// Regression (2026-12-02): on /scene-forge/<id> at 1440x900 the corner mascot's
// canvas sat on top of the gym panel's "Start episode" button and swallowed the
// click, so the gym could not be started without scrolling it out from under.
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

	it('still runs on ordinary pages', () => {
		for (const p of ['/', '/create', '/scene-forger', '/launches']) expect(excluded(p)).toBe(false);
	});
});
