// @vitest-environment jsdom
//
// The Forge prompt box's Enhance button and its art-director switch
// (src/forge-enhance.js), driven in jsdom with only the network stubbed.
//
// What the page must guarantee (forge-hardening 79, task 6): the rewrite lands
// in the box where the user reads and edits it before Generate uses it; Undo
// always returns their original words, even after they edited the rewrite; the
// helper can be turned off (Generate then sends their exact words with
// director:false); and a helper failure never blocks Generate.
//
// Before 2026-12-08 the first keystroke after an enhance retired Undo, so a
// user who tweaked one word of the rewrite could no longer get their own
// prompt back, and there was no way to stop the server-side art director from
// rewriting the prompt they had just approved.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function mountComposer() {
	document.body.innerHTML = `
		<textarea id="prompt" maxlength="1000"></textarea>
		<div class="prompt-tools" id="prompt-tools">
			<button type="button" id="surprise">Surprise me</button>
			<button type="button" id="enhance-skel" disabled></button>
			<button type="button" id="director-skel" disabled></button>
			<span id="prompt-coach"></span>
		</div>
		<button id="generate">Generate</button>`;
}

const flush = () => new Promise((r) => setTimeout(r, 0));
async function loadModule() {
	vi.resetModules();
	await import('../src/forge-enhance.js');
}
function type(value) {
	const box = document.getElementById('prompt');
	box.value = value;
	box.dispatchEvent(new Event('input', { bubbles: true }));
}
async function clickEnhance() {
	document.getElementById('enhance').click();
	for (let i = 0; i < 10; i++) await flush();
}

beforeEach(() => {
	localStorage.clear();
	mountComposer();
});
afterEach(() => {
	vi.unstubAllGlobals();
	document.getElementById('forge-enhance-styles')?.remove();
});

describe('Enhance on the Forge page', () => {
	it('puts the rewrite in the box, where the user reads and edits it before Generate', async () => {
		const rewrite = 'a red dragon with ruby scales, centered on a plain light-grey background, soft even light';
		vi.stubGlobal('fetch', vi.fn(async () => json(200, { prompt: rewrite, enhanced: true, provider: 'groq' })));
		await loadModule();
		type('a red dragon');
		await clickEnhance();
		expect(document.getElementById('prompt').value).toBe(rewrite);
		expect(document.getElementById('enhance-undo').classList.contains('is-hidden')).toBe(false);
	});

	it('Undo returns the original words even after the user edited the rewrite', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => json(200, { prompt: 'a red dragon, centered, soft even light', enhanced: true })));
		await loadModule();
		type('a red dragon');
		await clickEnhance();
		type('a red dragon, centered, soft even light, golden horns');
		const undo = document.getElementById('enhance-undo');
		expect(undo.classList.contains('is-hidden')).toBe(false);
		undo.click();
		expect(document.getElementById('prompt').value).toBe('a red dragon');
		expect(undo.classList.contains('is-hidden')).toBe(true);
	});

	it('a built-in rewrite says so and is undoable like any other', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				json(200, { prompt: 'a red dragon, one single subject, centered and fully in frame', enhanced: true, builtin: true, provider: 'builtin' }),
			),
		);
		await loadModule();
		type('a red dragon');
		await clickEnhance();
		expect(document.getElementById('enhance-note').textContent).toMatch(/built-in/i);
		expect(document.getElementById('enhance-undo').classList.contains('is-hidden')).toBe(false);
	});

	it('a helper failure leaves the prompt and Generate untouched', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
		await loadModule();
		type('a red dragon');
		await clickEnhance();
		expect(document.getElementById('prompt').value).toBe('a red dragon');
		expect(document.getElementById('generate').disabled).toBe(false);
		expect(document.getElementById('enhance').disabled).toBe(false);
		expect(document.getElementById('enhance-note').dataset.kind).toBe('error');
	});
});

describe('the art-director switch', () => {
	it('replaces its stand-in, starts on, and is a real toggle button', async () => {
		await loadModule();
		expect(document.getElementById('director-skel')).toBeNull();
		const sw = document.getElementById('director-toggle');
		expect(sw.tagName).toBe('BUTTON');
		expect(sw.getAttribute('aria-pressed')).toBe('true');
	});

	it('turning it off is remembered and makes Generate send director:false', async () => {
		await loadModule();
		const { directorEnabled } = await import('../src/forge-director-pref.js');
		const sw = document.getElementById('director-toggle');
		sw.click();
		expect(sw.getAttribute('aria-pressed')).toBe('false');
		expect(directorEnabled()).toBe(false);
		// A reload keeps the choice.
		mountComposer();
		await loadModule();
		expect(document.getElementById('director-toggle').getAttribute('aria-pressed')).toBe('false');
		document.getElementById('director-toggle').click();
		expect(directorEnabled()).toBe(true);
	});

	it('the Forge page ships a hidden stand-in so the toolbar does not shift when the switch lands', () => {
		const html = readFileSync(join(process.cwd(), 'pages/forge.html'), 'utf8');
		expect(html).toMatch(/id="director-skel"[^>]*disabled[^>]*aria-hidden="true"/);
	});

	it('src/forge.js reads the switch when it builds a text job', () => {
		const src = readFileSync(join(process.cwd(), 'src/forge.js'), 'utf8');
		expect(src).toMatch(/director:\s*directorEnabled\(\)/);
		expect(src).not.toMatch(/aspect_ratio: aspectRatio, director: true/);
	});

	it('Forge Studio, which loads the same switch, honors it too', () => {
		const src = readFileSync(join(process.cwd(), 'src/forge-studio/forge.js'), 'utf8');
		expect(src).toMatch(/director:\s*directorEnabled\(\)/);
	});
});

describe('directorEnabled', () => {
	it('defaults to on, and stays on when storage is unavailable', async () => {
		const { directorEnabled, setDirectorEnabled } = await import('../src/forge-director-pref.js');
		expect(directorEnabled()).toBe(true);
		const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} };
		expect(directorEnabled(broken)).toBe(true);
		expect(() => setDirectorEnabled(false, broken)).not.toThrow();
	});
});
