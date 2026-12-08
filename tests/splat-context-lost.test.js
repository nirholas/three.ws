// @vitest-environment jsdom
//
// When the browser drops the Splat Viewer's WebGL context (a GPU reset, or a
// phone reclaiming GPU memory while the tab was in the background), the page
// told the visitor to "load the scene again" and offered only "Try a sample".
// The scene's bytes were still in memory, yet the only way back to the visitor's
// own file was to pick it or paste its link again. Found on 2026-12-08
// (forge-hardening order 138). The error now carries a primary "Restore the
// scene" action that rebuilds the scene from the bytes already held.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// jsdom has no GPU: the renderer, the capability probe and the 360 backdrop are
// the only modules stubbed. The viewer's state machine is the real code.
const mounts = [];
vi.mock('../src/splat-stage.js', () => ({
	SPLAT_EXTENSIONS: ['.ply', '.spz', '.splat', '.ksplat', '.sog'],
	SPLAT_EXTENSIONS_LABEL: '.ply, .spz, .splat, .ksplat, or .sog',
	loadSpark: async () => ({ SplatFileType: { SPLAT: 'splat' } }),
	detectSplatFormat: () => 'splat',
	mountSplatScene: async (host, buffer, opts) => {
		mounts.push({ buffer, opts });
		return { count: buffer.byteLength / 32, dispose() {}, recenter() {}, setOnFrame() {}, setOnRendered() {}, scene: { background: null } };
	},
}));
vi.mock('../src/splat-capability.js', () => ({
	detectSplatSupport: () => ({ ok: true }),
	rememberForce3d: () => {},
}));
vi.mock('../src/viewer/pano-stage.js', () => ({
	PanoController: class { restore() {} load() {} getBackgroundTexture() { return null; } applyToScene() {} },
}));
vi.mock('../src/viewer/pano-panel.js', () => ({
	createPanoPanel: () => ({ el: document.createElement('div') }),
	createPanoOverlay: () => {},
	attachPanoDrop: () => {},
}));

const PAGE = readFileSync(resolve(import.meta.dirname, '../pages/splat.html'), 'utf8');
const BODY = PAGE.slice(PAGE.indexOf('<body>') + '<body>'.length, PAGE.lastIndexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');

const flush = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

async function bootWithScene() {
	vi.resetModules();
	mounts.length = 0;
	document.body.innerHTML = BODY;
	globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }));
	globalThis.URL.createObjectURL = () => 'blob:splat';
	globalThis.URL.revokeObjectURL = () => {};
	await import('../src/splat-viewer.js');
	await flush();
	const input = document.getElementById('sp-file');
	const bytes = new Uint8Array(32 * 64);
	Object.defineProperty(input, 'files', { value: [new File([bytes], 'capture.splat')], configurable: true });
	input.dispatchEvent(new Event('change'));
	await flush(20);
}

afterEach(() => {
	document.body.innerHTML = '';
});

describe('Splat Viewer after the browser drops the WebGL context', () => {
	it('offers a Restore action that rebuilds the scene from the bytes in memory', async () => {
		await bootWithScene();
		expect(mounts).toHaveLength(1);
		expect(document.getElementById('sp-hud').hidden).toBe(false);

		mounts[0].opts.onContextLost();
		await flush();

		const error = document.getElementById('sp-error');
		const action = document.getElementById('sp-error-action');
		expect(error.hidden).toBe(false);
		expect(document.getElementById('sp-error-title').textContent).toMatch(/context was lost/i);
		expect(action.hidden).toBe(false);
		expect(action.textContent).toMatch(/restore/i);

		action.click();
		await flush(20);

		expect(mounts).toHaveLength(2);
		expect(mounts[1].buffer.byteLength).toBe(mounts[0].buffer.byteLength);
		expect(error.hidden).toBe(true);
		expect(document.getElementById('sp-hud-label').textContent).toMatch(/capture\.splat|64 splats/);
	});
});
