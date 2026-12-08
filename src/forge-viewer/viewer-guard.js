// Keeps the Forge viewer honest: every model either renders or the viewer says
// what went wrong and offers a way forward. Never a blank canvas, never a
// skeleton that runs forever.
//
// <model-viewer> 4.4 reports every load failure the same way: its `error` event
// carries "Cannot read properties of undefined (reading 'scene')" for a 404, a
// corrupt file and an HTML page alike (the real GLTFLoader error only reaches
// the console). A truncated GLB fires `load` and renders without its textures,
// a decoder that cannot run fires nothing at all, and with no WebGL `load`
// still fires over an empty canvas. So this guard finds out for itself:
//
//   - on `error` it retries the full-resolution original once when the page
//     showed a lighter delivery variant, then probes the file with a small
//     Range request and names the failure (missing, server, network, not a
//     model, incomplete, damaged, needs a decoder);
//   - after `load` it reads the 12-byte GLB header and compares the declared
//     length with the size the server reports, which catches a truncated file;
//   - a watchdog ends a load that stops making progress;
//   - a lost WebGL context shows the poster and the download until the browser
//     restores the context, then gets out of the way;
//   - with no WebGL at all it shows the poster and the download straight away.
//
// The panel reuses the page's existing `.viewer-load-error` block and its retry
// button, and adds the poster, a title and a download link to it.

import { t as ft, onLocaleChange } from '../forge-i18n.js';
import './viewer.css';

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const PROBE_BYTES = 65536;
const HEADER_BYTES = 20;

// Required extensions that need a decoder beyond the browser's own image
// support, and the name the reader knows each one by.
const CODECS = {
	KHR_draco_mesh_compression: 'Draco',
	EXT_meshopt_compression: 'meshopt',
	KHR_meshopt_compression: 'meshopt',
	KHR_texture_basisu: 'KTX2 (Basis Universal)',
};

/**
 * Read what a file's first bytes say it is.
 * @param {Uint8Array|ArrayBuffer} input
 * @returns {{ kind: 'glb'|'gltf-json'|'html'|'other'|'empty', version?: number, declaredLength?: number, extensionsRequired?: string[] }}
 */
export function parseGlbHead(input) {
	const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || []);
	if (!bytes.length) return { kind: 'empty' };
	if (bytes.length >= 12) {
		const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		if (dv.getUint32(0, true) === GLB_MAGIC) {
			const head = { kind: 'glb', version: dv.getUint32(4, true), declaredLength: dv.getUint32(8, true), extensionsRequired: [] };
			if (bytes.length >= 20 && dv.getUint32(16, true) === CHUNK_JSON) {
				const len = dv.getUint32(12, true);
				if (20 + len <= bytes.length) {
					try {
						const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len)));
						if (Array.isArray(json?.extensionsRequired)) head.extensionsRequired = json.extensionsRequired.filter((e) => typeof e === 'string');
					} catch {
						head.jsonUnreadable = true;
					}
				}
			}
			return head;
		}
	}
	const text = new TextDecoder().decode(bytes.subarray(0, 256)).replace(/^\ufeff/, '').trimStart();
	if (text.startsWith('<')) return { kind: 'html' };
	if (text.startsWith('{')) return { kind: 'gltf-json' };
	return { kind: 'other' };
}

/**
 * Every decoder a parsed head needs, by the name a reader knows it, or ''.
 * All of them, so a model that needs meshopt and KTX2 is not blamed on the one
 * that ran fine when the other is the one that died.
 */
export function codecFor(head) {
	const names = [];
	for (const ext of head?.extensionsRequired || []) if (CODECS[ext] && !names.includes(CODECS[ext])) names.push(CODECS[ext]);
	return names.join(' + ');
}

/**
 * Name a viewer failure from what is known about it.
 * @param {{ noWebgl?: boolean, contextLost?: boolean, networkError?: boolean, status?: number, head?: ReturnType<typeof parseGlbHead>, totalBytes?: number, stalled?: boolean }} f
 */
