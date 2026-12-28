// POST /api/print/slice   a prepared plate in, the printer's own G-code out
//
// Body (JSON): plate_url (an stl_url from /api/print/job), printer (an id that
// GET /api/print/job lists with slices: true), material pla | petg, supports
// true | false. The reply is the G-code itself, so a paid model's file is never
// stored a second time; time, filament and temperatures are in x-slice-report.
//
// The slicing is done by workers/slicer, an unmodified OrcaSlicer in a container
// of its own. Only plates this site made are accepted, so it never sees a file a
// stranger wrote.

import { gzipSync } from 'node:zlib';
import { cors, error, method, rateLimited, readJson, wrap } from '../_lib/http.js';
import { clientIp, limits } from '../_lib/rate-limit.js';
import { getObjectBuffer, keyFromPublicUrl } from '../_lib/r2.js';
import { getPrivate } from '../_lib/private-store.js';
import { plateKey } from '../_lib/model-listings.js';
import { PRINTERS } from '../_lib/print/printers.js';
import { SLICE_MATERIALS, SliceError, slicePlate, slicerConfigured } from '../_lib/print/slice-plate.js';

const FIELDS = new Set(['plate_url', 'printer', 'material', 'supports']);
const PUBLIC_PLATE = /^print\/job\/[0-9a-f]{32}\/plate-\d{1,3}\.stl$/;
const PRIVATE_PLATE = /^\/api\/model-listings\/plates\/([\w-]+)\/(plate-\d{1,3}\.stl)$/;

/** Where a plate link points, or null when it is not one of ours or has expired. */
export function plateSource(url) {
	const key = typeof url === 'string' ? keyFromPublicUrl(url) : null;
	if (key && PUBLIC_PLATE.test(key)) return { key, isPrivate: false };
	const path = URL.canParse(url) ? PRIVATE_PLATE.exec(new URL(url).pathname) : null;
	const privateKey = path && plateKey(path[1], path[2]);
	return privateKey ? { key: privateKey, isPrivate: true } : null;
}

export function createSliceHandler({ slice = slicePlate, configured = slicerConfigured, readPublic = getObjectBuffer, readPrivate = getPrivate, limiter = limits.printSliceIp } = {}) {
	return async (req, res) => {
		if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
		if (!method(req, res, ['POST'])) return;
		if (!configured()) return error(res, 503, 'slicer_unavailable', 'Printer files are not available right now. Open the plate in a slicer instead.');

		const body = await readJson(req, 8_000).catch(() => null);
		if (!body || typeof body !== 'object' || Array.isArray(body)) return error(res, 400, 'validation_error', 'A JSON object body is required.');
		const unknown = Object.keys(body).filter((k) => !FIELDS.has(k));
		if (unknown.length) return error(res, 400, 'validation_error', `Unknown field: ${unknown.join(', ')}. Accepted: ${[...FIELDS].join(', ')}.`);
		const { plate_url: url, printer, material = 'pla', supports = true } = body;
		if (!Object.hasOwn(PRINTERS, printer ?? '') || !PRINTERS[printer].slices) {
			return error(res, 400, 'validation_error', 'That printer has no printer files here. Open the plate in a slicer instead.');
		}
		if (!SLICE_MATERIALS.includes(material)) return error(res, 400, 'validation_error', `material must be one of ${SLICE_MATERIALS.join(', ')}.`);
		if (typeof supports !== 'boolean') return error(res, 400, 'validation_error', 'supports must be true or false.');
		const source = plateSource(url);
		if (!source) return error(res, 400, 'plate_expired', 'This plate link is not valid any more. Prepare the print file again.');

		const rl = await limiter(clientIp(req));
		if (!rl.success) return rateLimited(res, rl, 'Too many printer files. Wait a few minutes and try again.');

		let stl;
		try {
			stl = await (source.isPrivate ? readPrivate : readPublic)(source.key);
		} catch {
			return error(res, 404, 'plate_not_found', 'This plate is gone. Prepare the print file again.');
		}
		try {
			const { gcode, report } = await slice(stl, { printer, material, supports });
			res.statusCode = 200;
			res.setHeader('content-type', 'text/x.gcode; charset=utf-8');
			res.setHeader('content-encoding', 'gzip');
			res.setHeader('cache-control', 'private, no-store');
			res.setHeader('access-control-expose-headers', 'x-slice-report');
			res.setHeader('x-slice-report', JSON.stringify(report));
			res.end(gzipSync(gcode, { level: 5 }));
		} catch (err) {
			if (err instanceof SliceError) return error(res, err.status, err.code, err.message);
			throw err;
		}
	};
}

export default wrap(createSliceHandler());
