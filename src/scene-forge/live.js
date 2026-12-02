// Google's three-live element (Apache-2.0, vendored at /three/live/ by
// scripts/copy-three-decoders.mjs) and the scene encoding its play links use.
//
// The engine bundle defines <three-live>; the kits bundle adds THREE.Mechanical,
// THREE.Architecture, THREE.Industrial, THREE.Science and THREE.Electronics,
// which scene scripts written by the Scene Forge model may use. Scene scripts
// run in three-live's iframe sandbox: an opaque-origin <iframe sandbox="allow-scripts">
// loading /three/live/three-live-sandbox.html, whose own route in vercel.json
// is the only place 'unsafe-eval' is allowed. The element's default worker
// sandbox would inherit this page's CSP, which rightly forbids eval.

const LIVE_BASE = '/three/live/';
const XR_BASE = '/three/live/xr/';

const loaded = new Map();

function loadScript(src) {
	if (loaded.has(src)) return loaded.get(src);
	const p = new Promise((resolve, reject) => {
		const el = document.createElement('script');
		el.src = src;
		el.async = false;
		el.onload = () => resolve();
		el.onerror = () => reject(new Error(`Could not load ${src}`));
		document.head.appendChild(el);
	});
	loaded.set(src, p);
	return p;
}

/** Load <three-live> with the domain kits and the AI editing plugin. */
export async function loadThreeLive() {
	await loadScript(`${LIVE_BASE}three-live-full.min.js`);
	await Promise.all([loadScript(`${LIVE_BASE}three-live-kits.min.js`), loadScript(`${LIVE_BASE}three-live-ai.min.js`)]);
	await customElements.whenDefined('three-live');
	return customElements.get('three-live');
}

/**
 * Load <xr-live> (WebXR: hands, anchors, measuring, physics). xr-live bundles its
 * own copy of three-live, so a page uses either this or loadThreeLive, never both.
 */
export async function loadXrLive() {
	await loadScript(`${XR_BASE}xr-live-full.min.js`);
	await customElements.whenDefined('xr-live');
	return customElements.get('xr-live');
}

/**
 * A <three-live> element configured for Scene Forge: iframe sandbox, scene
 * scripts allowed (they run isolated in that sandbox), orbit controls.
 */
export function createLiveElement() {
	const el = document.createElement('three-live');
	el.setAttribute('sandbox', 'iframe');
	el.setAttribute('allow-client-scripts', '');
	el.setAttribute('camera-controls', '');
	el.setAttribute('shadow-intensity', '1');
	el.setAttribute('exposure', '1');
	return el;
}

/**
 * Put a scene script into a <three-live> element. The script travels as a
 * <script type="text/three"> child (the element's documented input, which the
 * AI editing plugin also reads), and a mounted element re-runs it in place.
 */
export async function runScript(el, code) {
	let holder = el.querySelector('script[type="text/three"]');
	if (!holder) {
		holder = document.createElement('script');
		holder.type = 'text/three';
		el.appendChild(holder);
	}
	holder.textContent = code;
	if (el.isConnected && typeof el.executeScript === 'function') return el.executeScript(code);
	return null;
}

/** Wait for the element's next three-load or three-error event. */
export function nextLoad(el, timeoutMs = 30_000) {
	return new Promise((resolve, reject) => {
		const done = (fn, v) => {
			clearTimeout(timer);
			el.removeEventListener('three-load', onLoad);
			el.removeEventListener('three-error', onError);
			fn(v);
		};
		const onLoad = (e) => done(resolve, e.detail);
		const onError = (e) => done(reject, e.detail?.error instanceof Error ? e.detail.error : new Error(e.detail?.message || 'The scene script failed to run.'));
		const timer = setTimeout(() => done(reject, new Error('The scene took too long to start.')), timeoutMs);
		el.addEventListener('three-load', onLoad);
		el.addEventListener('three-error', onError);
	});
}

// ── Play-link encoding: #s=z:<base64url(raw DEFLATE(script))> ──────────────

function toBase64Url(bytes) {
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
	const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
	const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

async function pipeBytes(bytes, stream) {
	const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
	return new Uint8Array(await res.arrayBuffer());
}

/** Encode a script the way three_live_link does, so links made here open anywhere three-live's do. */
export async function encodeScene(code) {
	const packed = await pipeBytes(new TextEncoder().encode(code), new CompressionStream('deflate-raw'));
	return `s=z:${toBase64Url(packed)}`;
}

/**
 * Decode a play-link fragment ("#s=z:..." compressed, or "#s=..." plain
 * base64url) back into the script. Returns null when there is no scene in it.
 */
export async function decodeScene(hash) {
	const params = new URLSearchParams(String(hash || '').replace(/^#/, ''));
	const value = params.get('s');
	if (!value) return null;
	if (value.startsWith('z:')) {
		const raw = await pipeBytes(fromBase64Url(value.slice(2)), new DecompressionStream('deflate-raw'));
		return new TextDecoder().decode(raw);
	}
	return new TextDecoder().decode(fromBase64Url(value));
}

/** Play link for a script, on this origin. */
export async function playLink(code) {
	return `${location.origin}/scene-forge/play#${await encodeScene(code)}`;
}
