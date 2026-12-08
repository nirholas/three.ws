/**
 * /api/forge-holopart: complete the hidden/occluded geometry of every part
 * in an already part-segmented mesh (the output of /api/forge-segment or
 * the PartCrafter image lane).
 *
 *   POST /api/forge-holopart  { mesh_url: string, seed?: number, fallback?: "segment" }
 *     → 202 { job_id, status, eta_seconds, fallback? }
 *
 *   GET  /api/forge-holopart?job=<id>
 *     → { job_id, status, result_url?, manifest_url?, parts?, part_count?,
 *         single_part?, note?, warnings?, error? }
 *
 * Heavy to light: with `fallback: "segment"`, a HoloPart worker that is not
 * deployed or refuses the job hands the same mesh to the light segment worker
 * (method "connected", which returns the named parts the mesh already carries)
 * and the 202 carries `fallback: { from, to, reason, note }` so the page can
 * say the parts came back as split, without hidden surfaces filled. Restyle's
 * "Regenerate part" does not pass it: a part that was not regenerated is not
 * a regenerated part, so there the honest answer is the error.
 *
 * Routes to workers/model-holopart (GCP Cloud Run) when MODEL_HOLOPART_URL
 * is set. mesh_url must already carry at least two named part geometries;
 * workers/segment and model-partcrafter both produce that shape.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp, refundUnlessServed } from './_lib/rate-limit.js';
import { noteGenerationCharge, recordChargeForJob, refundFailedGeneration } from './_lib/forge-charge-ledger.js';
import { requireCreator } from './_lib/creator-account.js';
import { withToolIdempotency } from './_lib/forge-idempotency.js';
import { assertPublicHttpsUrl, SsrfError } from './_lib/ssrf.js';
import { createRegenProvider } from './_providers/gcp.js';
import { isFbxMeshUrl, HOLOPART_FBX_MESSAGE } from './_lib/mesh-input.js';

const JOB_ID_RE = /^[A-Za-z0-9_-]{20,600}$/;
const SEED_MAX = 4_294_967_295;

export const HOLOPART_FALLBACK_NOTE =
	'HoloPart (the slower model that fills in hidden surfaces) is not available right now, so these parts ' +
	'came from the fast splitter: each piece is as it was in the model, with hidden faces left open.';

function unconfigured(res) {
	return json(res, 503, {
		error: 'unconfigured',
		message:
			'Hidden-part completion is not configured. Set MODEL_HOLOPART_URL and GCP_RECONSTRUCTION_KEY ' +
			'to the URL and bearer secret of your deployed workers/model-holopart Cloud Run service.',
	});
}

async function startJob(req, res) {
	// Making something needs an account (api/_lib/creator-account.js), and the
	// generation budget is metered per account so one person cannot spread a
	// burst across addresses. A platform job without a named person keeps the IP.
	const who = await requireCreator(req, res, { action: 'split a 3D model into parts' });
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
		return json(res, 400, { error: 'unsupported_mesh_format', message: HOLOPART_FBX_MESSAGE });
	}

	let seed;
	if (body?.seed !== undefined && body?.seed !== null) {
		const n = Number(body.seed);
		if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
			return json(res, 400, { error: 'invalid_seed', message: 'seed must be a non-negative integer.' });
		}
		seed = Math.min(n, SEED_MAX);
	}

	const wantsFallback = body?.fallback === 'segment';

	let provider;
	try {
		provider = createRegenProvider();
	} catch {
		return unconfigured(res);
	}
	const canFallback = wantsFallback && provider.supportsMode('segment');

	if (!provider.supportsMode('holopart')) {
		if (!canFallback) return unconfigured(res);
		return submitFallback(res, provider, meshUrl, 'unconfigured');
	}

	try {
		const job = await provider.submit({
			mode: 'holopart',
			sourceUrl: meshUrl,
			params: { seed },
		});
		await recordChargeForJob(res, `tool:${job.extJobId}`);
		return json(res, 202, {
			job_id: job.extJobId,
			status: 'queued',
			eta_seconds: job.eta,
		});
	} catch (err) {
		if (canFallback) return submitFallback(res, provider, meshUrl, 'unavailable');
		return json(res, 502, { error: 'holopart_failed', message: err?.message || 'Part completion could not start.' });
	}
}

async function submitFallback(res, provider, meshUrl, reason) {
	try {
		const job = await provider.submit({
			mode: 'segment',
			sourceUrl: meshUrl,
			params: { method: 'connected', max_parts: 64, min_part_faces: 4, crease_angle: 40 },
		});
		await recordChargeForJob(res, `tool:${job.extJobId}`);
		return json(res, 202, {
			job_id: job.extJobId,
			status: 'queued',
			eta_seconds: job.eta,
			fallback: { from: 'holopart', to: 'segment', reason, note: HOLOPART_FALLBACK_NOTE },
		});
	} catch (err) {
		return json(res, 502, { error: 'holopart_failed', message: err?.message || 'Part completion could not start.' });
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

	let result;
	try {
		result = await provider.status(jobId);
	} catch (err) {
		return json(res, 502, {
			error: 'holopart_status_failed',
			message: err?.message || 'Could not read the part-completion job.',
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
		single_part: result.singlePart === true,
		note: result.note || null,
		warnings: result.warnings || null,
		error: result.error || null,
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	// A repeated press or a client retry with the same Idempotency-Key gets the
	// first job back instead of a second one (_lib/forge-idempotency.js).
	if (req.method === 'POST') return withToolIdempotency(req, res, 'holopart', startJob);

	const url = new URL(req.url, 'http://localhost');
	const jobId = (url.searchParams.get('job') || '').trim();
	if (!jobId) return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll.' });
	return pollJob(req, res, jobId);
});
