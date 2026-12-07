// Off-main-thread OBJ, STL and PLY conversion for the Forge export menu.
//
// A 30k-triangle model converts in well under a second, but a dense rigged or
// scanned mesh takes long enough to freeze the page if it runs on the main
// thread. Here the parse, the bake and the write all happen in a worker; the
// page only sees phase messages and, at the end, the finished file, which is
// transferred rather than copied.
//
// Protocol:
//   page -> worker  { id, format, bytes: ArrayBuffer, dracoPath, baseName }
//   worker -> page  { type: 'ready' } once, on load
//                   { id, type: 'phase', phase, triangles? }
//                   { id, type: 'done', bytes: Uint8Array, packaged, triangles }
//                   { id, type: 'error', message, outOfMemory, triangles }

import { convertGeometry, isOutOfMemory } from './forge-export-core.js';
import { browserPngTranscode } from './forge-export-files.js';

// OBJ re-encodes WebP maps as PNG, which needs an image decoder and a canvas.
// Workers have both in every current browser; where they do not, the maps
// ship in their original encoding instead.
const transcode =
	typeof OffscreenCanvas === 'function' && typeof createImageBitmap === 'function' ? browserPngTranscode : null;

self.addEventListener('message', async (e) => {
	const { id, format, bytes, dracoPath, baseName } = e.data || {};
	let triangles = 0;
	try {
		const out = await convertGeometry(format, bytes, {
			dracoPath,
			baseName,
			transcode,
			onPhase: (phase, n) => {
				if (n) triangles = n;
				self.postMessage({ id, type: 'phase', phase, triangles: n });
			},
		});
		self.postMessage({ id, type: 'done', bytes: out.bytes, packaged: out.packaged, triangles }, [out.bytes.buffer]);
	} catch (err) {
		self.postMessage({
			id,
			type: 'error',
			message: String(err?.message || err),
			outOfMemory: isOutOfMemory(err),
			triangles,
		});
	}
});

self.postMessage({ type: 'ready' });
