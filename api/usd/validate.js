// POST /api/usd/validate: check a USD or USDZ stage with OpenUSD's own validators.
//
// Backs the Validate panel of the /usd viewer. The body is the raw stage bytes
// (model/vnd.usdz+zip, model/vnd.usd, model/vnd.usda or application/octet-stream).
// The usd-check worker (workers/usd-check) runs the rules the usdchecker command
// runs (OpenUSD UsdValidation) and NVIDIA's Asset Validator, and answers
//
//   { passed, openusd, usdchecker: { errors, warnings }, asset_validator: { errors, warnings } }
//
// `passed` is the usdchecker verdict. The stage is validated in a temp directory
// on the worker and deleted, never stored. Free, rate limited per client.
//
// Environment: GCP_USD_CHECK_URL (worker base URL), GCP_RECONSTRUCTION_KEY.

import { cors, error, json, method, rateLimited, readBody, wrap } from '../_lib/http.js';
import { clientIp, limits } from '../_lib/rate-limit.js';

const MAX_BYTES = 30 * 1024 * 1024;
const WORKER_TIMEOUT_MS = 90_000;

export function usdCheckConfig() {
	return {
		base: (process.env.GCP_USD_CHECK_URL || '').replace(/\/$/, ''),
		key: process.env.GCP_RECONSTRUCTION_KEY || '',
	};
}

export function createValidateHandler({ config = usdCheckConfig, fetchImpl = fetch } = {}) {
	return wrap(async (req, res) => {
		if (cors(req, res, { origins: '*', methods: 'POST,OPTIONS', payments: false })) return;
		if (!method(req, res, ['POST'])) return;
		const cfg = config();
		if (!cfg.base || !cfg.key) {
			return error(res, 503, 'not_configured', 'USD validation is not configured. Set GCP_USD_CHECK_URL and GCP_RECONSTRUCTION_KEY on the API service.');
		}
		const rate = await limits.usdExportIp(`check:${clientIp(req)}`);
		if (!rate.success) return rateLimited(res, rate, 'too many USD validations');

		let body;
		try {
			body = await readBody(req, MAX_BYTES);
		} catch (err) {
			if (err?.status === 413) return error(res, 413, 'payload_too_large', 'The stage is larger than 30 MB. Validate it locally with usdchecker.');
			throw err;
		}
		if (!body.length) return error(res, 400, 'empty_body', 'Send the USD or USDZ file as the request body.');

		let upstream;
		try {
			upstream = await fetchImpl(`${cfg.base}/validate`, {
				method: 'POST',
				headers: { authorization: `Bearer ${cfg.key}`, 'content-type': req.headers['content-type'] || 'application/octet-stream' },
				body,
				signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
			});
		} catch {
			return error(res, 502, 'validator_unreachable', 'The USD validator did not answer in time. Try again in a minute.');
		}
		const payload = await upstream.json().catch(() => null);
		if (upstream.status === 400) {
			return error(res, 422, 'invalid_stage', payload?.detail || 'OpenUSD could not open this stage.');
		}
		if (!upstream.ok || !payload) {
			return error(res, 502, 'validator_failed', 'The USD validator failed. Try again in a minute.');
		}
		return json(res, 200, payload, { 'cache-control': 'no-store' });
	});
}

export default createValidateHandler();
