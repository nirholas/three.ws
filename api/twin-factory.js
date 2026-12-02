// Factory twin solver proxy (/twin/new): the OR-Tools layout optimiser and the
// SimPy shift simulation that run in workers/twin-optimizer.
//
//   GET  /api/twin-factory                     discovery doc and whether the worker is configured
//   POST /api/twin-factory?action=optimize     { problem, time_limit? } -> { ok, assign, cost, optimal, engine }
//   POST /api/twin-factory?action=simulate     { stations, shift_seconds?, bucket_seconds? } -> simulation
//
// Anonymous and bounded per IP: the page also solves both problems in the
// browser, so this endpoint is the stronger engine, never a requirement. When
// the worker is not configured (GCP_TWIN_OPTIMIZER_URL) it answers 503
// solver_unavailable and the page keeps its local result. The worker's answer
// is verified by the page before use. Body size and shapes are bounded here and
// again in the worker.

import { cors, json, error, method, wrap, readJson, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';

const MAX_BODY = 2 * 1024 * 1024;
const TIMEOUT_MS = 40_000;

export const workerConfigured = () => !!(process.env.GCP_TWIN_OPTIMIZER_URL && process.env.GCP_RECONSTRUCTION_KEY);

/** Plain-object check that keeps arrays and null out. */
const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Forward one request to the worker, retrying once on a scale-from-zero 429/503 or a dropped connection. */
export async function callWorker(path, payload) {
	const url = `${process.env.GCP_TWIN_OPTIMIZER_URL.replace(/\/+$/, '')}${path}`;
	const init = {
		method: 'POST',
		headers: { Authorization: `Bearer ${process.env.GCP_RECONSTRUCTION_KEY}`, 'Content-Type': 'application/json' },
		body: JSON.stringify(payload),
	};
	let res;
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
		} catch (err) {
			if (attempt === 0 && err?.name !== 'TimeoutError') continue;
			return { status: 502, body: { ok: false, error: 'solver_unavailable', message: err?.name === 'TimeoutError' ? 'The solver took too long. The browser result is used instead.' : 'The solver could not be reached. The browser result is used instead.' } };
		}
		if ((res.status === 429 || res.status === 503) && attempt === 0) continue;
		break;
	}
	const body = await res.json().catch(() => null);
	if (res.ok && isObject(body)) return { status: 200, body };
	if (res.status === 422 && isObject(body)) return { status: 422, body };
	if (res.status === 400 && isObject(body)) return { status: 400, body };
	console.error('[twin-factory] worker error', path, res.status, body?.error || '');
	return { status: 502, body: { ok: false, error: 'solver_unavailable', message: 'The solver failed. The browser result is used instead.' } };
}

function discovery(res) {
	return json(res, 200, {
		route: '/api/twin-factory',
		description: 'Layout optimisation (OR-Tools CP-SAT) and shift simulation (SimPy) for the factory twin built on https://three.ws/twin/new.',
		configured: workerConfigured(),
		actions: {
			optimize: { method: 'POST', query: '?action=optimize', body: '{ problem, time_limit? }', auth: 'none' },
			simulate: { method: 'POST', query: '?action=simulate', body: '{ stations, shift_seconds?, bucket_seconds? }', auth: 'none' },
		},
		web: 'https://three.ws/twin/new',
		docs: 'https://three.ws/docs/factory-twin-from-files',
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	if (req.method === 'GET') return discovery(res);
	const action = new URL(req.url, 'http://localhost').searchParams.get('action');
	if (action !== 'optimize' && action !== 'simulate') return error(res, 400, 'unknown_action', 'Unknown ?action: use optimize or simulate.');
	if (!workerConfigured()) return error(res, 503, 'solver_unavailable', 'The OR-Tools solver is not configured on this server, so the browser solver is used.');
	const rl = await limits.twinFactoryIp(clientIp(req));
	if (!rl.success) return rateLimited(res, rl, 'Too many solver runs from this network. Try again later.');
	const body = await readJson(req, MAX_BODY);
	if (!isObject(body)) return error(res, 400, 'bad_body', 'Send a JSON object.');
	const payload = action === 'optimize' ? { problem: body.problem, time_limit: body.time_limit } : { stations: body.stations, shift_seconds: body.shift_seconds, bucket_seconds: body.bucket_seconds };
	const out = await callWorker(action === 'optimize' ? '/optimize' : '/simulate', payload);
	return json(res, out.status, out.body, { 'cache-control': 'no-store' });
});
