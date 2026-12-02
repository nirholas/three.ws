// Scene Forge worker client: the only caller of workers/three-live.
//
// The worker (Cloud Run service `three-live`, URL in GCP_THREE_LIVE_URL) runs
// Google's three-live-cli in a sandbox and answers /build, /tool and the gym
// pair. Every call carries the shared bearer secret THREE_LIVE_WORKER_TOKEN.
// The worker's verdict on a script (invalid, failed export) is data and comes
// back as a value; only an unreachable or misconfigured worker throws.

export class SceneForgeError extends Error {
	constructor(code, message, status = 502, detail = null) {
		super(message);
		this.code = code;
		this.status = status;
		this.detail = detail;
	}
}

const BUILD_TIMEOUT_MS = 120_000;
const TOOL_TIMEOUT_MS = 120_000;
// from_image and bake_textures call a model through the AI proxy and get the
// worker's longer AI_JOB_TIMEOUT_S budget.
const AI_TOOL_TIMEOUT_MS = 290_000;
const AI_TOOLS = new Set(['three_live_from_image', 'three_live_bake_textures']);

export function sceneWorkerConfigured(env = process.env) {
	return Boolean(env.GCP_THREE_LIVE_URL && env.THREE_LIVE_WORKER_TOKEN);
}

async function call(path, body, { timeoutMs, fetchImpl = fetch, env = process.env } = {}) {
	if (!sceneWorkerConfigured(env)) {
		throw new SceneForgeError('unconfigured', 'The Scene Forge builder is not configured on this deployment.', 503);
	}
	const base = env.GCP_THREE_LIVE_URL.replace(/\/+$/, '');
	let res;
	try {
		res = await fetchImpl(`${base}${path}`, {
			method: 'POST',
			headers: { authorization: `Bearer ${env.THREE_LIVE_WORKER_TOKEN}`, 'content-type': 'application/json' },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (err) {
		throw new SceneForgeError('builder_unreachable', 'The Scene Forge builder did not respond. Try again in a moment.', 503, err?.message);
	}
	const data = await res.json().catch(() => null);
	if (res.ok) return data;
	if (res.status === 503 && data?.error === 'busy') {
		throw new SceneForgeError('builder_busy', 'Every Scene Forge builder is busy. Try again in a few seconds.', 503);
	}
	// 400/413/422 are the worker refusing this input: say why.
	if (res.status === 400 || res.status === 413 || res.status === 422) {
		throw new SceneForgeError('invalid_input', String(data?.error || 'The builder refused this input.').slice(0, 600), res.status === 413 ? 413 : 422);
	}
	throw new SceneForgeError('builder_failed', 'The Scene Forge builder could not run this job. Try again in a moment.', 503, `${res.status} ${JSON.stringify(data).slice(0, 200)}`);
}

/**
 * Validate, render (quad contact sheet and hero frame), export GLB and USDZ, and
 * link one script. Resolves to the worker's verdict:
 *   { ok:true, validation, render, sheet, hero, glb, usdz, glbReport, link }
 *   { ok:false, stage:'validate'|'convert', validation, error }
 */
export function buildScene(code, opts = {}) {
	return call('/build', { code }, { timeoutMs: BUILD_TIMEOUT_MS, ...opts });
}

/** Run one three_live_* MCP tool (not the gym pair) on the worker. */
export function runTool(name, args, opts = {}) {
	return call('/tool', { name, arguments: args || {} }, { timeoutMs: AI_TOOLS.has(name) ? AI_TOOL_TIMEOUT_MS : TOOL_TIMEOUT_MS, ...opts });
}

/** Start a gym episode. Resolves to { observation, session, frame }. */
export function gymReset(body, opts = {}) {
	return call('/gym/reset', body, { timeoutMs: TOOL_TIMEOUT_MS, ...opts });
}

/** Advance a gym episode. `body.session` is the object the last call returned. */
export function gymStep(body, opts = {}) {
	return call('/gym/step', body, { timeoutMs: TOOL_TIMEOUT_MS, ...opts });
}
