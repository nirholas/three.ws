/**
 * /api/forge-stylize — one-click geometric stylization for the forge pipeline.
 *
 *   POST /api/forge-stylize  {
 *     mesh_url: string,                    // GLB/GLTF/OBJ/STL/PLY/OFF/DAE; FBX is a 400
 *     style?: "voxel"|"brick"|"voronoi"|"lowpoly",
 *     resolution?: number,                 // style-specific density (clamped)
 *     output_format?: "glb"|"obj"|"stl"|"ply"
 *   } → 202 { job_id, status, style, resolution }
 *
 *   GET  /api/forge-stylize?job=<id>
 *     → { job_id, status, result_url?, face_count?, error? }
 *
 * Routes to workers/stylize (GCP Cloud Run) when GCP_STYLIZE_URL is set.
 * The same filter set is exposed to agents over MCP (stylize_model) and the
 * worker's GET /styles endpoint documents each filter's density knob.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { toolUnavailableBody } from './_lib/forge-tool-availability.js';
import { limits, clientIp, refundUnlessServed } from './_lib/rate-limit.js';
import { noteGenerationCharge, recordChargeForJob, refundFailedGeneration } from './_lib/forge-charge-ledger.js';
import { requireCreator } from './_lib/creator-account.js';
import { withToolIdempotency } from './_lib/forge-idempotency.js';
import { assertPublicHttpsUrl, SsrfError } from './_lib/ssrf.js';
import { createRegenProvider } from './_providers/gcp.js';
import { isFbxMeshUrl, STYLIZE_FBX_MESSAGE } from './_lib/mesh-input.js';
// Density bounds per filter (shared with the paid pipeline-stylize stage). The
// worker re-clamps server-side; clamping here too keeps the API honest and
// avoids a pointless round-trip on bad input.
import { STYLE_BOUNDS } from './_lib/stylize-bounds.js';

// Provider job ids are base64url JSON envelopes (packJobId in _providers/gcp.js)
// and run several hundred chars — a 64-char cap 400s every poll.
const JOB_ID_RE = /^[A-Za-z0-9_-]{20,600}$/;
const VALID_FORMATS = new Set(['glb', 'obj', 'stl', 'ply']);


// The worker is not deployed here: the shared, actionable body (who it is for,
// and the one command that brings it back).
function unconfigured(res) {
	return json(res, 503, toolUnavailableBody('stylize'));
}

async function startJob(req, res) {
	// Making something needs an account (api/_lib/creator-account.js), and the
	// generation budget is metered per account so one person cannot spread a
	// burst across addresses. A platform job without a named person keeps the IP.
	const who = await requireCreator(req, res, { action: 'restyle a 3D model' });
	if (!who) return;
	const rateKey = who.user ? `user:${who.user.id}` : clientIp(req);
	const rl = await limits.mcp3dGenerate(rateKey);
	if (!rl.success) {
		return rateLimited(res, rl, 'Tool limit reached. Try again shortly.', { limit: 'tool_hourly' });
	}
	// Charged only once the limiter admitted the request; handed back when it is
	// turned away or fails before doing work, and when its job fails later.
	refundUnlessServed(res, () => limits.mcp3dGenerateRefund(rateKey));
	noteGenerationCharge(res, { hourly: { key: rateKey, free: false } });

	const body = await readJson(req, 4_000).catch(() => null);
	const rawMeshUrl = typeof body?.mesh_url === 'string' ? body.mesh_url.trim() : '';
	// Resolve + validate the host our side (rejects private/loopback/metadata IPs)
	// before handing the URL to the worker — SSRF defense in depth.
	let meshUrl;
	try {
		meshUrl = await assertPublicHttpsUrl(rawMeshUrl);
	} catch (err) {
		return json(res, 400, {
			error: 'invalid_mesh_url',
			message: err instanceof SsrfError ? `mesh_url rejected: ${err.message}` : 'mesh_url must be a public https URL.',
		});
	}
	if (isFbxMeshUrl(meshUrl)) {
		return json(res, 400, { error: 'unsupported_mesh_format', message: STYLIZE_FBX_MESSAGE });
	}

	// Object.hasOwn, not a bare truthy lookup: `STYLE_BOUNDS[k]` is truthy for
	// every Object.prototype key, so `style: "constructor"` (or "toString",
	// "valueOf", "__proto__") walked straight past the allowlist and reached the
	// worker with an unknown filter and a NaN/undefined resolution.
	const style = typeof body?.style === 'string' && Object.hasOwn(STYLE_BOUNDS, body.style)
		? body.style
		: 'voxel';
	const bounds = STYLE_BOUNDS[style];
	const outputFormat = VALID_FORMATS.has(body?.output_format) ? body.output_format : 'glb';
	const requested = Number(body?.resolution);
	const resolution = Number.isFinite(requested)
		? Math.max(bounds.min, Math.min(bounds.max, Math.round(requested)))
		: bounds.def;

	let provider;
	try {
		provider = createRegenProvider();
		if (!provider.supportsMode('stylize')) return unconfigured(res);
	} catch {
		return unconfigured(res);
	}

	try {
		const job = await provider.submit({
			mode: 'stylize',
			sourceUrl: meshUrl,
			params: { style, resolution, output_format: outputFormat },
		});
		await recordChargeForJob(res, `tool:${job.extJobId}`);
		return json(res, 202, {
			job_id: job.extJobId,
			status: 'queued',
			style,
			resolution,
			output_format: outputFormat,
			eta_seconds: job.eta,
		});
	} catch (err) {
		return json(res, 502, { error: 'stylize_failed', message: err?.message || 'Stylization could not start.' });
	}
}

async function pollJob(req, res, jobId) {
	if (!JOB_ID_RE.test(jobId)) {
		return json(res, 400, { error: 'invalid_job', message: 'Malformed job id.' });
	}

	const rl = await limits.mcp3dStatus(clientIp(req));
	if (!rl.success) {
		return rateLimited(res, rl);
	}

	let provider;
	try {
		provider = createRegenProvider();
	} catch {
		return unconfigured(res);
	}

	// Poll is an outbound call to the worker, so it gets the same boundary guard
	// as submit. Without it an upstream fault escapes to wrap() as a 500, and
	// because clients poll every couple of seconds one worker outage pages ops
	// once per poll per client instead of once. A 502 with no `status` field
	// leaves the client's poll loop retrying, which is what a transient fault
	// deserves.
	let result;
	try {
		result = await provider.status(jobId);
	} catch (err) {
		return json(res, 502, {
			error: 'stylize_status_failed',
			message: err?.message || 'Could not read the stylization job.',
		});
	}
	// A job its lane failed hands its charge back (once; never for an unusable input).
	if (result.status === 'failed') await refundFailedGeneration(`tool:${jobId}`, result.error);
	return json(res, 200, {
		job_id: jobId,
		status: result.status,
		result_url: result.resultGlbUrl || null,
		face_count: result.faceCount || null,
		error: result.error || null,
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	// A repeated press or a client retry with the same Idempotency-Key gets the
	// first job back instead of a second one (_lib/forge-idempotency.js).
	if (req.method === 'POST') return withToolIdempotency(req, res, 'stylize', startJob);

	const url = new URL(req.url, 'http://localhost');
	const jobId = (url.searchParams.get('job') || '').trim();
	if (!jobId) return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll.' });
	return pollJob(req, res, jobId);
});
