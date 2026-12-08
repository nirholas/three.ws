// Splat Viewer - render Gaussian-splat / radiance-field avatars in the browser.
//
// Loads a .ply (plain or compressed), .spz, .splat, .ksplat, or .sog from a URL
// (?src=), a file upload, or a procedurally generated sample. Every state is
// designed: idle, fetching, decoding, sorting, error, and the live HUD.
//
// The renderer itself lives in `src/splat-stage.js`, shared with the Forge
// Studio Lab, which needs the same scene and the same three non-obvious Spark
// behaviours. This file is the page: fetching, format plumbing, and the states.

import { Color } from 'three';
import { loadSpark, detectSplatFormat, mountSplatScene, SPLAT_EXTENSIONS_LABEL } from './splat-stage.js';
import { initHotspotTimeline } from './splat-hotspots.js';
import { generateSplat, validatePhoto, SplatGenerateError } from './splat-generate.js';
import { loadForgeTools, toolUnavailable } from './forge-tool-availability.js';
import { fetchSplatBytes, currentByteBudget, formatBytes, formatProgress } from './splat-fetch.js';
import { splatDownloadName, splatMimeType, sniffSplatFileType } from './splat-files.js';
import { detectSplatSupport, rememberForce3d } from './splat-capability.js';
import { decodePreviewPoints, drawSplatPreview } from './splat-preview.js';
import { PanoController } from './viewer/pano-stage.js';
import { createPanoPanel, createPanoOverlay, attachPanoDrop } from './viewer/pano-panel.js';

const $ = (s, r = document) => r.querySelector(s);

const STAGE = () => $('#sp-stage');
const HOST = () => $('#sp-host');

// -- Active scene lifecycle ---------------------------------------------------
let _scene = null; // handle from mountSplatScene
let _token = 0; // guards a slow load finishing after a newer one started
let _downloadUrl = null; // blob URL backing the download button
let _lastRender = null; // { buffer, fileType, fileName, label, flip }, for recenter and bfcache restore
let _fetchController = null; // aborts the in-flight remote fetch when a newer load starts or the page hides
let _fallback = null; // { points, flip } while the still preview is showing, for redraw on resize
let _inflight = null; // re-runs the remote load whose bytes are still streaming
let _interrupted = null; // that load, when a page hide cut it off, to resume on a bfcache restore
let _hotspots = null; // handle from initHotspotTimeline, wired in init()
let _pano = null; // PanoController: the user's 360 photo as the splat backdrop
let _baseBackground = null; // the scene's own background, restored when the photo is cleared

// Write the 360 backdrop onto the live scene. mountSplatScene builds a fresh
// renderer and scene for every load, so this runs after each mount as well as
// whenever a control changes.
function applyPano() {
	const scene = _scene?.scene;
	if (!scene || !_pano) return;
	const texture = _pano.getBackgroundTexture();
	if (_baseBackground === null) _baseBackground = scene.background;
	scene.background = texture || _baseBackground;
	_pano.applyToScene(scene, Boolean(texture));
}

function teardown() {
	_token++;
	_hotspots?.onSceneChanged(null);
	if (!_scene) return;
	_scene.dispose();
	_scene = null;
}

// One load at a time: a newer one aborts the older fetch and frees the GPU of
// the scene it replaces before the new bytes arrive, so a big file never sits
// in memory beside the scene it is about to replace.
function beginLoad() {
	_fetchController?.abort();
	_fetchController = new AbortController();
	teardown();
	return _fetchController;
}

// -- State overlays -----------------------------------------------------------
function showOnly(id) {
	for (const k of ['sp-idle', 'sp-loading', 'sp-error', 'sp-fallback']) {
		const node = $(`#${k}`);
		if (node) node.hidden = k !== id;
	}
	if (id !== 'sp-fallback') _fallback = null;
	if (id !== 'sp-loading') setProgress(null);
}

// null hides the bar; { loaded, total: null } is a stream with no stated size.
function setProgress(p) {
	const bar = $('#sp-progress');
	if (!bar) return;
	bar.hidden = !p;
	if (!p) return;
	const pct = p.total ? Math.min(100, Math.round((p.loaded / p.total) * 100)) : null;
	bar.classList.toggle('is-indeterminate', pct === null);
	$('#sp-progress-bar').style.width = pct === null ? '' : `${pct}%`;
	if (pct === null) bar.removeAttribute('aria-valuenow');
	else bar.setAttribute('aria-valuenow', String(pct));
}

