// OpenUSD (simulation-ready) export for Forge models.
//
//   POST /api/forge/export-usd { id } | { src }   start (or reuse) an export job
//        optional: prompt, label, size_m, density_kg_m3
//   GET  /api/forge/export-usd?job=<task id>       poll it
//
// A finished job carries `simulation`: the physics and sensor check from
// workers/sim-validate (api/_lib/sim-validate.js). Keep polling while
// simulation.status is "pending"; the files are ready either way.
//
// The export itself (creation lookup, SSRF guard, worker call, job shape) lives
// in api/_lib/usd-export.js, shared with the export_openusd MCP tool. This file
// is the HTTP binding: CORS, rate limits and the status codes.

import { cors, error, json, method, rateLimited, readJson, wrap } from '../_lib/http.js';
import { clientIp, limits } from '../_lib/rate-limit.js';
import { requireCreator } from '../_lib/creator-account.js';
import {
	loadCreationForUsd,
	pollUsdExport,
	startUsdExport,
	toJob,
	USD_JOB_RE,
	UsdExportError,
	usdWorkerConfig,
} from '../_lib/usd-export.js';
import { simWorkerConfig } from '../_lib/sim-validate.js';

export { loadCreationForUsd, toJob };

export function createExportUsdHandler({
	loadCreation = loadCreationForUsd,
	config = usdWorkerConfig,
	simConfig = simWorkerConfig,
} = {}) {
	function fail(res, err) {
		if (err instanceof UsdExportError) return error(res, err.status, err.code, err.message);
		throw err;
	}

	async function start(req, res) {
		// An export runs the OpenUSD worker and hosts the files it writes, for a
		// Forge model or any public GLB: it needs an account, metered per account.
		const who = await requireCreator(req, res, { action: 'export a model to OpenUSD' });
		if (!who) return;
		const rate = await limits.usdExportIp(who.user ? `user:${who.user.id}` : clientIp(req));
		if (!rate.success) return rateLimited(res, rate, 'too many OpenUSD exports');
		const body = await readJson(req, 16_384);
		try {
			const job = await startUsdExport(body, { loadCreation, config, simConfig });
			return json(res, job.status === 'done' ? 200 : 202, job, { 'cache-control': 'no-store' });
		} catch (err) {
			return fail(res, err);
		}
	}

	async function poll(req, res, job) {
		if (!USD_JOB_RE.test(job)) return error(res, 400, 'validation_error', 'job must be the id an export returned.');
		const rate = await limits.mcp3dStatus(clientIp(req));
		if (!rate.success) return rateLimited(res, rate, 'too many status checks');
		try {
			return json(res, 200, await pollUsdExport(job, { config, simConfig }), { 'cache-control': 'no-store' });
		} catch (err) {
			return fail(res, err);
		}
	}

	return wrap(async (req, res) => {
		if (cors(req, res, { origins: '*', methods: 'GET,POST,OPTIONS', payments: false })) return;
		if (!method(req, res, ['GET', 'POST'])) return;
		const cfg = config();
		if (!cfg.base || !cfg.key) {
			return error(
				res,
				503,
				'not_configured',
				'OpenUSD export is not configured. Set GCP_USD_EXPORT_URL and GCP_RECONSTRUCTION_KEY on the API service.',
			);
		}
		if (req.method === 'POST') return start(req, res);
		return poll(req, res, new URL(req.url, 'http://local').searchParams.get('job') || '');
	});
}

export default createExportUsdHandler();
