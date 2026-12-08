// Forge poster frame: turns the finished model standing in the result viewer
// into the small studio-backdrop image every creation card shows (posted to
// /api/forge-poster, which takes a base64 data URL).
//
// Every step is asynchronous so the capture never blocks the main thread just
// after a result appears, when the visitor starts orbiting the model:
// model-viewer's toBlob encodes the WebGL frame off the main thread,
// createImageBitmap decodes it off the main thread, and the scaled poster is
// encoded with canvas.toBlob. The earlier version used the synchronous
// toDataURL twice (a full-size PNG, then the WebP), which cost 279 + 57 ms of
// blocked main thread per model in a measured five generation session.

export const POSTER_MAX_DIM = 640;
const POSTER_QUALITY = 0.85;

function encodeCanvas(canvas, type, quality) {
	return new Promise((resolve) => {
		try {
			canvas.toBlob((blob) => resolve(blob || null), type, quality);
		} catch {
			resolve(null);
		}
	});
}

function blobToDataUrl(blob) {
	return new Promise((resolve) => {
		const reader = new FileReader();
		reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
		reader.onerror = () => resolve(null);
		reader.readAsDataURL(blob);
	});
}

// createImageBitmap where the browser has it; an <img> on an object URL (also
// decoded off the main thread) where it does not.
function decodeWithImage(blob) {
	return new Promise((resolve) => {
		const url = URL.createObjectURL(blob);
		const img = new Image();
		img.decoding = 'async';
		img.onload = () => resolve({ image: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) });
		img.onerror = () => {
			URL.revokeObjectURL(url);
			resolve(null);
		};
		img.src = url;
	});
}

async function decodeFrame(blob, createBitmap) {
	if (typeof createBitmap === 'function') {
		const bitmap = await createBitmap(blob);
		return { image: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close?.() };
	}
	return decodeWithImage(blob);
}

/**
 * The poster for the model standing in `viewer` (a model-viewer element), as a
 * data URL (WebP, or PNG where the browser cannot encode WebP), or null when
 * the frame cannot be read.
 */
export async function capturePosterFrame(viewer, { doc = document, createBitmap = globalThis.createImageBitmap?.bind(globalThis) } = {}) {
	let frame = null;
	try {
		const source = await viewer.toBlob({ mimeType: 'image/png' });
		if (!source) return null;
		frame = await decodeFrame(source, createBitmap);
		if (!frame) return null;
		const scale = Math.min(1, POSTER_MAX_DIM / Math.max(frame.width, frame.height, 1));
		const w = Math.max(1, Math.round(frame.width * scale));
		const h = Math.max(1, Math.round(frame.height * scale));
		const canvas = doc.createElement('canvas');
		canvas.width = w;
		canvas.height = h;
		const ctx = canvas.getContext('2d');
		if (!ctx) return null;
		// Same studio backdrop as the live viewer, so mesh posters read as a
		// consistent set next to flux reference images in the galleries.
		const backdrop = ctx.createRadialGradient(w / 2, 0, 0, w / 2, 0, Math.max(w, h) * 1.2);
		backdrop.addColorStop(0, '#1a1612');
		backdrop.addColorStop(0.7, '#0b0a09');
		backdrop.addColorStop(1, '#0b0a09');
		ctx.fillStyle = backdrop;
		ctx.fillRect(0, 0, w, h);
		ctx.drawImage(frame.image, 0, 0, w, h);
		// Browsers without WebP encoding hand back a PNG blob: send what we got.
		const poster = await encodeCanvas(canvas, 'image/webp', POSTER_QUALITY);
		return poster ? await blobToDataUrl(poster) : null;
	} catch {
		return null;
	} finally {
		frame?.close();
	}
}
