// Office files for the factory twin: tell the dropped files apart, pull plan
// pictures out of a PPTX (slides are zip files with their pictures inside) and
// render PDF pages to pictures. The pictures then go to the same floor plan
// vectorizer as /floor-plan-to-3d; nothing here traces anything.

import { unzipSync, strFromU8 } from 'fflate';

export const KINDS = Object.freeze({ sheet: 'sheet', pptx: 'pptx', pdf: 'pdf', image: 'image', unknown: 'unknown' });
export const MAX_FILE_BYTES = 40 * 1024 * 1024;

/** The kind of a dropped file, from its extension first and its MIME type second. */
export function classifyFile(name, mime = '') {
	const n = String(name).toLowerCase();
	if (/\.(xlsx|xlsm|csv|tsv)$/.test(n)) return KINDS.sheet;
	if (/\.pptx$/.test(n)) return KINDS.pptx;
	if (/\.pdf$/.test(n) || mime === 'application/pdf') return KINDS.pdf;
	if (/\.(png|jpe?g|webp|svg)$/.test(n) || /^image\//.test(mime)) return KINDS.image;
	return KINDS.unknown;
}

const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };

/**
 * Pictures on the slides of a PPTX, largest file first, with the slide each
 * sits on. Vector pictures (EMF, WMF) cannot be decoded in a browser and are
 * counted in `skipped` so the page can say so.
 * @returns {{ images: { name: string, slide: number, mime: string, bytes: Uint8Array }[], skipped: number, slides: number }}
 */
export function extractPptxImages(buffer) {
	let zip;
	try {
		zip = unzipSync(new Uint8Array(buffer), { filter: (f) => /^ppt\/(media\/|slides\/_rels\/)/.test(f.name) });
	} catch {
		throw new Error('That PowerPoint file could not be opened. Save it again as .pptx.');
	}
	const slideOf = new Map();
	let slides = 0;
	for (const [path, data] of Object.entries(zip)) {
		const m = path.match(/^ppt\/slides\/_rels\/slide(\d+)\.xml\.rels$/);
		if (!m) continue;
		slides++;
		for (const rel of strFromU8(data).matchAll(/Target="([^"]*media\/[^"]+)"/g)) {
			const file = rel[1].split('/').pop();
			if (!slideOf.has(file)) slideOf.set(file, Number(m[1]));
		}
	}
	const images = [];
	let skipped = 0;
	for (const [path, data] of Object.entries(zip)) {
		if (!path.startsWith('ppt/media/')) continue;
		const file = path.split('/').pop();
		const ext = file.split('.').pop().toLowerCase();
		if (!IMAGE_MIME[ext] || ext === 'gif') {
			skipped++;
			continue;
		}
		images.push({ name: file, slide: slideOf.get(file) || 0, mime: IMAGE_MIME[ext], bytes: data });
	}
	images.sort((a, b) => b.bytes.length - a.bytes.length);
	return { images, skipped, slides };
}

/**
 * Render PDF pages to canvases with pdf.js (through unpdf), in the browser.
 * @param {ArrayBuffer} buffer
 * @param {{ maxPages?: number, scale?: number, createCanvas?: (w:number,h:number)=>any }} options
 */
export async function renderPdfPages(buffer, { maxPages = 6, scale = 2, createCanvas } = {}) {
	const { getDocumentProxy } = await import('unpdf');
	let pdf;
	try {
		pdf = await getDocumentProxy(new Uint8Array(buffer.slice(0)));
	} catch {
		throw new Error('That PDF could not be opened. It may be damaged or password protected.');
	}
	const mk = createCanvas || ((w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }));
	const pages = [];
	for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n++) {
		const page = await pdf.getPage(n);
		const viewport = page.getViewport({ scale });
		const canvas = mk(Math.ceil(viewport.width), Math.ceil(viewport.height));
		const g = canvas.getContext('2d');
		g.fillStyle = '#fff';
		g.fillRect(0, 0, canvas.width, canvas.height);
		await page.render({ canvasContext: g, viewport, canvas }).promise;
		pages.push({ page: n, canvas });
	}
	return { pages, total: pdf.numPages };
}

/** Score a vectorizer result: how plan-like it is. Enclosed rooms count most, then walls and openings. */
export function planScore(vec) {
	return vec.rooms.length * 20 + vec.walls.length + vec.openings.length * 2;
}
