// The Forge viewer must never leave a blank canvas or a skeleton that never
// ends (src/forge-viewer/viewer-guard.js). Each failure measured on /forge on
// 2026-12-07 is pinned here:
//   - a 404, a corrupt file and a wrong-type file all showed the same "brief
//     network hiccup" copy (model-viewer reports every one of them as
//     "Cannot read properties of undefined (reading 'scene')");
//   - a truncated GLB fired `load` and rendered without its textures, silently;
//   - a KTX2 model whose decoder could not run never fired load or error;
//   - a lost WebGL context showed the load-failure copy and never recovered;
//   - with no WebGL at all, `load` fired over an empty canvas.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import {
	parseGlbHead,
	codecFor,
	classifyViewerFailure,
	failureCopy,
	attachViewerGuard,
	noteViewerModel,
	whenModelShown,
} from '../src/forge-viewer/viewer-guard.js';

// ── fixtures ────────────────────────────────────────────────────────────────

function glbBytes({ json = { asset: { version: '2.0' } }, declaredExtra = 0, version = 2, binBytes = 64 } = {}) {
	const enc = new TextEncoder();
	let jsonBytes = enc.encode(JSON.stringify(json));
	const pad = (4 - (jsonBytes.length % 4)) % 4;
	const padded = new Uint8Array(jsonBytes.length + pad).fill(0x20);
	padded.set(jsonBytes);
	jsonBytes = padded;
	const total = 12 + 8 + jsonBytes.length + 8 + binBytes;
	const out = new Uint8Array(total);
	const dv = new DataView(out.buffer);
	dv.setUint32(0, 0x46546c67, true);
	dv.setUint32(4, version, true);
	dv.setUint32(8, total + declaredExtra, true);
	dv.setUint32(12, jsonBytes.length, true);
	dv.setUint32(16, 0x4e4f534a, true);
	out.set(jsonBytes, 20);
	dv.setUint32(20 + jsonBytes.length, binBytes, true);
	dv.setUint32(24 + jsonBytes.length, 0x004e4942, true);
	return out;
}

const ascii = (s) => new TextEncoder().encode(s);

// A fetch stand-in that answers a Range request the way the /cdn route does:
// 206 with Content-Range carrying the full size.
function rangeFetch(bytes, { status = 206, contentType = 'model/gltf-binary', fullSize = bytes.length } = {}) {
	return vi.fn(async (url, init) => {
		if (status === 404 || status === 410 || status >= 500 || status === 403) {
			return new Response('missing', { status, headers: { 'content-type': 'text/plain' } });
		}
		const range = init?.headers?.Range || init?.headers?.range;
		const m = range && /bytes=(\d+)-(\d+)/.exec(range);
		const end = m ? Math.min(Number(m[2]), bytes.length - 1) : bytes.length - 1;
		const body = bytes.slice(0, end + 1);
		const headers = { 'content-type': contentType };
		if (status === 206) headers['content-range'] = `bytes 0-${end}/${fullSize}`;
		return new Response(body, { status, headers });
	});
}

const networkDown = () => vi.fn(async () => { throw new TypeError('Failed to fetch'); });

// ── parseGlbHead ────────────────────────────────────────────────────────────

describe('parseGlbHead', () => {
	it('reads the GLB header and the required extensions from the JSON chunk', () => {
		const head = parseGlbHead(glbBytes({ json: { asset: { version: '2.0' }, extensionsRequired: ['KHR_draco_mesh_compression'] } }));
		expect(head.kind).toBe('glb');
		expect(head.version).toBe(2);
		expect(head.declaredLength).toBeGreaterThan(20);
		expect(head.extensionsRequired).toEqual(['KHR_draco_mesh_compression']);
	});

	it('names an HTML page, a plain glTF JSON, an icon and an empty body', () => {
		expect(parseGlbHead(ascii('<!doctype html><html>')).kind).toBe('html');
		expect(parseGlbHead(ascii('  {"asset":{"version":"2.0"}}')).kind).toBe('gltf-json');
		expect(parseGlbHead(new Uint8Array([0, 0, 1, 0, 4, 0, 16, 16])).kind).toBe('other');
		expect(parseGlbHead(new Uint8Array()).kind).toBe('empty');
	});

	it('survives a JSON chunk cut off by the read window', () => {
		const full = glbBytes({ json: { asset: { version: '2.0' }, extensionsRequired: ['KHR_texture_basisu'], pad: 'x'.repeat(5000) } });
		const head = parseGlbHead(full.slice(0, 200));
		expect(head.kind).toBe('glb');
		expect(head.extensionsRequired).toEqual([]);
	});
});

