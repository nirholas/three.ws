/**
 * /api/forge-splat: image to 3D Gaussian splat (TripoSplat, MIT).
 *
 *   POST /api/forge-splat  { image_url: string, num_gaussians?: int }
 *     → 202 { job_id, status, eta_seconds }
 *
 *   GET  /api/forge-splat?job=<id>
 *     → { job_id, status, splat_url?, ply_url?, num_gaussians?, viewer_url?, error? }
 *
 * Routes to workers/model-triposplat (GCP Cloud Run) when MODEL_TRIPOSPLAT_URL
 * is set. The result opens in the Splat Viewer (/splat?src=...).
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { toolUnavailableBody } from './_lib/forge-tool-availability.js';
import { limits, clientIp, refundUnlessServed } from './_lib/rate-limit.js';
import { noteGenerationCharge, recordChargeForJob, refundFailedGeneration } from './_lib/forge-charge-ledger.js';
import { requireCreator } from './_lib/creator-account.js';
import { withToolIdempotency } from './_lib/forge-idempotency.js';
import { assertPublicHttpsUrl, SsrfError } from './_lib/ssrf.js';
// The splat worker when one is connected, else the free TripoSplat Space lane
// (api/_lib/edit-provider.js): same contract, same result fields.
import { createEditProvider as createRegenProvider } from './_lib/edit-provider.js';
import { verifySplatResult } from './_lib/splat-result.js';

const JOB_ID_RE = /^[A-Za-z0-9_-]{20,600}$/;
// A cold instance stages about 4 GB of weights and loads them onto the GPU
// before its first job (workers/model-triposplat/main.py), measured at several
// minutes. Quoting the warm 45 s then would be a promise the page cannot keep.
export const COLD_START_ETA_SECONDS = 300;
const DOWN_RETRY_SECONDS = 60;
const READY_PROBE_TIMEOUT_MS = 2_500;
// TripoSplat's pipeline asserts this floor; lower counts would fail on the GPU.
export const MIN_GAUSSIANS = 32768;
export const MAX_GAUSSIANS = 262144;

function decodeJobId(jobId) {
	try {
		return JSON.parse(Buffer.from(jobId, 'base64url').toString('utf8'));
	} catch {
		return null;
	}
}

// The worker that just took the job answers its unauthenticated descriptor
// (GET /) with whether the model is loaded. One short look, after the submit
// has already woken the instance, turns the quoted wait into an honest one.
// null when the descriptor could not be read: the quote stays the warm one.
async function probeWorkerReady(extJobId) {
	const baseUrl = decodeJobId(extJobId)?.baseUrl;
	if (typeof baseUrl !== 'string' || !/^https:\/\//.test(baseUrl)) return null;
	try {
		const r = await fetch(`${baseUrl.replace(/\/+$/, '')}/`, { signal: AbortSignal.timeout(READY_PROBE_TIMEOUT_MS) });
		if (!r.ok) return null;
		const body = await r.json();
		return typeof body?.ready === 'boolean' ? body.ready : null;
	} catch {
		return null;
	}
}

// The worker is cold past its timeout, crashed while loading the model (it
// answers 503), or is not reachable from here at all. All three mean "the GPU
// is not taking jobs right now", which is what the person needs to hear, with
// a time to come back. The raw upstream text names internal hosts and log refs.
function isWorkerDown(err) {
	return err?.code === 'provider_unreachable' || err?.frontEndRefusal === true ||
		[502, 503, 504].includes(err?.providerStatus);
}

// The worker is not deployed here: the shared, actionable body (who it is for,
// and the one command that brings it back).
function unconfigured(res) {
	return json(res, 503, toolUnavailableBody('triposplat'));
}

export function parseNumGaussians(raw) {
	if (raw === undefined || raw === null) return { value: undefined };
	if (!Number.isInteger(raw) || raw < MIN_GAUSSIANS || raw > MAX_GAUSSIANS) {
		return { error: `num_gaussians must be an integer between ${MIN_GAUSSIANS} and ${MAX_GAUSSIANS}.` };
	}
	return { value: raw };
}

async function startJob(req, res) {
	// Making something needs an account (api/_lib/creator-account.js), and the
	// generation budget is metered per account so one person cannot spread a
	// burst across addresses. A platform job without a named person keeps the IP.
	const who = await requireCreator(req, res, { action: 'make a 3D splat' });
	if (!who) return;
	const rateKey = who.user ? `user:${who.user.id}` : clientIp(req);
	const rl = await limits.mcp3dGenerate(rateKey);
	if (!rl.success) return rateLimited(res, rl, 'Tool limit reached. Try again shortly.', { limit: 'tool_hourly' });
	// Charged only once the limiter admitted the request; handed back when it is
	// turned away or fails before doing work, and when its job fails later.
	refundUnlessServed(res, () => limits.mcp3dGenerateRefund(rateKey));
	noteGenerationCharge(res, { hourly: { key: rateKey, free: false } });

	const body = await readJson(req, 4_000).catch(() => null);
	let imageUrl;
	try {
		imageUrl = await assertPublicHttpsUrl(typeof body?.image_url === 'string' ? body.image_url.trim() : '');
	} catch (err) {
		return json(res, 400, {
			error: 'invalid_image_url',
			message: err instanceof SsrfError ? `image_url rejected: ${err.message}` : 'image_url must be a public https URL.',
		});
	}

	const count = parseNumGaussians(body?.num_gaussians);
	if (count.error) return json(res, 400, { error: 'invalid_num_gaussians', message: count.error });

	let provider;
	try {
		provider = createRegenProvider();
		if (!provider.supportsMode('triposplat')) return unconfigured(res);
	} catch {
		return unconfigured(res);
	}

	try {
		const job = await provider.submit({
			mode: 'triposplat',
			sourceUrl: imageUrl,
			params: { num_gaussians: count.value },
		});
		await recordChargeForJob(res, `tool:${job.extJobId}`);
		const ready = await probeWorkerReady(job.extJobId);
		return json(res, 202, {
			job_id: job.extJobId,
			status: 'queued',
			eta_seconds: ready === false ? Math.max(COLD_START_ETA_SECONDS, job.eta || 0) : job.eta,
			cold_start: ready === null ? null : !ready,
		});
	} catch (err) {
		if (isWorkerDown(err)) {
			res.setHeader('Retry-After', String(DOWN_RETRY_SECONDS));
			return json(res, 503, {
				error: 'splat_worker_unavailable',
				message: 'The splat GPU is not taking jobs right now. This attempt did not count against your hourly limit. Try again in a minute.',
				retry_after_seconds: DOWN_RETRY_SECONDS,
			});
		}
		return json(res, 502, { error: 'triposplat_failed', message: err?.message || 'Splat generation could not start.' });
	}
}

// The job id is the gcp provider's packed task record (base64url JSON). Only a
// TripoSplat job is this endpoint's to poll: another lane's id would read back
// as done with no splat, and its failure would be refunded against this tool.
function isSplatJobId(jobId) {
	return decodeJobId(jobId)?.mode === 'triposplat';
}

async function pollJob(req, res, jobId) {
	if (!JOB_ID_RE.test(jobId) || !isSplatJobId(jobId)) {
		return json(res, 400, { error: 'invalid_job', message: 'Malformed job id.' });
	}

	const rl = await limits.mcp3dStatus(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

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
		return json(res, 502, { error: 'triposplat_status_failed', message: err?.message || 'Could not read the splat job.' });
	}
	let jobStatus = result.status;
	let error = result.error || null;
	let numGaussians = result.numGaussians ?? null;
	let splatBytes = null;
	if (jobStatus === 'done') {
		// Done means a file the viewer can open, checked in storage, not the
		// worker's word for it (api/_lib/splat-result.js).
		const check = await verifySplatResult({ splatUrl: result.resultSplatUrl });
		if (check.ok === true) {
			numGaussians = check.numGaussians ?? numGaussians;
			splatBytes = check.bytes;
		} else {
			jobStatus = check.ok === 'retry' ? 'running' : 'failed';
			error = check.error;
		}
	}
	const done = jobStatus === 'done';
	const splatUrl = done ? result.resultSplatUrl : null;
	// A job its lane failed hands its charge back (once; never for an unusable input).
	if (jobStatus === 'failed') await refundFailedGeneration(`tool:${jobId}`, error);
	return json(res, 200, {
		job_id: jobId,
		status: jobStatus,
		splat_url: splatUrl,
		ply_url: done ? result.plyUrl || null : null,
		num_gaussians: done ? numGaussians : null,
		splat_bytes: splatBytes,
		viewer_url: splatUrl ? `/splat?src=${encodeURIComponent(splatUrl)}` : null,
		error,
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	// A repeated press or a client retry with the same Idempotency-Key gets the
	// first job back instead of a second one (_lib/forge-idempotency.js).
	if (req.method === 'POST') return withToolIdempotency(req, res, 'splat', startJob);

	const jobId = (new URL(req.url, 'http://localhost').searchParams.get('job') || '').trim();
	if (!jobId) return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll.' });
	return pollJob(req, res, jobId);
});
