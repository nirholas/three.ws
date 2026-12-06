// POST /api/print/color: a painted multi-filament 3MF over plain HTTP.
//
// The same split the prepare_color_print MCP tool runs (api/_mcp3d/tools/print.js),
// for callers that speak REST instead of MCP: connector directories, scripts,
// and any HTTP client holding a three.ws API key. One call takes a colored
// model to a 3MF whose every triangle is painted with a filament slot, so
// OrcaSlicer and Bambu Studio slice it straight into AMS / MMU tool changes.
//
// Body (JSON, snake_case like the MCP tool):
//   creation_id  a finished public three.ws creation, or
//   glb_url      any public https GLB (exactly one of the two)
//   filaments    2 to 8 (default 4), or
//   palette      the loaded spool colors, e.g. ["#1b2a6b", "#c0392b"]
//   size_mm      longest side in millimetres; omit to keep true scale
//
// Free, but it needs an account (anonymous callers get 401 sign_in_required):
// a glb_url conversion writes a new file to our storage, so each one traces
// back to a person, the same rule POST /api/print/prepare follows.

import { cors, error, json, method, rateLimited, readJson, wrap } from '../_lib/http.js';
import { clientIp } from '../_lib/rate-limit.js';
import { requireCreator } from '../_lib/creator-account.js';
import { createColorPrintTool } from '../_mcp3d/tools/print.js';

const ALLOWED_KEYS = new Set(['creation_id', 'glb_url', 'filaments', 'palette', 'size_mm']);

// The tool's error codes, as HTTP statuses. Anything unlisted is our fault.
const STATUS_BY_CODE = {
	validation_error: 400,
	invalid_filaments: 400,
	invalid_url: 400,
	creation_not_found: 404,
	too_large: 413,
	too_complex: 413,
	invalid_model: 422,
	no_geometry: 422,
	no_color: 422,
	fetch_failed: 502,
	storage_unavailable: 503,
};

/**
 * Build the handler around a color-print tool. Production uses the real tool;
 * the test suite hands in one built with its own loaders and storage, because
 * the production fetcher refuses loopback hosts.
 */
export function createColorPrintHandler({ tool = createColorPrintTool() } = {}) {
	return async (req, res) => {
		if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
		if (!method(req, res, ['POST'])) return;

		const who = await requireCreator(req, res, { action: 'prepare a color print' });
		if (!who) return;

		const body = await readJson(req, 8_000).catch(() => null);
		if (!body || typeof body !== 'object' || Array.isArray(body)) {
			return error(res, 400, 'validation_error', 'A JSON object body is required.');
		}
		const unknown = Object.keys(body).filter((k) => !ALLOWED_KEYS.has(k));
		if (unknown.length) {
			return error(
				res,
				400,
				'validation_error',
				`Unknown field${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}. Accepted: ${[...ALLOWED_KEYS].join(', ')}.`,
			);
		}

		const result = await tool.handler(body, {
			userId: who.user?.id || null,
			rateKey: clientIp(req),
		});
		const out = result.structuredContent;
		if (!result.isError) return json(res, 200, out, { 'cache-control': 'no-store' });

		const { code, message, retry_after: retryAfter } = out;
		if (code === 'rate_limited') {
			return rateLimited(res, { success: false, reset: Date.now() + (retryAfter || 1) * 1000 }, message);
		}
		return error(res, STATUS_BY_CODE[code] || 500, code, message);
	};
}

export default wrap(createColorPrintHandler());
