// Client for the usd-check worker (workers/usd-check): validate or inspect a USD
// or USDZ stage with the reference OpenUSD. Shared by POST /api/usd/validate and
// the inspect_openusd MCP tool.
//
// Environment: GCP_USD_CHECK_URL (worker base URL), GCP_RECONSTRUCTION_KEY.

const WORKER_TIMEOUT_MS = 90_000;

export class UsdCheckError extends Error {
	constructor(status, code, message) {
		super(message);
		this.name = 'UsdCheckError';
		this.status = status;
		this.code = code;
	}
}

export function usdCheckConfig() {
	return {
		base: (process.env.GCP_USD_CHECK_URL || '').replace(/\/$/, ''),
		key: process.env.GCP_RECONSTRUCTION_KEY || '',
	};
}

export const NOT_CONFIGURED =
	'USD validation is not configured. Set GCP_USD_CHECK_URL and GCP_RECONSTRUCTION_KEY on the API service.';

/** POST the stage bytes to the worker's `/validate` or `/inspect` and return its JSON report. */
export async function callUsdWorker(action, bytes, contentType, { config = usdCheckConfig, fetchImpl = fetch } = {}) {
	const cfg = config();
	if (!cfg.base || !cfg.key) throw new UsdCheckError(503, 'not_configured', NOT_CONFIGURED);
	let upstream;
	try {
		upstream = await fetchImpl(`${cfg.base}/${action}`, {
			method: 'POST',
			headers: { authorization: `Bearer ${cfg.key}`, 'content-type': contentType || 'application/octet-stream' },
			body: bytes,
			signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
		});
	} catch {
		throw new UsdCheckError(502, 'validator_unreachable', 'The USD service did not answer in time. Try again in a minute.');
	}
	const payload = await upstream.json().catch(() => null);
	if (upstream.status === 400) {
		throw new UsdCheckError(422, 'invalid_stage', payload?.detail || 'OpenUSD could not open this stage.');
	}
	if (!upstream.ok || !payload) {
		throw new UsdCheckError(502, 'validator_failed', 'The USD service failed. Try again in a minute.');
	}
	return payload;
}