export function classifyViewerFailure(f = {}) {
	if (f.noWebgl) return 'no-webgl';
	if (f.contextLost) return 'context-lost';
	if (f.networkError) return 'network';
	const status = Number(f.status) || 0;
	if (status === 404 || status === 410) return 'not-found';
	if (status >= 500) return 'server';
	if (status >= 400) return 'unavailable';
	const head = f.head;
	if (head) {
		if (head.kind === 'html' || head.kind === 'other') return 'wrong-type';
		if (head.kind === 'empty') return 'truncated';
		if (head.kind === 'glb') {
			if (Number.isFinite(f.totalBytes) && f.totalBytes < head.declaredLength) return 'truncated';
			if (head.version !== 2) return 'corrupt';
			if (codecFor(head)) return 'decoder';
		}
		return f.stalled ? 'stalled' : 'corrupt';
	}
	return f.stalled ? 'stalled' : 'unknown';
}

// One entry per failure, each a literal so the translation coverage test can
// check it against public/locales/en.json.
const COPY = {
	'not-found': () => ({
		title: ft('forge.ui.viewer_fail_not_found_title', 'This model file is not there'),
		body: ft('forge.ui.viewer_fail_not_found_body', 'The server has no file at this address. It may have been removed, or the link is out of date.'),
	}),
	network: () => ({
		title: ft('forge.ui.viewer_fail_network_title', "Couldn't reach the model file"),
		body: ft('forge.ui.viewer_fail_network_body', 'The connection dropped before the model arrived. Check your connection and retry.'),
	}),
	server: () => ({
		title: ft('forge.ui.viewer_fail_server_title', 'The file server had a problem'),
		body: ft('forge.ui.viewer_fail_server_body', 'The server failed while sending the model. This is usually brief, so retry in a moment.'),
	}),
	unavailable: (v) => ({
		title: ft('forge.ui.viewer_fail_unavailable_title', 'This model file is not available'),
		body: ft('forge.ui.viewer_fail_unavailable_body', 'The server refused to send the file (status {{status}}). Retry, or download it directly.', v),
	}),
	'wrong-type': () => ({
		title: ft('forge.ui.viewer_fail_wrong_type_title', 'This file is not a 3D model'),
		body: ft('forge.ui.viewer_fail_wrong_type_body', 'The address returned a web page or another kind of file instead of a GLB model.'),
	}),
	truncated: () => ({
		title: ft('forge.ui.viewer_fail_truncated_title', 'The model file is incomplete'),
		body: ft('forge.ui.viewer_fail_truncated_body', 'Only part of the file arrived, so geometry or textures are missing. Retry to fetch it again.'),
	}),
	corrupt: () => ({
		title: ft('forge.ui.viewer_fail_corrupt_title', 'The model file is damaged'),
		body: ft('forge.ui.viewer_fail_corrupt_body', 'The file is a GLB, but the viewer could not read it. Download it to try another 3D tool.'),
	}),
	decoder: (v) => ({
		title: ft('forge.ui.viewer_fail_decoder_title', "Couldn't decode this model"),
		body: ft('forge.ui.viewer_fail_decoder_body', 'The {{codec}} decoder this model needs did not run. Retry, or download the file to open it in another 3D tool.', v),
	}),
	stalled: () => ({
		title: ft('forge.ui.viewer_fail_stalled_title', 'The model is taking too long'),
		body: ft('forge.ui.viewer_fail_stalled_body', 'Nothing new has arrived for a while. Retry, or download the file directly.'),
	}),
	'context-lost': () => ({
		title: ft('forge.ui.viewer_fail_context_lost_title', 'The 3D view paused'),
		body: ft('forge.ui.viewer_fail_context_lost_body', 'Your device reclaimed the graphics memory. The view comes back on its own; retry to bring it back now.'),
	}),
	'no-webgl': () => ({
		title: ft('forge.ui.viewer_fail_no_webgl_title', '3D view is not available here'),
		body: ft('forge.ui.viewer_fail_no_webgl_body', 'This browser or device has WebGL turned off, so the model cannot be shown in 3D. Download the GLB to open it in another viewer.'),
	}),
	unknown: () => ({
		title: ft('forge.ui.viewer_fail_unknown_title', 'Model failed to load'),
		body: ft('forge.ui.viewer_fail_unknown_body', 'Something went wrong showing this model. Retry, or download the file directly.'),
	}),
};

// A download of the very file that failed only helps when the file exists and
// is a model: not for a 404, an HTML page or a file that is cut short.
const DEAD_FILE = new Set(['not-found', 'wrong-type', 'truncated']);