// ── classifyViewerFailure ───────────────────────────────────────────────────

describe('classifyViewerFailure', () => {
	const glb = (o) => parseGlbHead(glbBytes(o));
	it.each([
		[{ noWebgl: true }, 'no-webgl'],
		[{ contextLost: true }, 'context-lost'],
		[{ networkError: true }, 'network'],
		[{ status: 404 }, 'not-found'],
		[{ status: 410 }, 'not-found'],
		[{ status: 403 }, 'unavailable'],
		[{ status: 503 }, 'server'],
		[{ status: 206, head: parseGlbHead(ascii('<html>')) }, 'wrong-type'],
		[{ status: 206, head: parseGlbHead(new Uint8Array([0, 0, 1, 0])) }, 'wrong-type'],
		[{ status: 206, head: glb({ declaredExtra: 0 }), totalBytes: 10 }, 'truncated'],
		[{ status: 206, head: glb({ json: { asset: {}, extensionsRequired: ['KHR_draco_mesh_compression'] } }) }, 'decoder'],
		[{ status: 206, head: glb() }, 'corrupt'],
		[{ status: 206, head: glb({ version: 1 }) }, 'corrupt'],
		[{ stalled: true, status: 206, head: glb({ json: { asset: {}, extensionsRequired: ['KHR_texture_basisu'] } }) }, 'decoder'],
		[{ stalled: true, status: 206, head: glb() }, 'stalled'],
		[{}, 'unknown'],
	])('%j is %s', (input, kind) => {
		expect(classifyViewerFailure(input)).toBe(kind);
	});
});

// ── failureCopy ─────────────────────────────────────────────────────────────

describe('failureCopy', () => {
	it('gives every failure a title, a body and a way forward', () => {
		for (const kind of ['not-found', 'network', 'server', 'unavailable', 'wrong-type', 'truncated', 'corrupt', 'decoder', 'stalled', 'context-lost', 'no-webgl', 'unknown']) {
			const c = failureCopy(kind, { codec: 'Draco', hasDownload: true, downloadIsSameFile: true });
			expect(c.title, kind).toMatch(/\w/);
			expect(c.body, kind).toMatch(/\w/);
			expect(c.retry || c.download, `${kind} leaves no way forward`).toBe(true);
		}
	});

	it('does not offer to download a file that is not there or is not a model', () => {
		expect(failureCopy('not-found', { hasDownload: true, downloadIsSameFile: true }).download).toBe(false);
		expect(failureCopy('wrong-type', { hasDownload: true, downloadIsSameFile: true }).download).toBe(false);
		// ...but a different file (the full-resolution original) is still offered.
		expect(failureCopy('not-found', { hasDownload: true, downloadIsSameFile: false }).download).toBe(true);
	});

	it('names the decoder that could not run', () => {
		expect(failureCopy('decoder', { codec: 'KTX2 (Basis Universal)', hasDownload: true }).body).toContain('KTX2');
	});

	// Measured 2026-12-08: a meshopt + KTX2 model (three.js facecap) whose KTX2
	// transcoder died under the CSP was blamed on "the meshopt decoder", the one
	// that had run fine, because only the first required codec was named.
	it('names every decoder a model needs, not just the first', () => {
		const head = { kind: 'glb', extensionsRequired: ['EXT_meshopt_compression', 'KHR_texture_basisu'] };
		expect(codecFor(head)).toBe('meshopt + KTX2 (Basis Universal)');
		// The two meshopt extension names are one decoder.
		expect(codecFor({ kind: 'glb', extensionsRequired: ['EXT_meshopt_compression', 'KHR_meshopt_compression'] })).toBe('meshopt');
		expect(codecFor({ kind: 'glb', extensionsRequired: ['KHR_materials_variants'] })).toBe('');
		expect(failureCopy('decoder', { codec: codecFor(head), hasDownload: true }).body).toContain('meshopt + KTX2');
	});

	it('does not offer a retry that cannot help on a device without WebGL', () => {
		const c = failureCopy('no-webgl', { hasDownload: true });
		expect(c.retry).toBe(false);
		expect(c.download).toBe(true);
	});
});

