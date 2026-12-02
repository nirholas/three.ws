// Rasterize page 1 of a PDF floor plan so the same vectorizer that reads
// images can read it. pdf.js loads on demand, so image-only visitors never
// download it. The page is drawn white-backed at a size that keeps wall
// strokes about as thick as they are in a typical scanned plan.

const TARGET_LONG_SIDE = 2800;

export const isPdf = (file) => file?.type === 'application/pdf' || /\.pdf$/i.test(file?.name || '');

/**
 * @param {Blob|File} file
 * @returns {Promise<Blob>} a PNG of the first page
 */
export async function pdfToImage(file) {
	// The legacy build carries the polyfills (Uint8Array.toHex, Map.getOrInsertComputed and
	// friends) that the default pdf.js 6 build assumes, so older Safari and Firefox read PDFs too.
	const [pdfjs, { default: workerSrc }] = await Promise.all([
		import('pdfjs-dist/legacy/build/pdf.mjs'),
		import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
	]);
	pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
	const data = new Uint8Array(await file.arrayBuffer());
	// pdf.js 6 releases a document through its loading task; PDFDocumentProxy has no destroy().
	const task = pdfjs.getDocument({ data });
	try {
		const doc = await task.promise;
		const page = await doc.getPage(1);
		const base = page.getViewport({ scale: 1 });
		const scale = Math.min(6, TARGET_LONG_SIDE / Math.max(base.width, base.height));
		const viewport = page.getViewport({ scale });
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(viewport.width);
		canvas.height = Math.round(viewport.height);
		const ctx = canvas.getContext('2d');
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		await page.render({ canvasContext: ctx, viewport, canvas }).promise;
		return await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The PDF page could not be drawn'))), 'image/png'));
	} finally {
		await task.destroy();
	}
}