// Write a live value into a node the markup also annotates for translation.
// `data-i18n-owned` is src/i18n.js's handshake: the catalog pass lands after an
// async /api/locale fetch, seconds in, and without the flag it reverts whatever
// the script wrote back to the annotated source string. That is what used to
// turn "Sorting splats..." back into "Loading splat engine..." mid-load.
function setText(node, value) {
	if (!node) return;
	node.textContent = value;
	node.dataset.i18nOwned = '1';
}

function setLoading(title, detail) {
	showOnly('sp-loading');
	setText($('#sp-loading-title'), title);
	setText($('#sp-loading-sub'), detail || '');
	setHud(null);
}

// `action` adds a primary button for the one thing that fixes this error (load
// a refused file anyway, try the fetch again); "Try a sample" stays beside it.
function setError(title, detail, action = null) {
	showOnly('sp-error');
	setText($('#sp-error-title'), title);
	setText($('#sp-error-sub'), detail || '');
	const btn = $('#sp-error-action');
	if (btn) {
		btn.hidden = !action;
		btn.onclick = action ? () => action.run() : null;
		setText(btn, action?.label || '');
	}
	setHud(null);
}

function setLive(label) {
	showOnly(null);
	setHud(label);
}

// The label goes in its own node, never on #sp-hud itself: the HUD element also
// holds the recenter and download controls, so writing textContent on it deletes
// them from the DOM and every later query for them returns null.
function setHud(label) {
	const hud = $('#sp-hud');
	if (!hud) return;
	hud.hidden = !label;
	const text = $('#sp-hud-label');
	if (text) text.textContent = label || '';
	const recenter = $('#sp-recenter');
	if (recenter) recenter.hidden = !label;
	if (!label) setHelp(false);
	// Leaving the live state also retires the previous scene's file: a download
	// button still pointing at it over a fetch error hands back the wrong bytes.
	if (!label) setDownload(null);
}

function setDownload(url, filename) {
	const btn = $('#sp-download');
	if (!btn) return;
	if (_downloadUrl) URL.revokeObjectURL(_downloadUrl);
	_downloadUrl = url;
	if (!url) { btn.hidden = true; btn.removeAttribute('href'); return; }
	btn.href = url;
	btn.download = filename || 'avatar.splat';
	btn.hidden = false;
}

// Enter a loading state, THEN await the engine. Spark is a multi-megabyte lazy
// chunk fetched on first use, and two of the three entry points used to await it
// before painting anything, so the first click on a sample or an upload sat on
// the idle overlay with no feedback for as long as the download took. An import
// that never settles read as a dead button. A failed import now lands in the
// page's designed error state instead of an unhandled rejection.
async function requireSpark(title, detail) {
	setLoading(title, detail);
	try {
		return await loadSpark();
	} catch (err) {
		setError('The splat engine did not load', 'The renderer is fetched on first use and that request did not complete. Check your connection, then try again.');
		console.error('[splat] engine load failed', err);
		return null;
	}
}

function setHelp(open) {
	const btn = $('#sp-help');
	const panel = $('#sp-help-panel');
	if (!btn || !panel) return;
	btn.setAttribute('aria-expanded', String(open));
	panel.hidden = !open;
}

// The download carries the extension and content type of the bytes it holds,
// whatever the URL was called: a URL ending in an id or a query string used to
// save as a file with no extension, typed as a generic binary.
function downloadFor(buffer, fileName, fileType) {
	return {
		url: URL.createObjectURL(new Blob([buffer], { type: splatMimeType(fileType) })),
		name: splatDownloadName(fileName, fileType),
	};
}

// -- Still preview fallback ---------------------------------------------------
const FALLBACK_COPY = {
	'no-webgl2': {
		title: 'This browser can\u2019t draw splats in 3D',
		note: 'The 3D view needs WebGL2, which this browser has turned off or does not support. Below is a still front view from the file. Turn on hardware acceleration, or open this page in a current Chrome, Edge, Firefox or Safari, for the full 3D scene.',
	},
	'low-memory': {
		title: 'Showing a still preview to spare this device\u2019s memory',
		note: 'This device reports {mem} GB of memory, and a decoded 3D splat scene can need more than that. Below is a still front view from the file. You can still try the full 3D view.',
	},
};

