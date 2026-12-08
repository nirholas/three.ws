// @vitest-environment jsdom
//
// The footer bot is decorative and mounts on every page. In a browser with
// WebGL2 switched off (no hardware acceleration, a locked-down policy) it used
// to hand three.js a bare canvas, and three.js logged three console errors
// ("A WebGL context could not be created", twice, then "Error creating WebGL
// context") before the bot's catch swallowed the throw. Found on 2026-12-08
// walking the Splat page's no-WebGL2 fallback (forge-hardening order 138): the
// splat fallback itself was clean, and these three errors were the only ones on
// the page. The bot now asks the canvas for WebGL2 itself and quietly stays
// empty when the browser says no.
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
	document.body.innerHTML = '';
	vi.restoreAllMocks();
});

describe('footer bot without WebGL2', () => {
	it('leaves the canvas empty without logging a console error', async () => {
		document.body.innerHTML = '<div style="width:300px;height:400px"><canvas id="footer-bot-canvas"></canvas></div>';
		const asked = [];
		// What a browser with WebGL2 turned off answers.
		vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (type) {
			asked.push(type);
			return null;
		});
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

		await import('../src/footer-bot.js');

		expect(asked).toContain('webgl2');
		expect(errors.mock.calls.map((c) => String(c[0]))).toEqual([]);
	});
});
