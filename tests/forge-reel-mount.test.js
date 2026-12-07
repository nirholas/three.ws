// @vitest-environment jsdom
// Forge Reel mounts on the result bar (src/forge-reel.js runs mountForgeReel on
// import). Regression from the 2026-12-07 format work: the mount called the
// summary line before the summary's own state was declared, threw a
// ReferenceError, and the Reel button never appeared on /forge or Studio.

import { describe, it, expect, beforeAll } from 'vitest';

describe('Forge Reel mount', () => {
	let mountError = null;

	beforeAll(async () => {
		document.body.innerHTML =
			'<div id="state-result"><div class="actions"><a id="download" href="#">Download</a><button id="cinema">Cinema</button></div></div>' +
			'<div id="viewer"></div>';
		try {
			await import('../src/forge-reel.js');
		} catch (err) {
			mountError = err;
		}
	});

	it('imports without throwing', () => {
		expect(mountError).toBeNull();
	});

	it('puts the Reel button on the result bar, before Cinema', () => {
		const trigger = document.getElementById('reel-open');
		expect(trigger).not.toBeNull();
		expect(trigger.nextElementSibling?.id).toBe('cinema');
	});

	// jsdom has no WebCodecs and no MediaRecorder: the summary has to settle on
	// the honest stills-only line instead of staying on "Checking".
	it('tells a browser with no encoder that it will get stills', async () => {
		const summary = document.querySelector('.reel-summary');
		for (let i = 0; i < 50 && /Checking/.test(summary.textContent); i++) {
			await new Promise((r) => setTimeout(r, 20));
		}
		expect(summary.textContent).toMatch(/cannot encode video/);
	});
});