function showFallback(buffer, { label, fileName, fileType, flip = true, support }) {
	teardown();
	setHud(null);
	showOnly('sp-fallback');
	const copy = FALLBACK_COPY[support.reason] || FALLBACK_COPY['no-webgl2'];
	_lastRender = { buffer, fileType, fileName, label, flip };
	setText($('#sp-fallback-title'), copy.title);
	const type = fileType || sniffSplatFileType(fileName, buffer);
	const points = decodePreviewPoints(buffer, type);
	const canvas = $('#sp-fallback-canvas');
	canvas.hidden = !points;
	if (points) canvas.setAttribute('aria-label', `Still front view of ${label}`);
	$('#sp-fallback').classList.toggle('is-empty', !points);
	_fallback = points ? { points, flip } : null;
	const drawn = points ? drawSplatPreview(canvas, points, { flip }) : false;
	let note = copy.note.replace('{mem}', String(support.deviceMemory ?? ''));
	if (!drawn) note += ` A still preview can be drawn from .splat and .ply files; this one is .${splatDownloadName(fileName, type).split('.').pop()}, so download it to open elsewhere.`;
	setText($('#sp-fallback-note'), `${label}. ${note}`);

	const dl = downloadFor(buffer, fileName, type);
	setDownload(dl.url, dl.name);
	const link = $('#sp-fallback-download');
	link.href = dl.url;
	link.download = dl.name;
	link.hidden = false;

	const force = $('#sp-fallback-force');
	force.hidden = support.reason !== 'low-memory';
	force.onclick = () => {
		rememberForce3d();
		presentBuffer(buffer, { label, fileName, flip, support: { ok: true } });
	};
}

function redrawFallback() {
	if (_fallback) drawSplatPreview($('#sp-fallback-canvas'), _fallback.points, { flip: _fallback.flip });
}

// -- Core render --------------------------------------------------------------
// Hand a buffer to the 3D stage, or to the still preview when this browser
// cannot run it. Every loader ends here, and so does a back/forward restore.
async function presentBuffer(buffer, { label, fileName, fileType, flip = true, support = detectSplatSupport(), spark = null }) {
	if (!support.ok) { showFallback(buffer, { label, fileName, fileType, flip, support }); return; }
	let SPARK;
	try {
		SPARK = await (spark || loadSpark());
	} catch (err) {
		setError('The splat engine did not load', 'The renderer is fetched on first use and that request did not complete. Check your connection, then try again.');
		console.error('[splat] engine load failed', err);
		return;
	}
	const type = fileType || detectSplatFormat(fileName, buffer, SPARK);
	const ok = await renderBuffer(buffer, { label, fileName, fileType: type, flip });
	if (!ok) return;
	const dl = downloadFor(buffer, fileName, type);
	setDownload(dl.url, dl.name);
}

async function renderBuffer(buffer, { label, fileType, fileName, flip = true }) {
	_lastRender = { buffer, fileType, fileName, label, flip };
	setLoading('Decoding radiance field\u2026', formatBytes(buffer.byteLength));
	setProgress(null);
	teardown();
	const token = _token;

	let scene;
	try {
		scene = await mountSplatScene(HOST(), buffer, {
			fileType,
			fileName,
			flip,
			label,
			onSorting: (count) => {
				if (token !== _token) return;
				setLoading('Sorting splats\u2026', count ? `${count.toLocaleString()} splats` : '');
			},
			onContextLost: () => {
				if (token !== _token) return;
				_scene = null;
				// The bytes are still held, so the way back is one click, not a
				// second pick or download of the same file.
				setError('The 3D context was lost', 'Your browser released the WebGL context, usually after a GPU reset or heavy memory pressure. Restore the scene to rebuild it from the file already loaded.', {
					label: 'Restore the scene',
					run: () => presentBuffer(buffer, { label, fileName, fileType, flip }),
				});
			},
		});
	} catch (err) {
		if (token !== _token) return false;
		// three.js throws this when the browser will not hand out a WebGL context,
		// which the up-front check cannot always predict (a blocklisted GPU, a
		// context limit). The file is fine: show the still preview, not "invalid".
		if (/WebGL/i.test(err?.message || '')) {
			showFallback(buffer, { label, fileName, fileType, flip, support: { ok: false, reason: 'no-webgl2' } });
			return false;
		}
		setError('That file isn\u2019t a valid splat', `Expected a ${SPLAT_EXTENSIONS_LABEL} Gaussian-splat scene. Check the file and try again.`);
		console.error('[splat] decode failed', err);
		return false;
	}
	// A newer load started while this one was decoding: throw this one away rather
	// than letting it paint over the scene the user is now waiting on.
	if (token !== _token) { scene.dispose(); return false; }

	_scene = scene;
	_baseBackground = scene.scene.background;
	applyPano();
	_hotspots?.onSceneChanged(scene);
	setLive(scene.count ? `${label} \u00b7 ${scene.count.toLocaleString()} splats` : label);
	return true;
}

