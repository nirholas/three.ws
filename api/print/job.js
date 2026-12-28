// GET  /api/print/job   the printers and size limits the /print page offers
// POST /api/print/job   print-ready plates for one model
//
// The REST form of the prepare_print_job MCP tool (api/_mcp3d/tools/print-job.js),
// with the same fields. A three.ws creation or a free library object needs no
// account: the file already lives here, and the result is stored under a hash of
// its own bytes, so repeating a request adds nothing. A glb_url brings in someone
// else's file, so it needs an account, the rule every other upload follows. A
// listing_id (/models) is open when the model is free, and otherwise only to the
// people who bought or listed it.

import { cors, error, json, method, rateLimited, readJson, wrap } from '../_lib/http.js';
import { clientIp } from '../_lib/rate-limit.js';
import { requireCreator, resolveCreator } from '../_lib/creator-account.js';
import { DEFAULT_PRINTER, PRINTERS } from '../_lib/print/printers.js';
import { slicerConfigured } from '../_lib/print/slice-plate.js';
import { createPrintJobTool, JOB_SIZE_MM } from '../_mcp3d/tools/print-job.js';

const STATUS_BY_CODE = {
	validation_error: 400,
	invalid_url: 400,
	creation_not_found: 404,
	catalog_item_not_found: 404,
	listing_not_available: 403,
	too_large: 413,
	too_complex: 413,
	invalid_model: 422,
	no_geometry: 422,
	not_printable: 422,
	base_too_deep: 422,
	too_many_parts: 422,
	part_too_big: 422,
	refused: 451,
	fetch_failed: 502,
	storage_unavailable: 503,
};

export function createPrintJobHandler({ tool = createPrintJobTool(), account = requireCreator, who: identify = resolveCreator } = {}) {
	const allowed = new Set(Object.keys(tool.inputSchema.properties));
	return async (req, res) => {
		if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
		if (!method(req, res, ['GET', 'POST'])) return;
		if (req.method === 'GET') {
			const printers = Object.entries(PRINTERS).map(([id, p]) => ({ id, name: p.name, bed_mm: p.bed, slices: p.slices && slicerConfigured() }));
			return json(res, 200, { printers, default_printer: DEFAULT_PRINTER, size_mm: JOB_SIZE_MM }, { 'cache-control': 'public, max-age=300' });
		}

		const body = await readJson(req, 8_000).catch(() => null);
		if (!body || typeof body !== 'object' || Array.isArray(body)) {
			return error(res, 400, 'validation_error', 'A JSON object body is required.');
		}
		const unknown = Object.keys(body).filter((k) => !allowed.has(k));
		if (unknown.length) {
			return error(res, 400, 'validation_error', `Unknown field: ${unknown.join(', ')}. Accepted: ${[...allowed].join(', ')}.`);
		}
		let userId = null;
		if (body.glb_url !== undefined) {
			const who = await account(req, res, { action: 'print your own file' });
			if (!who) return;
			userId = who.user?.id || null;
		} else if (body.listing_id !== undefined) {
			userId = (await identify(req, res)).user?.id || null;
		}

		const result = await tool.handler(body, { userId, rateKey: clientIp(req) });
		const out = result.structuredContent;
		if (!result.isError) return json(res, 200, out, { 'cache-control': 'no-store' });
		if (out.code === 'rate_limited') {
			return rateLimited(res, { success: false, reset: Date.now() + (out.retry_after || 1) * 1000 }, out.message);
		}
		return error(res, STATUS_BY_CODE[out.code] || 500, out.code, out.message);
	};
}

export default wrap(createPrintJobHandler());
