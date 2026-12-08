// @vitest-environment jsdom
//
// The Splat page's "Generate from a photo" card has to know the image-to-splat
// lane is off before the visitor spends anything on it. Found on 2026-12-08
// (forge-hardening order 138): production had no MODEL_TRIPOSPLAT_URL (the
// worker is held off under the essentials-only cost plan), and
// GET /api/forge?catalog already said `triposplat: { available: false }`. The
// page never read it: a visitor chose a photo, it was written to storage, and
// only then did POST /api/forge-splat answer 503 "not switched on".
//
// The card now reads the same tools map every other Forge page reads
// (src/forge-tool-availability.js) and shows a paused state up front. It fails
// open: when the catalog cannot be read, the card stays offered and the
// endpoint's own answer is still what the visitor sees.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The WebGL renderer and the 360 backdrop are the only modules stubbed: jsdom
// has no GPU. Everything on the generate path is the real code.
vi.mock('../src/splat-stage.js', () => ({
	SPLAT_EXTENSIONS: ['.ply', '.spz', '.splat', '.ksplat', '.sog'],
	SPLAT_EXTENSIONS_LABEL: '.ply, .spz, .splat, .ksplat, or .sog',
	loadSpark: async () => ({}),
	detectSplatFormat: () => 'splat',
	mountSplatScene: async () => ({ count: 0, dispose() {} }),
}));
vi.mock('../src/viewer/pano-stage.js', () => ({
	PanoController: class { restore() {} load() {} },
}));
vi.mock('../src/viewer/pano-panel.js', () => ({
	createPanoPanel: () => ({ el: document.createElement('div') }),
	createPanoOverlay: () => {},
	attachPanoDrop: () => {},
}));

const PAGE = readFileSync(resolve(import.meta.dirname, '../pages/splat.html'), 'utf8');
const BODY = PAGE.slice(PAGE.indexOf('<body>') + '<body>'.length, PAGE.lastIndexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');

const flush = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

async function bootPage(catalogResponse) {
	vi.resetModules();
	document.body.innerHTML = BODY;
	const calls = [];
	globalThis.fetch = vi.fn(async (url, init = {}) => {
		calls.push({ url: String(url), method: init.method || 'GET' });
		if (String(url).startsWith('/api/forge?catalog')) {
			if (catalogResponse instanceof Error) throw catalogResponse;
			return catalogResponse;
		}
		if (String(url) === '/api/forge-upload') return json(200, { upload_url: 'https://storage.example/put', public_url: 'https://cdn.example/p.png' });
		if (String(url) === 'https://storage.example/put') return json(200, {});
		if (String(url) === '/api/forge-splat') return json(503, { error: 'unconfigured' });
		return json(404, {});
	});
	await import('../src/splat-viewer.js');
	await flush();
	return calls;
}

async function chooseAndGenerate() {
	const input = document.getElementById('sp-gen-file');
	Object.defineProperty(input, 'files', { value: [new File([new Uint8Array(2048)], 'kart.png', { type: 'image/png' })], configurable: true });
	input.dispatchEvent(new Event('change'));
	document.getElementById('sp-gen-go').click();
	await flush(20);
}

afterEach(() => {
	document.body.innerHTML = '';
});

describe('Splat page generate card when the image-to-splat lane is off', () => {
	it('shows a paused state up front and never uploads the photo', async () => {
		const calls = await bootPage(json(200, { tools: { triposplat: { label: 'Gaussian splat from an image', available: false } } }));
		const go = document.getElementById('sp-gen-go');
		const status = document.getElementById('sp-gen-status');

		expect(go.disabled).toBe(true);
		expect(status.hidden).toBe(false);
		expect(status.textContent).toMatch(/paused/i);
		expect(status.classList.contains('is-error')).toBe(false);
		// The way forward: the lab's own Mesh to Splats lane needs no GPU worker.
		expect(status.querySelector('a')?.getAttribute('href')).toBe('/forge-studio?mode=lab');

		await chooseAndGenerate();
		expect(calls.map((c) => c.url)).not.toContain('/api/forge-upload');
		expect(calls.map((c) => c.url)).not.toContain('/api/forge-splat');
	});

	it('stays offered when the catalog says the lane is available', async () => {
		const calls = await bootPage(json(200, { tools: { triposplat: { label: 'Gaussian splat from an image', available: true } } }));
		expect(document.getElementById('sp-gen-go').disabled).toBe(false);
		expect(document.getElementById('sp-gen-status').hidden).toBe(true);
		await chooseAndGenerate();
		expect(calls.map((c) => c.url)).toContain('/api/forge-upload');
	});

	it('fails open when the catalog cannot be read, leaving the endpoint to answer', async () => {
		const calls = await bootPage(new TypeError('Failed to fetch'));
		expect(document.getElementById('sp-gen-go').disabled).toBe(false);
		await chooseAndGenerate();
		expect(calls.map((c) => c.url)).toContain('/api/forge-splat');
		expect(document.getElementById('sp-gen-status').textContent).toMatch(/not switched on/i);
	});
});