// Reset the camera on the live scene. Rebuilding from the cached buffer also
// works, but it drops and recreates a WebGL context for what is a two-line
// transform change, and the stage flashes through the loading overlay.
function recenter() {
	if (_scene) { _scene.recenter(); return; }
	if (_lastRender) renderBuffer(_lastRender.buffer, _lastRender);
}

// Rewrite the page/redirect URLs of common asset hosts to their CORS-enabled
// raw form. GitHub and Hugging Face host most public splat scenes, but their
// human-facing URLs (github.com/.../raw, .../blob, HF /blob) 302-redirect or
// serve HTML, and the redirect target's CORS headers break a browser fetch.
// The canonical raw hosts (raw.githubusercontent.com, HF /resolve) send
// `Access-Control-Allow-Origin: *`, so the same file loads cleanly.
function normalizeAssetUrl(parsed) {
	const host = parsed.hostname.toLowerCase();
	if (host === 'github.com') {
		// /<owner>/<repo>/(raw|blob)/<ref>/<path…>  →  raw.githubusercontent.com/<owner>/<repo>/<ref>/<path…>
		const m = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:raw|blob)\/(.+)$/);
		if (m) return new URL(`https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}${parsed.search}`);
	}
	if (host === 'huggingface.co' || host === 'www.huggingface.co') {
		// .../blob/<ref>/<path>  →  .../resolve/<ref>/<path>  (raw bytes, with CORS)
		if (parsed.pathname.includes('/blob/')) {
			return new URL(`https://huggingface.co${parsed.pathname.replace('/blob/', '/resolve/')}${parsed.search}`);
		}
	}
	if (host === 'www.dropbox.com' || host === 'dropbox.com') {
		// Force a direct download instead of the HTML preview page.
		const direct = new URL(parsed.href);
		direct.searchParams.set('dl', '1');
		return direct;
	}
	return parsed;
}

function tooLargeAction(retry) {
	return { label: 'Load it anyway', run: retry };
}

// The renderer download and the scene download run side by side: neither needs
// the other until decode, and on a first visit Spark alone is several MB.
async function loadFromUrl(url, label, { maxBytes = currentByteBudget() } = {}) {
	if (!url) return;
	let parsed;
	try { parsed = new URL(url, location.href); } catch { setError('That doesn’t look like a URL', url); return; }
	parsed = normalizeAssetUrl(parsed);
	const controller = beginLoad();
	const support = detectSplatSupport();
	const spark = support.ok ? loadSpark() : null;
	spark?.catch(() => { /* reported by presentBuffer when it is awaited */ });
	setLoading('Fetching splat\u2026', parsed.hostname);
	setProgress({ loaded: 0, total: null });
	const retry = () => loadFromUrl(url, label, { maxBytes });
	_inflight = retry;
	let fetched;
	try {
		fetched = await fetchSplatBytes(parsed.href, {
			signal: controller.signal,
			maxBytes,
			onProgress: (p) => {
				if (controller.signal.aborted) return;
				setText($('#sp-loading-sub'), `${parsed.hostname} \u00b7 ${formatProgress(p)}`);
				setProgress(p);
			},
		});
	} catch (err) {
		if (_inflight === retry) _inflight = null;
		if (err?.name === 'AbortError') return; // a newer load or a page hide took over
		if (err?.kind === 'too_large') {
			setError('This scene is too large for this device', `${err.message} Open it on a computer, or use a compressed .spz or .sog copy, which is about a tenth of the size.`,
				tooLargeAction(() => loadFromUrl(url, label, { maxBytes: Infinity })));
			return;
		}
		const why = err?.kind === 'http'
			? `The host answered ${err.message}. Check the link is public and still there.`
			: `${err?.message || 'The request failed'}. The host may block cross-origin requests (CORS). Download the file and upload it instead.`;
		setError('Couldn’t fetch that splat', why, { label: 'Try again', run: retry });
		console.error('[splat] fetch failed', err);
		return;
	}
	if (_inflight === retry) _inflight = null;
	if (controller !== _fetchController) return;
	const name = parsed.pathname.split('/').pop() || 'remote.splat';
	// The bytes are already in memory, so a remote scene is as saveable as an
	// uploaded one, without a second round trip to a host that may not allow one.
	await presentBuffer(fetched.buffer, { label: label || name, fileName: name, support, spark });
}