/**
 * The words and the ways forward for one failure.
 * @param {string} kind a classifyViewerFailure() result
 * @param {{ codec?: string, status?: number, hasDownload?: boolean, downloadIsSameFile?: boolean }} [ctx]
 * @returns {{ title: string, body: string, retry: boolean, download: boolean }}
 */
export function failureCopy(kind, ctx = {}) {
	const make = COPY[kind] || COPY.unknown;
	const { title, body } = make({ codec: ctx.codec || 'compression', status: ctx.status || '' });
	const download = Boolean(ctx.hasDownload) && !(DEAD_FILE.has(kind) && ctx.downloadIsSameFile !== false);
	return { title, body, retry: kind !== 'no-webgl', download };
}

const isHttp = (url) => /^https?:/i.test(String(url || ''));

function webglWorks(doc) {
	try {
		const canvas = doc.createElement('canvas');
		return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
	} catch {
		return false;
	}
}

// Read up to `limit` bytes of a response and stop: a server that ignores Range
// must not make the probe download the whole model.
async function readHead(res, limit) {
	if (!res.body?.getReader) return new Uint8Array(await res.arrayBuffer()).subarray(0, limit);
	const reader = res.body.getReader();
	const parts = [];
	let got = 0;
	while (got < limit) {
		const { done, value } = await reader.read();
		if (done) break;
		parts.push(value);
		got += value.length;
	}
	reader.cancel().catch(() => {});
	const out = new Uint8Array(Math.min(got, limit));
	let at = 0;
	for (const p of parts) {
		const take = Math.min(p.length, out.length - at);
		out.set(p.subarray(0, take), at);
		at += take;
		if (at >= out.length) break;
	}
	return out;
}

function totalFrom(res) {
	const range = res.headers.get('content-range');
	const m = range && /\/(\d+)\s*$/.exec(range);
	if (m) return Number(m[1]);
	if (res.status === 200 && !res.headers.get('content-encoding')) {
		const len = Number(res.headers.get('content-length'));
		if (Number.isFinite(len) && len >= 0 && res.headers.get('content-length') !== null) return len;
	}
	return undefined;
}

/**
 * Fetch the first bytes of a model and report what came back.
 * @returns {Promise<{ networkError?: boolean, status?: number, head?: object, totalBytes?: number }>}
 */
export async function probeModel(url, { fetchImpl, bytes = PROBE_BYTES } = {}) {
	let res;
	try {
		res = await fetchImpl(url, { headers: { Range: `bytes=0-${bytes - 1}` }, credentials: 'same-origin' });
	} catch {
		return { networkError: true };
	}
	if (!res.ok) {
		res.body?.cancel?.().catch(() => {});
		return { status: res.status };
	}
	try {
		const head = parseGlbHead(await readHead(res, bytes));
		return { status: res.status, head, totalBytes: totalFrom(res) };
	} catch {
		return { networkError: true };
	}
}

const notes = new WeakMap();
const guards = new WeakMap();