// ── attachViewerGuard (DOM) ─────────────────────────────────────────────────

function mountViewer() {
	const dom = new JSDOM(
		`<!doctype html><div class="viewer-shell" id="viewer-shell">
			<model-viewer id="viewer"></model-viewer>
			<div class="viewer-skeleton"></div>
			<div class="viewer-load-error" id="viewer-load-error" role="alert">
				<span class="viewer-load-error-icon">!</span>
				<p data-i18n="forge.model_failed_to_load_often_a_brief">Model failed to load.</p>
				<button type="button" class="btn btn--ghost" id="viewer-retry">Retry loading</button>
			</div>
		</div>`,
		{ url: 'https://three.ws/forge', pretendToBeVisual: true },
	);
	const doc = dom.window.document;
	const viewer = doc.getElementById('viewer');
	const shell = doc.getElementById('viewer-shell');
	return { dom, doc, win: dom.window, viewer, shell, panel: doc.getElementById('viewer-load-error') };
}

const fire = (el, type, detail) => el.dispatchEvent(new el.ownerDocument.defaultView.CustomEvent(type, { detail }));
const flush = async (n = 6) => {
	for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

describe('attachViewerGuard', () => {
	let m;
	beforeEach(() => {
		m = mountViewer();
	});
	afterEach(() => {
		vi.useRealTimers();
		m.dom.window.close();
	});

	const attach = (opts = {}) =>
		attachViewerGuard({ viewer: m.viewer, shell: m.shell, win: m.win, webglAvailable: true, stallMs: 45_000, ...opts });

	const panelText = () => m.panel.textContent.replace(/\s+/g, ' ');
	const download = () => m.panel.querySelector('.viewer-load-error-download');
	const poster = () => m.panel.querySelector('.viewer-load-error-poster');

	it('falls back from the delivery variant to the original once, silently', async () => {
		const fetchImpl = rangeFetch(glbBytes());
		attach({ fetchImpl });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/a.web.glb', downloadUrl: 'https://three.ws/cdn/a.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/a.web.glb');
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error("Cannot read properties of undefined (reading 'scene')") });
		await flush();
		expect(m.viewer.getAttribute('src')).toBe('https://three.ws/cdn/a.glb');
		expect(m.shell.classList.contains('has-load-error')).toBe(false);
		expect(m.shell.classList.contains('is-loading')).toBe(true);
	});

	it('explains a 404 instead of blaming the network, and hides the dead download', async () => {
		attach({ fetchImpl: rangeFetch(new Uint8Array(), { status: 404 }) });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/gone.glb', downloadUrl: 'https://three.ws/cdn/gone.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/gone.glb');
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error('x') });
		await flush();
		expect(m.shell.classList.contains('has-load-error')).toBe(true);
		expect(m.shell.dataset.viewerFailure).toBe('not-found');
		expect(panelText()).not.toMatch(/network hiccup/i);
		expect(download().hidden).toBe(true);
		expect(m.doc.getElementById('viewer-retry').hidden).toBe(false);
	});

	it('says a wrong-type file is not a 3D model', async () => {
		attach({ fetchImpl: rangeFetch(ascii('<!doctype html><title>x</title>'), { contentType: 'text/html' }) });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/page.glb', downloadUrl: 'https://three.ws/cdn/page.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/page.glb');
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error('x') });
		await flush();
		expect(m.shell.dataset.viewerFailure).toBe('wrong-type');
	});

	it('offers the download for a corrupt file', async () => {
		attach({ fetchImpl: rangeFetch(glbBytes()) });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/bad.glb', downloadUrl: 'https://three.ws/cdn/bad.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/bad.glb');
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error('x') });
		await flush();
		expect(m.shell.dataset.viewerFailure).toBe('corrupt');
		expect(download().hidden).toBe(false);
		expect(download().getAttribute('href')).toBe('https://three.ws/cdn/bad.glb');
	});

	it('flags a truncated file that model-viewer rendered anyway', async () => {
		const full = glbBytes({ binBytes: 4096 });
		const cut = full.slice(0, 600);
		attach({ fetchImpl: rangeFetch(cut, { fullSize: cut.length }) });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/cut.glb', downloadUrl: 'https://three.ws/cdn/cut.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/cut.glb');
		fire(m.viewer, 'load', {});
		await flush();
		expect(m.shell.dataset.viewerFailure).toBe('truncated');
		expect(m.shell.classList.contains('has-load-error')).toBe(true);
	});

	it('leaves a complete file that loaded alone', async () => {
		const bytes = glbBytes({ binBytes: 4096 });
		attach({ fetchImpl: rangeFetch(bytes) });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/ok.glb', downloadUrl: 'https://three.ws/cdn/ok.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/ok.glb');
		fire(m.viewer, 'load', {});
		await flush();
		expect(m.shell.classList.contains('has-load-error')).toBe(false);
		expect(m.shell.classList.contains('is-loading')).toBe(false);
	});

	it('shows a poster on a lost WebGL context and recovers when it is restored', async () => {
		attach({ fetchImpl: rangeFetch(glbBytes()) });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/a.glb', downloadUrl: 'https://three.ws/cdn/a.glb', posterUrl: 'https://three.ws/cdn/a-poster.webp' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/a.glb');
		fire(m.viewer, 'load', {});
		await flush();
		const canvas = m.doc.createElement('canvas');
		fire(m.viewer, 'error', { type: 'webglcontextlost', sourceError: { target: canvas } });
		await flush();
		expect(m.shell.dataset.viewerFailure).toBe('context-lost');
		expect(poster().hidden).toBe(false);
		expect(poster().getAttribute('src')).toBe('https://three.ws/cdn/a-poster.webp');
		expect(download().hidden).toBe(false);
		canvas.dispatchEvent(new m.win.Event('webglcontextrestored'));
		await flush();
		expect(m.shell.classList.contains('has-load-error')).toBe(false);
		expect(m.shell.dataset.viewerFailure).toBeUndefined();
	});

	it('shows the poster and download instead of an empty canvas when there is no WebGL', async () => {
		attach({ fetchImpl: rangeFetch(glbBytes()), webglAvailable: false });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/a.glb', downloadUrl: 'https://three.ws/cdn/a.glb', posterUrl: 'https://three.ws/cdn/a-poster.webp' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/a.glb');
		await flush();
		expect(m.shell.dataset.viewerFailure).toBe('no-webgl');
		expect(m.doc.getElementById('viewer-retry').hidden).toBe(true);
		expect(poster().hidden).toBe(false);
		// model-viewer still fires `load` without a renderer; that must not clear it.
		fire(m.viewer, 'load', {});
		await flush();
		expect(m.shell.classList.contains('has-load-error')).toBe(true);
	});

	it('ends a load that never settles and names the decoder that hung', async () => {
		vi.useFakeTimers();
		const bytes = glbBytes({ json: { asset: { version: '2.0' }, extensionsRequired: ['KHR_texture_basisu'] } });
		attach({ fetchImpl: rangeFetch(bytes) });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/k.glb', downloadUrl: 'https://three.ws/cdn/k.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/k.glb');
		await vi.advanceTimersByTimeAsync(30_000);
		// Progress keeps a slow-but-moving download alive.
		fire(m.viewer, 'progress', { totalProgress: 0.6 });
		await vi.advanceTimersByTimeAsync(30_000);
		expect(m.shell.classList.contains('has-load-error')).toBe(false);
		await vi.advanceTimersByTimeAsync(20_000);
		expect(m.shell.dataset.viewerFailure).toBe('decoder');
		expect(panelText()).toContain('KTX2');
		// A load that finally lands still wins.
		fire(m.viewer, 'load', {});
		await vi.advanceTimersByTimeAsync(10);
		expect(m.shell.classList.contains('has-load-error')).toBe(false);
	});

	// model-viewer caches a failed load as an empty model under its URL, and its
	// scene remembers that URL, so setting the same src again never refetches.
	// These stand in for the two internals the guard reaches: the scene's url and
	// the caching loader class behind the renderer (static delete(url)).
	function fakeModelViewerInternals(url) {
		const deleted = [];
		class CachingLoader {
			// Like the real one: async, and disposing the empty model a failed
			// load left behind throws, so the promise rejects.
			static async delete(u) {
				deleted.push(u);
				await null;
				throw new TypeError("Cannot read properties of undefined (reading 'scenes')");
			}
		}
		const scene = { url };
		m.viewer[Symbol('scene')] = scene;
		Object.defineProperty(Object.getPrototypeOf(m.viewer), Symbol('renderer'), {
			configurable: true,
			get: () => ({ loader: new CachingLoader() }),
		});
		return { scene, deleted };
	}

	async function failThenRetry(url, fetchImpl = rangeFetch(new Uint8Array(), { status: 503 }), kind = 'server') {
		attach({ fetchImpl });
		noteViewerModel(m.viewer, { src: url, downloadUrl: url, posterUrl: 'https://three.ws/cdn/a.png' });
		m.viewer.setAttribute('src', url);
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error('x') });
		await flush();
		expect(m.shell.dataset.viewerFailure).toBe(kind);
		const seen = [];
		new m.win.MutationObserver((recs) => recs.forEach(() => seen.push(m.viewer.getAttribute('src')))).observe(m.viewer, { attributes: true, attributeFilter: ['src'] });
		m.doc.getElementById('viewer-retry').click();
		expect(m.shell.classList.contains('has-load-error')).toBe(false);
		expect(m.shell.classList.contains('is-loading')).toBe(true);
		// The guard restores the src on the next animation frame (jsdom paints at
		// about 60 Hz), so wait for a real frame rather than a fixed few ticks.
		await new Promise((r) => m.win.requestAnimationFrame(r));
		await flush();
		return seen;
	}

	it('retries in place: forgets the cached failure, then refetches the same file', async () => {
		const url = 'https://three.ws/cdn/a.glb';
		const mv = fakeModelViewerInternals(url);
		const seen = await failThenRetry(url);
		expect(mv.deleted).toEqual([url]);
		expect(mv.scene.url).toBe(null);
		expect(seen).toEqual(['', url]);
	});

	it('retries under a fresh cache key when model-viewer hides its cache, and keeps the same model', async () => {
		const url = 'https://three.ws/cdn/a.glb';
		const seen = await failThenRetry(url);
		expect(seen).toEqual(['', `${url}#viewer-retry=1`]);
		// Still the same model: a second failure keeps its poster and download.
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error('x') });
		await flush();
		expect(m.shell.dataset.viewerFailure).toBe('server');
		expect(poster().getAttribute('src')).toBe('https://three.ws/cdn/a.png');
		expect(m.doc.getElementById('viewer-retry').hidden).toBe(false);
		// A second retry moves to a new key rather than stacking marks.
		m.doc.getElementById('viewer-retry').click();
		await new Promise((r) => m.win.requestAnimationFrame(r));
		await flush();
		expect(m.viewer.getAttribute('src')).toBe(`${url}#viewer-retry=2`);
	});

	it('settles whenModelShown for a model that loads after a retry', async () => {
		const url = 'https://three.ws/cdn/a.glb';
		await failThenRetry(url, rangeFetch(glbBytes()), 'corrupt');
		const shown = whenModelShown(m.viewer);
		fire(m.viewer, 'load', {});
		await flush(12);
		await expect(shown).resolves.toBe(true);
	});

	it('reports a network failure when the probe itself cannot reach the file', async () => {
		attach({ fetchImpl: networkDown() });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/a.glb', downloadUrl: 'https://three.ws/cdn/a.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/a.glb');
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error('x') });
		await flush();
		expect(m.shell.dataset.viewerFailure).toBe('network');
	});

	it('ignores a probe that finishes after the next model was opened', async () => {
		let release;
		const slow = vi.fn(() => new Promise((r) => { release = () => r(new Response('', { status: 404 })); }));
		attach({ fetchImpl: slow });
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/old.glb', downloadUrl: 'https://three.ws/cdn/old.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/old.glb');
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error('x') });
		await flush();
		noteViewerModel(m.viewer, { src: 'https://three.ws/cdn/new.glb', downloadUrl: 'https://three.ws/cdn/new.glb' });
		m.viewer.setAttribute('src', 'https://three.ws/cdn/new.glb');
		release();
		await flush();
		expect(m.shell.classList.contains('has-load-error')).toBe(false);
	});
});