async function loadFromFile(file, { maxBytes = currentByteBudget() } = {}) {
	beginLoad();
	if (file.size > maxBytes) {
		setError('This file is too large for this device', `${file.name} is ${formatBytes(file.size)}, over the ${formatBytes(maxBytes)} this device can safely hold while decoding. Open it on a computer, or use a compressed .spz or .sog copy.`,
			tooLargeAction(() => loadFromFile(file, { maxBytes: Infinity })));
		return;
	}
	const support = detectSplatSupport();
	const spark = support.ok ? loadSpark() : null;
	spark?.catch(() => { /* reported by presentBuffer */ });
	setLoading('Reading file\u2026', `${file.name} \u00b7 ${formatBytes(file.size)}`);
	let buffer;
	try { buffer = await file.arrayBuffer(); }
	catch (err) { setError('Couldn’t read that file', err.message); return; }
	await presentBuffer(buffer, { label: file.name, fileName: file.name, support, spark });
}

// ── Procedural samples (antimatter15 .splat layout, 32 bytes/splat) ──────────
function writeSplat(view, base, x, y, z, sx, sy, sz, r, g, b, a) {
	view.setFloat32(base, x, true);
	view.setFloat32(base + 4, y, true);
	view.setFloat32(base + 8, z, true);
	view.setFloat32(base + 12, sx, true);
	view.setFloat32(base + 16, sy, true);
	view.setFloat32(base + 20, sz, true);
	view.setUint8(base + 24, r);
	view.setUint8(base + 25, g);
	view.setUint8(base + 26, b);
	view.setUint8(base + 27, a);
	// identity-ish rotation quaternion, encoded around 128
	view.setUint8(base + 28, 255);
	view.setUint8(base + 29, 128);
	view.setUint8(base + 30, 128);
	view.setUint8(base + 31, 128);
}

function sampleShell(count = 6000) {
	const buf = new ArrayBuffer(count * 32);
	const f = new DataView(buf);
	const col = new Color();
	for (let i = 0; i < count; i++) {
		const t = i / count;
		const phi = Math.acos(1 - 2 * t);
		const theta = Math.PI * (1 + Math.sqrt(5)) * i;
		col.setHSL((Math.cos(phi) + 1) / 2, 0.7, 0.55);
		writeSplat(f, i * 32,
			Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta),
			0.03, 0.03, 0.03,
			Math.round(col.r * 255), Math.round(col.g * 255), Math.round(col.b * 255), 255);
	}
	return buf;
}

// A head-and-shoulders bust: ellipsoid head + tapered shoulders, skin-toned, to
// evoke what a real GaussianAvatars capture looks like in this viewer. Synthetic.
function sampleBust(count = 14000) {
	const buf = new ArrayBuffer(count * 32);
	const f = new DataView(buf);
	const col = new Color();
	for (let i = 0; i < count; i++) {
		const t = i / count;
		const theta = Math.PI * (1 + Math.sqrt(5)) * i;
		let x, y, z;
		if (t < 0.62) {
			// Head: ellipsoid centered above origin
			const u = t / 0.62;
			const phi = Math.acos(1 - 2 * u);
			x = 0.62 * Math.sin(phi) * Math.cos(theta);
			y = 0.55 + 0.78 * Math.cos(phi);
			z = 0.66 * Math.sin(phi) * Math.sin(theta);
			const front = (z + 0.66) / 1.32; // warmer toward the face
			if (y > 1.18) col.setHSL(0.07, 0.3, 0.18); // hair cap
			else col.setHSL(0.06, 0.45, Math.max(0.1, 0.42 + 0.16 * front));
		} else {
			// Shoulders and chest: flattened cone widening downward
			const u = (t - 0.62) / 0.38;
			const r = 0.55 + 0.85 * u;
			x = r * Math.cos(theta);
			y = -0.05 - 0.95 * u;
			z = 0.62 * r * Math.sin(theta);
			col.setHSL(0.6, 0.25, 0.34 + 0.06 * Math.sin(theta * 3)); // garment
		}
		writeSplat(f, i * 32, x, y, z, 0.022, 0.022, 0.022,
			Math.round(col.r * 255), Math.round(col.g * 255), Math.round(col.b * 255), 255);
	}
	return buf;
}