// Retrying a failed model. model-viewer caches a failed load as an empty model
// under its URL, and its scene remembers that URL, so putting the same src back
// never refetches: Retry looked busy and then stalled. The guard drops both
// through model-viewer's own cache (the renderer's loader class has a static
// delete(url)) so the src attribute every Forge panel watches stays the plain
// URL. If a later model-viewer hides those internals, the retry goes out under
// a fragment the guard owns instead: fetch never sends a fragment, so servers
// and signed URLs see the same request, but the cache key is new.
const RETRY_MARK = /[#&]viewer-retry=\d+$/;
const withoutRetryMark = (src) => String(src || '').replace(RETRY_MARK, '');
const withRetryMark = (src, n) => `${src}${src.includes('#') ? '&' : '#'}viewer-retry=${n}`;

function modelViewerInternal(viewer, name) {
	for (let o = viewer; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
		for (const sym of Object.getOwnPropertySymbols(o)) if (sym.description === name) return viewer[sym];
	}
	return undefined;
}

function forgetFailedLoad(viewer, src) {
	const scene = modelViewerInternal(viewer, 'scene');
	const cache = modelViewerInternal(viewer, 'renderer')?.loader?.constructor;
	if (!scene || !('url' in scene) || typeof cache?.delete !== 'function') return false;
	// The entry leaves the cache at once; disposing the empty model a failed
	// load leaves behind then throws inside model-viewer, and that is harmless.
	Promise.resolve(cache.delete(src)).catch(() => {});
	scene.url = null;
	return true;
}

/**
 * Tell the guard what the page is about to show, before it sets `src`.
 * @param {Element} viewer
 * @param {{ src: string, downloadUrl?: string, posterUrl?: string }} info
 *   src: the file the viewer loads (often the lighter delivery variant);
 *   downloadUrl: the full-resolution original, tried once if src fails and
 *   offered as the download; posterUrl: a still shown when 3D cannot be.
 */
export function noteViewerModel(viewer, info) {
	if (!viewer || !info?.src) return;
	notes.set(viewer, { src: info.src, downloadUrl: info.downloadUrl || '', posterUrl: info.posterUrl || '' });
	const guard = guards.get(viewer);
	if (guard) queueMicrotask(guard.sync);
}

/**
 * Whether the person actually got to see the model the page just set: true
 * once it has loaded (and, for a remote file, passed the truncation check),
 * false when the guard shows a failure panel or the next model replaces it
 * first. The silent fallback to the original keeps it waiting. Anything that
 * celebrates a finished model waits on this, never on setting `src`.
 * @param {Element} viewer
 * @returns {Promise<boolean>}
 */
export function whenModelShown(viewer) {
	if (!viewer) return Promise.resolve(false);
	const guard = guards.get(viewer);
	if (guard) return guard.whenShown();
	return new Promise((resolve) => {
		const done = (shown) => {
			viewer.removeEventListener('load', onLoad);
			viewer.removeEventListener('error', onError);
			resolve(shown);
		};
		const onLoad = () => done(true);
		const onError = () => done(false);
		viewer.addEventListener('load', onLoad);
		viewer.addEventListener('error', onError);
	});
}

/**
 * Watch a <model-viewer> and keep its failure panel truthful.
 * @param {{ viewer: Element, shell: Element, win?: Window, fetchImpl?: typeof fetch, webglAvailable?: boolean, stallMs?: number }} opts
 * @returns {{ sync: () => void, retry: () => void, failure: () => string|null, destroy: () => void }}
 */
export function attachViewerGuard({ viewer, shell, win, fetchImpl, webglAvailable, stallMs = 45_000 }) {
	if (!viewer || !shell) return null;
	const doc = viewer.ownerDocument;
	win = win || doc.defaultView;
	fetchImpl = fetchImpl || win.fetch.bind(win);
	const hasWebgl = webglAvailable ?? webglWorks(doc);
	const ui = buildPanel(shell, doc);

	const state = {
		src: null,
		entry: null,
		token: 0,
		loaded: false,
		failure: null,
		failureCtx: null,
		stallTimer: 0,
		restoreCleanup: null,
		shown: false,
		waiters: [],
		retries: 0,
	};

	// whenModelShown() callers, each waiting on one model (its note's src).
	const targetSrc = () => notes.get(viewer)?.src || currentSrc();
	function settle(src, shown) {
		state.waiters = state.waiters.filter((w) => {
			if (w.src !== src) return true;
			w.resolve(shown);
			return false;
		});
	}
	function settleReplaced() {
		const live = state.entry?.src;
		state.waiters = state.waiters.filter((w) => {
			if (w.src === live) return true;
			w.resolve(false);
			return false;
		});
	}
	function whenShown() {
		const src = targetSrc();
		if (!src) return Promise.resolve(false);
		if (state.entry?.src === src && state.src) {
			if (state.shown) return Promise.resolve(true);
			if (state.failure && state.failure !== 'context-lost') return Promise.resolve(false);
		}
		return new Promise((resolve) => state.waiters.push({ src, resolve }));
	}

	const currentSrc = () => viewer.getAttribute('src') || '';
	// The model a src shows: a retry under a fresh cache key is the same model.
	const modelSrc = () => withoutRetryMark(state.src);

	function entryFor(src) {
		src = withoutRetryMark(src);
		const note = notes.get(viewer);
		if (note && (src === note.src || (note.downloadUrl && src === note.downloadUrl))) return note;
		return { src, downloadUrl: isHttp(src) ? src : '', posterUrl: viewer.getAttribute('poster') || '' };
	}

	function clearStall() {
		if (state.stallTimer) win.clearTimeout(state.stallTimer);
		state.stallTimer = 0;
	}

	function armStall() {
		clearStall();
		if (!stallMs || state.loaded || state.failure) return;
		const token = state.token;
		state.stallTimer = win.setTimeout(() => {
			state.stallTimer = 0;
			if (token === state.token && !state.loaded && !state.failure) diagnose({ stalled: true });
		}, stallMs);
	}

	function clearFailure() {
		state.failure = null;
		state.failureCtx = null;
		delete shell.dataset.viewerFailure;
		shell.classList.remove('has-load-error');
		state.restoreCleanup?.();
		state.restoreCleanup = null;
	}

	function sync() {
		const src = currentSrc();
		if (src === state.src) return;
		state.src = src;
		state.token += 1;
		state.loaded = false;
		clearStall();
		if (!src) return;
		const prev = state.entry;
		state.entry = entryFor(src);
		if (state.entry !== prev) state.shown = false;
		settleReplaced();
		if (state.failure !== 'no-webgl' || prev?.src !== state.entry.src) clearFailure();
		if (!hasWebgl) {
			render('no-webgl');
			return;
		}
		shell.classList.add('is-loading');
		armStall();
	}

	function render(kind, ctx = {}) {
		clearStall();
		const entry = state.entry || entryFor(currentSrc());
		state.failure = kind;
		state.failureCtx = ctx;
		if (kind !== 'context-lost' && entry.src) settle(entry.src, false);
		shell.dataset.viewerFailure = kind;
		shell.classList.add('has-load-error');
		shell.classList.remove('is-loading');
		const downloadUrl = entry.downloadUrl || '';
		const copy = failureCopy(kind, {
			codec: ctx.codec,
			status: ctx.status,
			hasDownload: Boolean(downloadUrl),
			downloadIsSameFile: downloadUrl === modelSrc(),
		});
		ui.title.textContent = copy.title;
		ui.body.textContent = copy.body;
		if (ui.retry) ui.retry.hidden = !copy.retry;
		ui.download.hidden = !copy.download;
		if (copy.download) ui.download.setAttribute('href', downloadUrl);
		else ui.download.removeAttribute('href');
		ui.download.textContent = ft('forge.ui.viewer_download_glb', 'Download GLB');
		if (entry.posterUrl) {
			if (ui.poster.getAttribute('src') !== entry.posterUrl) ui.poster.setAttribute('src', entry.posterUrl);
			ui.poster.hidden = false;
		} else {
			ui.poster.hidden = true;
			ui.poster.removeAttribute('src');
		}
	}

	// The original is the same model at full resolution; the delivery variant
	// is an optimisation. Swapping is silent: the skeleton stays up.
	function tryOriginal() {
		const entry = state.entry;
		if (!entry?.downloadUrl || entry.downloadUrl === modelSrc() || entry.src !== modelSrc()) return false;
		viewer.setAttribute('src', entry.downloadUrl);
		sync();
		return true;
	}

	async function diagnose(extra = {}) {
		const token = state.token;
		const src = state.src;
		if (!src) return;
		const probe = await probeModel(src, { fetchImpl });
		if (token !== state.token || state.loaded) return;
		const kind = classifyViewerFailure({ ...probe, ...extra });
		render(kind, { codec: codecFor(probe.head), status: probe.status });
	}

	async function checkIntegrity() {
		const token = state.token;
		const src = state.src;
		if (!isHttp(src)) return;
		const probe = await probeModel(src, { fetchImpl, bytes: HEADER_BYTES });
		if (token !== state.token) return;
		if (probe.head?.kind !== 'glb' || !Number.isFinite(probe.totalBytes)) return;
		if (probe.totalBytes >= probe.head.declaredLength) return;
		state.loaded = false;
		if (tryOriginal()) return;
		render('truncated');
	}

	function onError(event) {
		sync();
		const detail = event?.detail || {};
		if (detail.type === 'webglcontextlost') {
			onContextLost(detail.sourceError?.target);
			return;
		}
		if (!state.src || state.failure === 'no-webgl') return;
		state.loaded = false;
		if (tryOriginal()) return;
		shell.classList.add('is-loading');
		diagnose();
	}

	function onContextLost(canvas) {
		render('context-lost');
		if (!canvas?.addEventListener) return;
		const onRestored = () => {
			state.restoreCleanup = null;
			if (state.failure !== 'context-lost') return;
			if (state.loaded) clearFailure();
			else retry();
		};
		canvas.addEventListener('webglcontextrestored', onRestored, { once: true });
		state.restoreCleanup = () => canvas.removeEventListener('webglcontextrestored', onRestored);
	}

	function onLoad() {
		sync();
		if (!hasWebgl) return;
		clearStall();
		state.loaded = true;
		shell.classList.remove('is-loading');
		if (state.failure && state.failure !== 'context-lost') clearFailure();
		const token = state.token;
		checkIntegrity().then(() => {
			if (token !== state.token || !state.loaded || state.failure) return;
			state.shown = true;
			if (state.entry?.src) settle(state.entry.src, true);
		});
	}

	function onProgress() {
		sync();
		if (!state.loaded && !state.failure) armStall();
	}

	function retry() {
		const failed = state.src || currentSrc();
		const src = withoutRetryMark(failed);
		if (!src) return;
		clearFailure();
		shell.classList.add('is-loading');
		viewer.setAttribute('src', '');
		sync();
		win.requestAnimationFrame(() => {
			state.retries += 1;
			viewer.setAttribute('src', forgetFailedLoad(viewer, failed) ? src : withRetryMark(src, state.retries));
			sync();
		});
	}

	const onRetryClick = () => retry();
	const observer = new win.MutationObserver(sync);
	observer.observe(viewer, { attributes: true, attributeFilter: ['src'] });
	viewer.addEventListener('error', onError);
	viewer.addEventListener('load', onLoad);
	viewer.addEventListener('progress', onProgress);
	ui.retry?.addEventListener('click', onRetryClick);
	const offLocale = onLocaleChange(() => {
		if (state.failure) render(state.failure, state.failureCtx || {});
	});

	const api = {
		sync,
		retry,
		whenShown,
		failure: () => state.failure,
		destroy() {
			observer.disconnect();
			clearStall();
			state.restoreCleanup?.();
			viewer.removeEventListener('error', onError);
			viewer.removeEventListener('load', onLoad);
			viewer.removeEventListener('progress', onProgress);
			ui.retry?.removeEventListener('click', onRetryClick);
			if (typeof offLocale === 'function') offLocale();
			guards.delete(viewer);
		},
	};
	guards.set(viewer, api);
	sync();
	return api;
}

// Fill out the page's `.viewer-load-error` block: a poster still, a title, the
// existing message and an actions row holding the retry button and a download.
function buildPanel(shell, doc) {
	let panel = shell.querySelector('.viewer-load-error');
	if (!panel) {
		panel = doc.createElement('div');
		panel.className = 'viewer-load-error';
		panel.setAttribute('role', 'alert');
		shell.appendChild(panel);
	}
	const icon = panel.querySelector('.viewer-load-error-icon');
	let poster = panel.querySelector('.viewer-load-error-poster');
	if (!poster) {
		poster = doc.createElement('img');
		poster.className = 'viewer-load-error-poster';
		poster.alt = '';
		poster.decoding = 'async';
		poster.hidden = true;
		poster.addEventListener('error', () => {
			poster.hidden = true;
		});
		poster.addEventListener('load', () => {
			if (poster.getAttribute('src')) poster.hidden = false;
		});
		panel.insertBefore(poster, panel.firstChild);
	}
	let title = panel.querySelector('.viewer-load-error-title');
	if (!title) {
		title = doc.createElement('strong');
		title.className = 'viewer-load-error-title';
		panel.insertBefore(title, icon ? icon.nextSibling : poster.nextSibling);
	}
	let body = panel.querySelector('p');
	if (!body) {
		body = doc.createElement('p');
		title.after(body);
	}
	// The script writes this message from now on; the catalog pass must not
	// put the generic placeholder back over it.
	body.setAttribute('data-i18n-owned', '1');
	let actions = panel.querySelector('.viewer-load-error-actions');
	if (!actions) {
		actions = doc.createElement('div');
		actions.className = 'viewer-load-error-actions';
		body.after(actions);
	}
	const retry = panel.querySelector('#viewer-retry, .viewer-load-error-retry');
	if (retry && retry.parentElement !== actions) actions.appendChild(retry);
	let download = panel.querySelector('.viewer-load-error-download');
	if (!download) {
		download = doc.createElement('a');
		// Same look as the page's own retry button, whatever its button classes are.
		download.className = `${retry?.className || 'btn btn--ghost'} viewer-load-error-download`;
		download.setAttribute('download', '');
		download.rel = 'noopener';
		download.hidden = true;
		actions.appendChild(download);
	}
	return { panel, poster, title, body, retry, download };
}
