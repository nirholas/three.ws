/**
 * /api/forge-rembg — background removal for the forge pipeline.
 *
 *   POST /api/forge-rembg  { image_url: string, model?: string }
 *                        → 202 { job_id, status }
 *
 *   GET  /api/forge-rembg?job=<id>
 *                        → { job_id, status, result_url?, error? }
 *
 * Routes to workers/rembg (GCP Cloud Run) when GCP_REMBG_URL is set,
 * otherwise returns 503 with an actionable configuration message.
 *
 * Needs an account (api/_lib/creator-account.js): anonymous callers get 401
 * sign_in_required. Rate-limited per account on the same mcp3d buckets.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { toolUnavailableBody } from './_lib/forge-tool-availability.js';
import { limits, clientIp, refundUnlessServed } from './_lib/rate-limit.js';
import { noteGenerationCharge, recordChargeForJob, refundFailedGeneration } from './_lib/forge-charge-ledger.js';
import { requireCreator } from './_lib/creator-account.js';
import { withToolIdempotency } from './_lib/forge-idempotency.js';
import { assertPublicHttpsUrl, SsrfError } from './_lib/ssrf.js';
import { createRegenProvider } from './_providers/gcp.js';

// Provider job ids are base64url JSON envelopes (packJobId in _providers/gcp.js)
// and run several hundred chars — a 64-char cap 400s every poll.
const JOB_ID_RE = /^[A-Za-z0-9_-]{20,600}$/;
const VALID_MODELS = new Set(['rmbg2', 'birefnet', 'u2net', 'isnet', 'u2net_human_seg', 'silueta']);

// The worker is not deployed here: the shared, actionable body (who it is for,
// and the one command that brings it back).
function unconfigured(res) {
	return json(res, 503, toolUnavailableBody('rembg'));
}

async function startJob(req, res) {
	// Making something needs an account (api/_lib/creator-account.js), and the
	// generation budget is metered per account so one person cannot spread a
	// burst across addresses. A platform job without a named person keeps the IP.
	const who = await requireCreator(req, res, { action: 'remove an image background' });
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
	const rawImageUrl = typeof body?.image_url === 'string' ? body.image_url.trim() : '';
	// Resolve + validate the host our side (rejects private/loopback/metadata IPs)
	// before handing the URL to the worker — defense in depth against SSRF rather
	// than trusting the worker's egress posture.
	let imageUrl;
	try {
		imageUrl = await assertPublicHttpsUrl(rawImageUrl);
	} catch (err) {
		return json(res, 400, {
			error: 'invalid_image_url',
			message: err instanceof SsrfError ? `image_url rejected: ${err.message}` : 'image_url must be a public https URL.',
		});
	}

	const model = VALID_MODELS.has(body?.model) ? body.model : 'rmbg2';

	let provider;
	try {
		provider = createRegenProvider();
		if (!provider.supportsMode('rembg')) return unconfigured(res);
	} catch {
		return unconfigured(res);
	}

	try {
		const job = await provider.submit({ mode: 'rembg', sourceUrl: imageUrl, params: { model } });
		await recordChargeForJob(res, `tool:${job.extJobId}`);
		return json(res, 202, {
			job_id: job.extJobId,
			status: 'queued',
			eta_seconds: job.eta,
		});
	} catch (err) {
		return json(res, 502, { error: 'rembg_failed', message: err?.message || 'Background removal could not start.' });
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
			error: 'rembg_status_failed',
			message: err?.message || 'Could not read the background-removal job.',
		});
	}
	// A job its lane failed hands its charge back (once; never for an unusable input).
	if (result.status === 'failed') await refundFailedGeneration(`tool:${jobId}`, result.error);
	return json(res, 200, {
		job_id: jobId,
		status: result.status,
		result_url: result.resultImageUrl || result.resultGlbUrl || null,
		error: result.error || null,
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	// A repeated press or a client retry with the same Idempotency-Key gets the
	// first job back instead of a second one (_lib/forge-idempotency.js).
	if (req.method === 'POST') return withToolIdempotency(req, res, 'rembg', startJob);

	const url = new URL(req.url, 'http://localhost');
	const jobId = (url.searchParams.get('job') || '').trim();
	if (!jobId) return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll.' });
	return pollJob(req, res, jobId);
});