async function loadSample(kind) {
	const isBust = kind === 'bust';
	beginLoad();
	const buffer = isBust ? sampleBust() : sampleShell();
	const label = isBust ? 'Synthetic head bust' : 'Radiance shell';
	const name = isBust ? 'sample-bust.splat' : 'sample-shell.splat';
	const support = detectSplatSupport();
	// Authored Y-up, so skip the capture-convention flip.
	if (!support.ok) { showFallback(buffer, { label, fileName: name, fileType: 'splat', flip: false, support }); return; }
	const SPARK = await requireSpark('Loading splat engine\u2026', 'Preparing the Gaussian-splat renderer.');
	if (!SPARK) return;
	await presentBuffer(buffer, { label, fileName: name, fileType: SPARK.SplatFileType.SPLAT, flip: false, support, spark: Promise.resolve(SPARK) });
}

// ── Generate from a photo (Forge "Image to splat" lane, TripoSplat) ─────────
// Progress lives in the card, not on the stage: the stage overlays retire the
// live scene's HUD and download, and a cancelled or failed generation should
// leave whatever the user was looking at untouched.
function formatElapsed(ms) {
	const s = Math.max(0, Math.round((ms || 0) / 1000));
	return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// The wait quoted is the server's: the warm figure, or the cold-start one when
// the worker reported it was still loading the model. Past the quote the copy
// says so instead of counting on as if nothing were wrong.
function waitText({ elapsedMs = 0, etaSeconds = null }) {
	const elapsed = formatElapsed(elapsedMs);
	if (!etaSeconds) return elapsed;
	if (elapsedMs / 1000 > etaSeconds * 1.5) return `${elapsed}, longer than the usual ${formatElapsed(etaSeconds * 1000)}. Still working`;
	return `${elapsed} of about ${formatElapsed(etaSeconds * 1000)}`;
}

const GEN_PHASE_TEXT = {
	uploading: () => 'Uploading photo\u2026',
	submitting: () => 'Sending to the GPU\u2026',
	queued: (s) => (s.coldStart
		? `Starting the GPU \u00b7 ${waitText(s)}. The first job after a quiet spell loads the model first.`
		: `Waiting for a GPU \u00b7 ${waitText(s)}`),
	running: (s) => `Generating splat \u00b7 ${waitText(s)}`,
};

function initGenerate() {
	const pick = $('#sp-gen-pick');
	if (!pick) return;
	const fileInput = $('#sp-gen-file');
	const urlInput = $('#sp-gen-url');
	const thumb = $('#sp-gen-thumb');
	const pickLabel = $('#sp-gen-pick-label');
	const go = $('#sp-gen-go');
	const goLabel = $('#sp-gen-go-label');
	const cancel = $('#sp-gen-cancel');
	const detail = $('#sp-gen-detail');
	const status = $('#sp-gen-status');
	const drop = $('#sp-gen-drop');

	let file = null;
	let thumbUrl = null;
	let controller = null;
	let paused = false; // the server said the image-to-splat lane is off

	// `link` appends one action to the message, such as where to sign in.
	const setStatus = (text, kind, link = null) => {
		status.hidden = !text;
		status.classList.toggle('is-error', kind === 'error');
		status.classList.toggle('is-done', kind === 'done');
		setText(status, text || '');
		if (link) {
			const a = document.createElement('a');
			a.href = link.href;
			a.textContent = link.label;
			a.className = 'sp-export-link';
			status.append(' ', a);
		}
	};

	const setFile = (next) => {
		if (paused) return; // a photo dropped on a paused card would only be refused
		const invalid = next ? validatePhoto(next) : null;
		if (invalid) { setStatus(invalid, 'error'); return; }
		file = next;
		if (thumbUrl) URL.revokeObjectURL(thumbUrl);
		thumbUrl = next ? URL.createObjectURL(next) : null;
		thumb.hidden = !thumbUrl;
		if (thumbUrl) { thumb.src = thumbUrl; thumb.alt = next.name; } else thumb.removeAttribute('src');
		setText(pickLabel, next ? 'Change photo' : 'Choose a photo');
		if (next) urlInput.value = '';
		setStatus('');
	};

	const setBusy = (busy) => {
		const off = busy || paused;
		go.disabled = off;
		pick.disabled = off;
		urlInput.disabled = off;
		detail.disabled = off;
		cancel.hidden = !busy;
		setText(goLabel, busy ? 'Generating\u2026' : paused ? 'Paused' : 'Generate splat');
	};

	// Ask before anyone picks a photo: the catalog's tools map carries the same
	// gate POST /api/forge-splat applies (src/forge-tool-availability.js). When
	// the GPU lane is off the card says so up front, so no photo is written to
	// storage only to be refused. Unknown (catalog unreadable) stays offered.
	loadForgeTools().then((tools) => {
		if (!toolUnavailable(tools, 'triposplat') || controller) return;
		paused = true;
		$('#sp-gen-card')?.classList.add('is-paused');
		setBusy(false);
		setStatus(
			'Making splats from a photo is paused right now. You can still open any splat by file or link, or turn a 3D model into splats in the Studio lab.',
			'paused',
			{ href: '/forge-studio?mode=lab', label: 'Open the Studio lab' },
		);
	});

	pick.addEventListener('click', () => fileInput.click());
	fileInput.addEventListener('change', (e) => {
		const f = e.target.files?.[0];
		if (f) setFile(f);
		e.target.value = '';
	});
	urlInput.addEventListener('input', () => { if (urlInput.value.trim() && file) setFile(null); });
	urlInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
	['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
		e.preventDefault(); drop.classList.add('is-dragover');
	}));
	drop.addEventListener('dragleave', () => drop.classList.remove('is-dragover'));
	drop.addEventListener('drop', (e) => {
		e.preventDefault(); drop.classList.remove('is-dragover');
		const f = e.dataTransfer?.files?.[0];
		if (f) setFile(f);
	});

	cancel.addEventListener('click', () => controller?.abort());

	go.addEventListener('click', async () => {
		if (controller || paused) return;
		const imageUrl = urlInput.value.trim();
		if (!file && !imageUrl) { setStatus('Choose a photo, or paste a public https image URL.', 'error'); return; }
		controller = new AbortController();
		setBusy(true);
		const sourceName = file ? file.name : (imageUrl.split('/').pop() || 'photo');
		try {
			const result = await generateSplat({
				file: file || undefined,
				imageUrl: file ? undefined : imageUrl,
				numGaussians: Number(detail.value),
				signal: controller.signal,
				onStatus: (s) => setStatus(GEN_PHASE_TEXT[s.phase]?.(s) || ''),
			});
			setStatus(`Done: ${(result.num_gaussians || Number(detail.value)).toLocaleString()} splats. Save camera views below to build a path.`, 'done');
			// Make the result shareable and reloadable: the page already deep-links ?src=.
			const next = new URL(location.href);
			next.searchParams.set('src', result.splat_url);
			next.searchParams.set('name', `From photo \u00b7 ${sourceName}`);
			history.replaceState(null, '', next);
			$('#sp-url').value = result.splat_url;
			await loadFromUrl(result.splat_url, `From photo \u00b7 ${sourceName}`);
		} catch (err) {
			if (err?.name === 'AbortError') setStatus('Cancelled. The photo is still selected; generate again when ready.');
			else if (err?.code === 'sign_in_required') {
				const next = `${err.signInUrl}${err.signInUrl.includes('?') ? '&' : '?'}next=${encodeURIComponent(location.pathname + location.search)}`;
				setStatus(err.message, 'error', { href: next, label: 'Sign in' });
			} else if (err instanceof SplatGenerateError) setStatus(err.message, 'error');
			else { setStatus('Something went wrong while generating. Try again.', 'error'); console.error('[splat] generate failed', err); }
		} finally {
			controller = null;
			setBusy(false);
		}
	});
}

