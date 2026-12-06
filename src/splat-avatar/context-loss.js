// Watches a canvas for the browser taking its WebGL context away, and lets the
// owner release the context itself without that release being reported as a
// loss. renderer.forceContextLoss() fires the same `webglcontextlost` event a
// reclaimed context does, so the owner calls release() first.

/**
 * @param {EventTarget} canvas the renderer's canvas
 * @param {() => void} onLost called once, on a loss the page did not cause
 * @returns {{ release: () => void }}
 */
export function watchContextLoss(canvas, onLost) {
	let active = true;
	const handle = (e) => {
		// Keep the context restorable; the owner decides what to rebuild.
		e.preventDefault();
		if (!active) return;
		active = false;
		canvas.removeEventListener('webglcontextlost', handle);
		onLost();
	};
	canvas.addEventListener('webglcontextlost', handle);
	return {
		release() {
			active = false;
			canvas.removeEventListener('webglcontextlost', handle);
		},
	};
}
