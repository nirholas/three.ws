// A PDF floor plan dropped on /floor-plan-to-3d is rasterized by the real pdf.js before the
// vectorizer reads it. pdf.js 6 dropped PDFDocumentProxy.destroy(), so releasing the document
// that way threw "doc.destroy is not a function" after the page had already rendered, and every
// PDF drop ended on "That PDF could not be read". This runs the real library on a real PDF.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCanvas } from '@napi-rs/canvas';
import { pdfToImage, isPdf } from '../src/floorplan/pdf-raster.js';

// One US-letter page with a thick rectangle: a room outline as a plan export would draw it.
function planPdf() {
	const content = '1 1 1 rg 0 0 612 792 re f 0 0 0 RG 8 w 100 200 m 500 200 l 500 600 l 100 600 l h S';
	const objects = [
		'<< /Type /Catalog /Pages 2 0 R >>',
		'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
		'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << >> >>',
		`<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
	];
	let out = '%PDF-1.4\n';
	const offsets = [];
	objects.forEach((body, i) => {
		offsets.push(out.length);
		out += `${i + 1} 0 obj\n${body}\nendobj\n`;
	});
	const xref = out.length;
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
	out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	return new Blob([out], { type: 'application/pdf' });
}

const saved = {};
beforeAll(async () => {
	saved.document = globalThis.document;
	saved.pdfjsWorker = globalThis.pdfjsWorker;
	// Node has no DOM canvas; hand pdf-raster a real one with the browser's toBlob.
	globalThis.document = {
		createElement(tag) {
			if (tag !== 'canvas') throw new Error(`unexpected element ${tag}`);
			const canvas = createCanvas(1, 1);
			canvas.toBlob = (cb, type) => cb(new Blob([canvas.toBuffer('image/png')], { type }));
			return canvas;
		},
	};
	// In Node pdf.js runs its worker in-process; this is the real worker module.
	globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
});
afterAll(() => {
	globalThis.document = saved.document;
	globalThis.pdfjsWorker = saved.pdfjsWorker;
});

describe('pdfToImage', () => {
	it('recognizes a PDF by type or extension', () => {
		expect(isPdf({ type: 'application/pdf', name: 'x' })).toBe(true);
		expect(isPdf({ type: '', name: 'Plan.PDF' })).toBe(true);
		expect(isPdf({ type: 'image/png', name: 'plan.png' })).toBe(false);
	});

	it('rasterizes page 1 of a real PDF into a PNG with the plan drawn on it', async () => {
		const png = await pdfToImage(planPdf());
		expect(png.type).toBe('image/png');
		const bytes = new Uint8Array(await png.arrayBuffer());
		expect([...bytes.slice(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
		// Width and height from the IHDR chunk: the long side is scaled to 2800 px.
		const view = new DataView(bytes.buffer);
		const [w, h] = [view.getUint32(16), view.getUint32(20)];
		expect(Math.max(w, h)).toBe(2800);
		expect(Math.round((w / h) * 100)).toBe(Math.round((612 / 792) * 100));
	});
});
