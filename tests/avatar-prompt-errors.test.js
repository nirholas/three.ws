// @vitest-environment jsdom
//
// Prompt-to-avatar failures on both pages that host the flow: /create/prompt
// (src/create-prompt.js) and the Avatar mode of /forge-studio
// (src/forge-studio/create-prompt.js). The failure box is rendered with
// innerHTML, because some answers carry links (dashboard, pricing, selfie
// scanner). Bug found 2026-12-07: text the server sent was written into that
// box unescaped. On both pages a failed status poll put `error_description`
// straight into it, and on Studio a refused submit did too (its local
// mapSubmitError had none of the escaping /create/prompt had added). A
// description carrying markup ran as markup. Both pages now read every failure
// through one module, src/shared/avatar-prompt-errors.js, which escapes all
// server text and keeps only its own links.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');
const HOSTILE = '<img src="x" id="injected" onerror="window.__pwned = 1">Server said no';

const CREATE_PAGE = read('pages/create-prompt.html');
const CREATE_BODY = CREATE_PAGE.slice(CREATE_PAGE.indexOf('<body>') + 6, CREATE_PAGE.indexOf('</body>'));
const STUDIO_PAGE = read('pages/forge-studio.html');
const STUDIO_START = STUDIO_PAGE.indexOf('<section id="studio-avatar"');
// The pane nests its step sections, so close it by depth, not at the first </section>.
function paneEnd(html, from) {
	const tag = /<\/?section\b/g;
	tag.lastIndex = from;
	let depth = 0;
	for (let m = tag.exec(html); m; m = tag.exec(html)) {
		depth += m[0] === '<section' ? 1 : -1;
		if (depth === 0) return html.indexOf('>', m.index) + 1;
	}
	throw new Error('studio-avatar pane never closes');
}
const STUDIO_PANE = STUDIO_PAGE.slice(STUDIO_START, paneEnd(STUDIO_PAGE, STUDIO_START));

const jsonResponse = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const flush = async () => {
	for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};

const PAGES = {
	'/create/prompt': {
		async mount(fetchImpl) {
			document.body.innerHTML = CREATE_BODY.replace(/<script[\s\S]*?<\/script>/g, '');
			vi.stubGlobal('fetch', fetchImpl);
			vi.resetModules();
			await import('../src/create-prompt.js');
		},
		ids: { prompt: 'prompt', generate: 'generate-btn', error: 'build-error' },
	},
	'/forge-studio Avatar mode': {
		async mount(fetchImpl) {
			document.body.innerHTML = STUDIO_PANE;
			vi.stubGlobal('fetch', fetchImpl);
			vi.resetModules();
			const mod = await import('../src/forge-studio/create-prompt.js');
			mod.initCreatePrompt();
		},
		ids: { prompt: 'cp-prompt', generate: 'cp-generate-btn', error: 'cp-build-error' },
	},
};

async function generate(ids) {
	const box = document.getElementById(ids.prompt);
	box.value = 'A friendly robot mascot, rounded white shell';
	box.dispatchEvent(new Event('input'));
	document.getElementById(ids.generate).click();
	await flush();
}

beforeEach(() => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	delete window.__pwned;
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	document.body.innerHTML = '';
});

for (const [name, page] of Object.entries(PAGES)) {
	describe(`${name} renders server text as text`, () => {
		it('a refused submit shows its description without running its markup', async () => {
			await page.mount(async () => jsonResponse(500, { error: 'internal', error_description: HOSTILE }));
			await generate(page.ids);

			const box = document.getElementById(page.ids.error);
			expect(box.classList.contains('show')).toBe(true);
			expect(box.querySelector('#injected')).toBeNull();
			expect(box.textContent).toContain('Server said no');
		});

		it('a failed status poll shows its description without running its markup', async () => {
			let call = 0;
			await page.mount(async () => {
				call += 1;
				if (call === 1) return jsonResponse(202, { jobId: 'job-1' });
				return jsonResponse(500, { error: 'internal', error_description: HOSTILE });
			});
			await generate(page.ids);
			await vi.advanceTimersByTimeAsync(3500);
			await flush();

			const box = document.getElementById(page.ids.error);
			expect(box.classList.contains('show')).toBe(true);
			expect(box.querySelector('#injected')).toBeNull();
			expect(box.textContent).toContain('Server said no');
		});

		it('keeps its own recovery links when the answer names one', async () => {
			await page.mount(async () => jsonResponse(503, { error: 'regen_provider_error' }));
			await generate(page.ids);

			const box = document.getElementById(page.ids.error);
			expect([...box.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain('/create/selfie');
		});
	});
}

describe('one failure reader for both avatar prompt pages', () => {
	it('both controllers import the shared module and keep no local copy of the mapping', () => {
		for (const file of ['src/create-prompt.js', 'src/forge-studio/create-prompt.js']) {
			const src = read(file);
			expect(src, file).toMatch(/from '\.{1,2}\/shared\/avatar-prompt-errors\.js'/);
			expect(src, file).not.toMatch(/function (mapSubmitError|submitError|friendlyJobError|jobError)\(/);
			expect(src, file).not.toMatch(/class ApiError/);
		}
	});
});
