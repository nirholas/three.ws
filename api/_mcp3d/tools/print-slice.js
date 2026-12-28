// slice_print_plate: a prepared plate in, a link to the printer's own file out.
//
// The agent form of POST /api/print/slice, for plates prepare_print_job made. The
// REST route streams the file to the person's browser; an agent needs a link, so
// here the file is stored beside its plate, under the plate's own hash, and a
// second request for the same settings returns the stored copy.

import { env } from '../../_lib/env.js';
import { limits } from '../../_lib/rate-limit.js';
import { getObjectBuffer, headObject, publicUrl, putObject } from '../../_lib/r2.js';
import { PRINTERS } from '../../_lib/print/printers.js';
import { SLICE_MATERIALS, SliceError, slicePlate, slicerConfigured } from '../../_lib/print/slice-plate.js';
import { plateSource, previewUrl } from '../../_lib/print/plates.js';

const SLICING_PRINTERS = Object.freeze(Object.keys(PRINTERS).filter((id) => PRINTERS[id].slices));

const fail = (code, message, extra = {}) => ({
	content: [{ type: 'text', text: message }],
	structuredContent: { error: true, code, message, ...extra },
	isError: true,
});

const spoken = (seconds) => {
	const minutes = Math.max(1, Math.round(seconds / 60));
	const h = Math.floor(minutes / 60);
	return [h ? `${h} h` : '', minutes % 60 ? `${minutes % 60} min` : ''].filter(Boolean).join(' ');
};

const defaultStorage = {
	read: getObjectBuffer,
	/** The report of an earlier slice of the same plate, or null. */
	async known(key) {
		const head = await headObject(key);
		return head?.Metadata?.report ? JSON.parse(head.Metadata.report) : null;
	},
	async save(key, body, report) {
		await putObject({ key, body, contentType: 'text/x.gcode; charset=utf-8', metadata: { report: JSON.stringify(report) } });
	},
	url: publicUrl,
};

export function createSlicePlateTool({ slice = slicePlate, configured = slicerConfigured, storage = defaultStorage, limiter = limits.printSliceIp, origin = () => env.APP_ORIGIN } = {}) {
	return {
		name: 'slice_print_plate',
		title: 'Make the printer file (G-code) for a plate',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
		description:
			'Use this after prepare_print_job when someone wants a file their printer can print as it is, without opening a slicer app. ' +
			'It slices one plate with OrcaSlicer and the official profile of the named printer (standard 0.4 mm nozzle), checks the result (temperatures, bed edges, size, heaters off at the end), ' +
			'and returns the G-code link with the print time, the grams of filament and the temperatures. ' +
			'The printer must be the same one the plate was prepared for and the one the person owns: a file for another printer can damage it. ' +
			'Bambu Lab printers are not covered; give the slicer link from prepare_print_job instead. ' +
			'Show preview_url to the person first: it opens the plate on their printer bed in the browser. This tool never starts a print.',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['plate_url', 'printer'],
			properties: {
				plate_url: { type: 'string', format: 'uri', maxLength: 2048, description: 'An stl_url from prepare_print_job.' },
				printer: { type: 'string', enum: SLICING_PRINTERS, description: 'The printer the plate was prepared for.' },
				material: { type: 'string', enum: [...SLICE_MATERIALS], default: 'pla', description: 'The filament that is loaded.' },
				supports: { type: 'boolean', default: true, description: 'Add supports under parts that hang in the air.' },
			},
		},
		async handler({ plate_url: plateUrl, printer, material = 'pla', supports = true } = {}, auth) {
			if (!SLICING_PRINTERS.includes(printer)) {
				return fail('validation_error', `printer must be one of ${SLICING_PRINTERS.join(', ')}. For a Bambu Lab printer, use the Bambu Studio link from prepare_print_job.`);
			}
			if (!SLICE_MATERIALS.includes(material)) return fail('validation_error', `material must be one of ${SLICE_MATERIALS.join(', ')}.`);
			const source = plateSource(plateUrl);
			if (!source) return fail('plate_expired', 'plate_url must be an stl_url from prepare_print_job. Prepare the plate again to get a fresh one.');
			// A paid model's files are never stored where a link alone opens them.
			if (source.isPrivate) return fail('private_model', 'This model is private to its buyer. They can make the printer file themselves at https://three.ws/print.');

			const [, job, plate] = /^print\/job\/([0-9a-f]{32})\/plate-(\d{1,3})\.stl$/.exec(source.key);
			const key = source.key.replace(/\.stl$/, `-${printer}-${material}${supports ? '' : '-no-supports'}.gcode`);
			let report = await storage.known(key).catch(() => null);
			if (!report) {
				if (!configured()) return fail('slicer_unavailable', 'Printer files are not available right now. Open the plate in a slicer with the links from prepare_print_job.');
				const rl = await limiter(auth?.userId || auth?.rateKey || 'anon');
				if (!rl.success) {
					const wait = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1000));
					return fail('rate_limited', `Too many printer files. Retry in ${wait} s.`, { retry_after: wait });
				}
				let stl;
				try {
					stl = await storage.read(source.key);
				} catch {
					return fail('plate_not_found', 'This plate is gone. Call prepare_print_job again.');
				}
				try {
					const made = await slice(stl, { printer, material, supports });
					report = made.report;
					await storage.save(key, made.gcode, report);
				} catch (err) {
					if (err instanceof SliceError) return fail(err.code, err.message);
					console.error('[slice_print_plate]', err?.message);
					return fail('internal_error', 'The printer file could not be made. Try again.');
				}
			}
			const out = {
				gcode_url: storage.url(key),
				printer: PRINTERS[printer].name,
				material,
				supports,
				print_time_s: report.time_s,
				filament_g: report.filament_g,
				layers: report.layers,
				nozzle_c: report.nozzle_c,
				bed_c: report.bed_c,
				size_mm: report.size_mm,
				preview_url: previewUrl(origin(), { job, plates: Number(plate), printer }),
			};
			const text = [
				`${out.printer}, ${material.toUpperCase()}: about ${spoken(report.time_s)} and ${report.filament_g} g of filament, nozzle ${report.nozzle_c} C, bed ${report.bed_c} C.`,
				`Printer file: ${out.gcode_url}`,
				`See it first: ${out.preview_url}`,
				'Before printing: the bed is empty, the right filament is loaded, and someone stays near for the first layer.',
			].join('\n');
			return { content: [{ type: 'text', text }], structuredContent: out };
		},
	};
}

export const toolDefs = [createSlicePlateTool()];
