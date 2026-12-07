// splat-capability: can this browser draw a splat scene in 3D?
//
// Spark renders on WebGL2 and nothing else, and a decoded scene sits in memory
// next to the file it came from. A browser with WebGL2 switched off (no
// hardware acceleration, a locked-down policy, an old engine) used to download
// the multi-megabyte renderer and then fail with "That file isn't a valid
// splat", which blamed the file. Checking first lets the page skip the renderer
// download and show a still preview with a note instead (src/splat-preview.js).

// navigator.deviceMemory reports 0.25, 0.5, 1, 2, 4 or 8 (GB, Chromium only).
// Under 2 GB a full scene plus the page is likely to be killed by the OS, so
// the viewer leads with the preview and offers the 3D view as an opt-in.
export const MIN_DEVICE_MEMORY_GB = 2;

const FORCE_KEY = 'splat:force-3d';

function hasWebGL2(doc) {
	try {
		const canvas = doc.createElement('canvas');
		const gl = canvas.getContext('webgl2');
		if (!gl) return false;
		// Hand the probe context straight back: browsers cap live contexts per page,
		// and this one would otherwise linger until garbage collection.
		gl.getExtension('WEBGL_lose_context')?.loseContext();
		return true;
	} catch {
		return false;
	}
}

/**
 * @param {{ doc?: Document, nav?: Navigator, storage?: Storage }} [env]
 * @returns {{ ok: true } | { ok: false, reason: 'no-webgl2' } | { ok: false, reason: 'low-memory', deviceMemory: number }}
 */
export function detectSplatSupport({ doc = globalThis.document, nav = globalThis.navigator, storage = globalThis.sessionStorage } = {}) {
	if (!doc || !hasWebGL2(doc)) return { ok: false, reason: 'no-webgl2' };
	const mem = Number(nav?.deviceMemory);
	if (Number.isFinite(mem) && mem > 0 && mem < MIN_DEVICE_MEMORY_GB) {
		let forced = false;
		try { forced = storage?.getItem(FORCE_KEY) === '1'; } catch { /* storage blocked */ }
		if (!forced) return { ok: false, reason: 'low-memory', deviceMemory: mem };
	}
	return { ok: true };
}

/** Remember, for this tab, that the person chose the 3D view on a low-memory device. */
export function rememberForce3d(storage = globalThis.sessionStorage) {
	try { storage?.setItem(FORCE_KEY, '1'); } catch { /* storage blocked: the choice lasts this load only */ }
}