// Forge celebrates a finished model (confetti, the "Your first 3D creation"
// card, the "what now?" card) off the done signal. Measured on /forge on
// 2026-12-08: that signal fired the moment `src` was set, so a model whose file
// 404'd got confetti over "This model file is not there". whenModelShown says
// whether the person actually got to see the model.
describe('whenModelShown', () => {
	let m;
	beforeEach(() => {
		m = mountViewer();
	});
	afterEach(() => {
		m.dom.window.close();
	});

	const attach = (opts = {}) =>
		attachViewerGuard({ viewer: m.viewer, shell: m.shell, win: m.win, webglAvailable: true, stallMs: 45_000, ...opts });
	const show = (src, downloadUrl = src) => {
		noteViewerModel(m.viewer, { src, downloadUrl });
		m.viewer.setAttribute('src', src);
	};
	const outcome = (p) => {
		const box = { value: 'pending' };
		p.then((v) => (box.value = v));
		return box;
	};

	it('is true once a complete model has loaded', async () => {
		attach({ fetchImpl: rangeFetch(glbBytes({ binBytes: 4096 })) });
		show('https://three.ws/cdn/ok.glb');
		const shown = outcome(whenModelShown(m.viewer));
		await flush();
		expect(shown.value).toBe('pending');
		fire(m.viewer, 'load', {});
		await flush();
		expect(shown.value).toBe(true);
	});

	it('is false when the file is not there', async () => {
		attach({ fetchImpl: rangeFetch(new Uint8Array(), { status: 404 }) });
		show('https://three.ws/cdn/gone.glb');
		const shown = outcome(whenModelShown(m.viewer));
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error('x') });
		await flush();
		expect(shown.value).toBe(false);
	});

	it('is false for a truncated file model-viewer rendered anyway', async () => {
		const cut = glbBytes({ binBytes: 4096 }).slice(0, 600);
		attach({ fetchImpl: rangeFetch(cut, { fullSize: cut.length }) });
		show('https://three.ws/cdn/cut.glb');
		const shown = outcome(whenModelShown(m.viewer));
		fire(m.viewer, 'load', {});
		await flush();
		expect(shown.value).toBe(false);
	});

	it('waits through the silent fallback to the original and is true when that loads', async () => {
		attach({ fetchImpl: rangeFetch(glbBytes({ binBytes: 4096 })) });
		show('https://three.ws/cdn/a.web.glb', 'https://three.ws/cdn/a.glb');
		const shown = outcome(whenModelShown(m.viewer));
		fire(m.viewer, 'error', { type: 'loadfailure', sourceError: new Error('x') });
		await flush();
		expect(m.viewer.getAttribute('src')).toBe('https://three.ws/cdn/a.glb');
		expect(shown.value).toBe('pending');
		fire(m.viewer, 'load', {});
		await flush();
		expect(shown.value).toBe(true);
	});

	it('is false when the next model replaces it before it loads', async () => {
		attach({ fetchImpl: rangeFetch(glbBytes({ binBytes: 4096 })) });
		show('https://three.ws/cdn/old.glb');
		const shown = outcome(whenModelShown(m.viewer));
		await flush();
		show('https://three.ws/cdn/new.glb');
		await flush();
		expect(shown.value).toBe(false);
	});

	it('is false on a device that cannot show 3D at all', async () => {
		attach({ fetchImpl: rangeFetch(glbBytes()), webglAvailable: false });
		show('https://three.ws/cdn/a.glb');
		const shown = outcome(whenModelShown(m.viewer));
		await flush();
		expect(shown.value).toBe(false);
	});

	it('without a guard, follows the viewer\'s own load and error events', async () => {
		show('https://three.ws/cdn/plain.glb');
		const ok = outcome(whenModelShown(m.viewer));
		fire(m.viewer, 'load', {});
		await flush();
		expect(ok.value).toBe(true);
		const bad = outcome(whenModelShown(m.viewer));
		fire(m.viewer, 'error', { type: 'loadfailure' });
		await flush();
		expect(bad.value).toBe(false);
	});
});
