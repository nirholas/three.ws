/**
 * /api/forge-segment — split a 3D model into named, addressable parts.
 *
 *   POST /api/forge-segment  {
 *     mesh_url: string,          // GLB/GLTF/OBJ/STL/PLY/OFF/DAE; FBX is a 400
 *     method?: "auto"|"connected"|"crease",
 *     max_parts?: number,        // 2–64
 *     min_part_faces?: number,   // 4–100000
 *     crease_angle?: number,     // 5–170 (degrees)
 *     only_part?: string         // export just this part id/name (e.g. "part_03")
 *   } → 202 { job_id, status }
 *
 *   GET  /api/forge-segment?job=<id>
 *     → { job_id, status, result_url?, manifest_url?, parts?, part_count?,
 *         source_faces?, method?, warnings?, single_part?, note?, error? }
 *
 * single_part: the model is one continuous surface with nothing to split;
 * note explains it in plain words so the page shows guidance, not an error.
 *
 * Routes to workers/segment (GCP Cloud Run) when GCP_SEGMENT_URL is set.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { toolUnavailableBody } from './_lib/forge-tool-availability.js';
import { limits, clientIp, refundUnlessServed } from './_lib/rate-limit.js';
import { noteGenerationCharge, recordChargeForJob, refundFailedGeneration } from './_lib/forge-charge-ledger.js';
import { requireCreator } from './_lib/creator-account.js';
import { withToolIdempotency } from './_lib/forge-idempotency.js';
import { assertPublicHttpsUrl, SsrfError } from './_lib/ssrf.js';
import { createRegenProvider } from './_providers/gcp.js';
import { isFbxMeshUrl, SEGMENT_FBX_MESSAGE } from './_lib/mesh-input.js';

// Provider job ids are base64url JSON envelopes (packJobId in _providers/gcp.js)
// and run several hundred chars — a 64-char cap 400s every poll.
const JOB_ID_RE = /^[A-Za-z0-9_-]{20,600}$/;
const VALID_METHODS = new Set(['auto', 'connected', 'crease']);
const PART_REF_RE = /^[A-Za-z0-9_-]{1,64}$/;

// The worker is not deployed here: the shared, actionable body (who it is for,
// and the one command that brings it back).
function unconfigured(res) {
	return json(res, 503, toolUnavailableBody('segment'));
}

async function startJob(req, res) {
	// Making something needs an account (api/_lib/creator-account.js), and the
	// generation budget is metered per account so one person cannot spread a
	// burst across addresses. A platform job without a named person keeps the IP.
	const who = await requireCreator(req, res, { action: 'segment a 3D model' });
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
		return json(res, 400, { error: 'unsupported_mesh_format', message: SEGMENT_FBX_MESSAGE });
	}

	const segMethod = VALID_METHODS.has(body?.method) ? body.method : 'auto';
	const maxParts = Math.max(2, Math.min(64, Number(body?.max_parts) || 24));
	const minPartFaces = Math.max(4, Math.min(100_000, Number(body?.min_part_faces) || 64));
	const creaseAngle = Math.max(5, Math.min(170, Number(body?.crease_angle) || 40));
	const onlyPart =
		typeof body?.only_part === 'string' && PART_REF_RE.test(body.only_part.trim())
			? body.only_part.trim()
			: undefined;

	let provider;
	try {
		provider = createRegenProvider();
		if (!provider.supportsMode('segment')) return unconfigured(res);
	} catch {
		return unconfigured(res);
	}

	try {
		const job = await provider.submit({
			mode: 'segment',
			sourceUrl: meshUrl,
			params: {
				method: segMethod,
				max_parts: maxParts,
				min_part_faces: minPartFaces,
				crease_angle: creaseAngle,
				only_part: onlyPart,
			},
		});
		await recordChargeForJob(res, `tool:${job.extJobId}`);
		return json(res, 202, {
			job_id: job.extJobId,
			status: 'queued',
			method: segMethod,
			eta_seconds: job.eta,
		});
	} catch (err) {
		return json(res, 502, { error: 'segment_failed', message: err?.message || 'Segmentation could not start.' });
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
			error: 'segment_status_failed',
			message: err?.message || 'Could not read the segmentation job.',
		});
	}
	// A job its lane failed hands its charge back (once; never for an unusable input).
	if (result.status === 'failed') await refundFailedGeneration(`tool:${jobId}`, result.error);
	return json(res, 200, {
		job_id: jobId,
		status: result.status,
		result_url: result.resultGlbUrl || null,
		manifest_url: result.manifestUrl || null,
		parts: result.parts || null,
		part_count: result.partCount ?? null,
		source_faces: result.sourceFaces ?? null,
		method: result.segmentMethod || null,
		warnings: result.warnings || null,
		single_part: result.singlePart === true,
		note: result.note || null,
		error: result.error || null,
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	// A repeated press or a client retry with the same Idempotency-Key gets the
	// first job back instead of a second one (_lib/forge-idempotency.js).
	if (req.method === 'POST') return withToolIdempotency(req, res, 'segment', startJob);

	const url = new URL(req.url, 'http://localhost');
	const jobId = (url.searchParams.get('job') || '').trim();
	if (!jobId) return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll.' });
	return pollJob(req, res, jobId);
});