// ── 360 photo backdrop ───────────────────────────────────────────────────────
function initPano() {
	const card = $('#sp-pano-card');
	if (!card) return;
	_pano = new PanoController({
		getTarget: () => (_scene ? { renderer: _scene.renderer } : null),
		onApply: applyPano,
		features: { lighting: false },
	});
	card.append(createPanoPanel(_pano).el);
	createPanoOverlay(STAGE(), _pano);
	attachPanoDrop(STAGE(), _pano);
	if (new URLSearchParams(location.search).has('env')) {
		_pano.load(new URLSearchParams(location.search).get('env'));
	} else {
		_pano.restore();
	}
}

// ── Wiring ───────────────────────────────────────────────────────────────────
function init() {
	if (!STAGE()) return;

	_hotspots = initHotspotTimeline();
	initGenerate();
	initPano();

	$('#sp-load-url').addEventListener('click', () => {
		const url = $('#sp-url').value.trim();
		if (url) loadFromUrl(url);
	});
	$('#sp-url').addEventListener('keydown', (e) => {
		if (e.key === 'Enter') { const url = e.target.value.trim(); if (url) loadFromUrl(url); }
	});

	$('#sp-pick').addEventListener('click', () => $('#sp-file').click());
	// The whole idle panel is a mouse target, and the button inside it is the
	// keyboard one. Stop the button's click bubbling or the picker opens twice.
	$('#sp-idle-pick').addEventListener('click', (e) => { e.stopPropagation(); $('#sp-file').click(); });
	$('#sp-idle').addEventListener('click', () => $('#sp-file').click());
	$('#sp-file').addEventListener('change', (e) => {
		const file = e.target.files?.[0];
		if (file) loadFromFile(file);
		e.target.value = '';
	});

	for (const btn of document.querySelectorAll('.sp-sample')) {
		btn.addEventListener('click', () => loadSample(btn.dataset.sample));
	}

	$('#sp-error-retry').addEventListener('click', () => loadSample('bust'));
	$('#sp-recenter').addEventListener('click', recenter);
	$('#sp-help').addEventListener('click', () => setHelp($('#sp-help').getAttribute('aria-expanded') !== 'true'));
	document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setHelp(false); });
	let resizeFrame = 0;
	window.addEventListener('resize', () => {
		if (!_fallback) return;
		cancelAnimationFrame(resizeFrame);
		resizeFrame = requestAnimationFrame(redrawFallback);
	});

	// Drag & drop onto the stage
	const stage = STAGE();
	['dragenter', 'dragover'].forEach((ev) => stage.addEventListener(ev, (e) => {
		e.preventDefault(); stage.classList.add('is-dragover');
	}));
	stage.addEventListener('dragleave', (e) => { if (e.target === stage) stage.classList.remove('is-dragover'); });
	stage.addEventListener('drop', (e) => {
		e.preventDefault(); stage.classList.remove('is-dragover');
		const file = e.dataTransfer?.files?.[0];
		if (file) loadFromFile(file);
	});

	// Deep link: ?src=<url>&name=<label>
	const p = new URLSearchParams(location.search);
	const src = p.get('src');
	if (src) {
		$('#sp-url').value = src;
		loadFromUrl(src, p.get('name') || undefined);
	}

	// pagehide, not beforeunload: an unconditional beforeunload listener opts the
	// page out of the back/forward cache, so returning to it would cost a full
	// reload of the splat engine. Leaving releases the GPU (the context is lost
	// on purpose in dispose) and stops any fetch still streaming.
	window.addEventListener('pagehide', () => {
		_interrupted = _inflight;
		_fetchController?.abort();
		teardown();
		setDownload(null);
	});
	// Coming back from the back/forward cache: the scene was torn down on the way
	// out, so rebuild it from the bytes still in memory instead of leaving an
	// empty stage under a stale overlay.
	window.addEventListener('pageshow', (e) => {
		if (!e.persisted) return;
		const resume = _interrupted;
		_interrupted = null;
		if (resume) { resume(); return; }
		if (_scene || !_lastRender) return;
		const { buffer, fileName, fileType, label, flip } = _lastRender;
		presentBuffer(buffer, { label, fileName, fileType, flip });
	});
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
