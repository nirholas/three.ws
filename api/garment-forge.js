/**
 * /api/garment-forge: text prompt → a garment the person reviews on an avatar,
 * then deliberately adds to the public wardrobe.
 *
 *   POST /api/garment-forge  {
 *     prompt: string,   // "a white oxford cotton dress shirt, long sleeves"
 *     slot: string      // top | bottom | footwear | outerwear | hair |
 *   }                   // headwear | glasses | accessory
 *     → 202 { job_id, status, eta_seconds }
 *
 *   GET  /api/garment-forge?job=<id>
 *     → { job_id, status, stage, prompt, slot, published, mine, glb_url?,
 *         manifest_url?, thumb_url?, coverage?, occludes?, garment_id?,
 *         error?, error_code?, ref? }
 *
 *   POST /api/garment-forge?job=<id>&action=publish   owner only
 *   POST /api/garment-forge?job=<id>&action=discard   owner only
 *   POST /api/garment-forge?job=<id>&action=remove    owner only
 *     → the job as GET returns it, after the change
 *
 * Authenticated proxy over the workers/garment-forge Cloud Run service (see its
 * README for the pipeline: Vertex reference image → GPU mesh fleet → compose on
 * the canonical body → model-rig → fit checks → stage). Order of work on a
 * submit, each step refusing before the next one costs anything:
 *
 *   1. an account (requireCreator)
 *   2. the request itself (api/_lib/garment-request.js): an unknown slot, an
 *      empty description, a thing that is not worn ("a car" for headwear) or a
 *      garment filed under the wrong slot is answered here, before the allowance
 *      is charged and before any GPU minute is spent; then the same prompt
 *      content check a Forge batch runs (screenGarmentPrompt)
 *   3. the generation allowance, refunded when the job fails
 *   4. the worker, asked to STAGE the result: a finished job is not in the
 *      public catalog. The person sees it worn on an avatar first, and only
 *      `action=publish` lists it, behind the same fail-closed content screen
 *      (api/_lib/content-safety.js screenCreation) that gates every other public
 *      listing. A garment that fails the worker's fit checks never reaches the
 *      staging step at all.
 *
 * `action=remove` unlists a published garment. Its files stay where they are so
 * an avatar already wearing it does not lose a piece of its outfit; the catalog,
 * which is what the closet and pickers read, no longer offers it.
 *
 * Uses the same free-lane rate limits as the other generation endpoints; the
 * worker's bearer secret never leaves the server.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp, refundUnlessServed } from './_lib/rate-limit.js';
import { noteGenerationCharge, recordChargeForJob, refundFailedGeneration } from './_lib/forge-charge-ledger.js';
import { requireCreator } from './_lib/creator-account.js';
import { getRequestUser } from './_lib/auth.js';
import { fetchUpstream } from './_lib/upstream-fetch.js';
import { screenCreation, screenText } from './_lib/content-safety.js';
import { checkGarmentRequest, describeGarmentFailure, screenGarmentPrompt } from './_lib/garment-request.js';

// The worker is a Cloud Run service reached over public HTTPS: a submit is
// not idempotent (it starts a GPU job), so it gets one attempt and a long
// deadline; a job read is idempotent and retried. Both share one breaker so a
// dead worker fails fast for every caller instead of each paying the deadline.
const WORKER_BREAKER = 'garment-forge-worker';
const GENERATE_TIMEOUT_MS = 60_000;
const JOB_TIMEOUT_MS = 10_000;
// Publishing rewrites the catalog under a generation-match loop; give it room.
const ACTION_TIMEOUT_MS = 30_000;

const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The full pipeline (image → mesh on the GPU fleet → rig → fit checks) runs
// about 7 minutes at the high tier; surfaced so clients can pace their polls.
const ETA_SECONDS = 450;

// Public action name → worker route.
const ACTIONS = { publish: 'publish', discard: 'discard', remove: 'unpublish' };

function config() {
	const base = (process.env.GCP_GARMENT_FORGE_URL || '').replace(/\/$/, '');
	const key = process.env.GCP_RECONSTRUCTION_KEY || '';
	return base && key ? { base, key } : null;
}

// Shoppers on /wardrobe read this message, so it says what they can do; the
// operator detail (which variables are missing) goes to the server log.
function unconfigured(res) {
	console.warn(
		'[garment-forge] unconfigured: set GCP_GARMENT_FORGE_URL and GCP_RECONSTRUCTION_KEY on this service ' +
			'to the URL and bearer secret of the workers/garment-forge Cloud Run service',
	);
	return json(res, 503, {
		error: 'unconfigured',
		message:
			'Making new garments is switched off on three.ws right now, so nothing was started or charged. ' +
			'Every piece already in the wardrobe (/wardrobe) can still be worn.',
	});
}

function workerDown(res, status, doing) {
	return json(res, 502, {
		error: 'garment_forge_unavailable',
		message:
			`The garment worker is not answering right now (${status ? `worker ${status}` : 'unreachable'}), so ${doing}. ` +
			'Try again in a few minutes.',
	});
}

/**
 * The worker record, reduced to what a client may see. `published` reads a
 * missing field as true on a finished job: a worker that predates staging
 * listed every finished garment immediately, so its jobs ARE in the catalog.
 */
function publicJob(job, userId) {
	const done = job.status === 'done';
	const failed = job.status === 'failed';
	const out = {
		job_id: job.job_id,
		status: job.status,
		stage: job.stage || null,
		prompt: typeof job.prompt === 'string' ? job.prompt : null,
		slot: typeof job.slot === 'string' ? job.slot : null,
		published: done && job.published !== false && !job.discarded,
		discarded: Boolean(job.discarded),
		removed: Boolean(job.removed),
		mine: Boolean(userId && job.requester && job.requester === userId),
		glb_url: job.glb_url || null,
		manifest_url: job.manifest_url || null,
		thumb_url: job.thumb_url || null,
		coverage: typeof job.coverage === 'number' ? job.coverage : null,
		occludes: Array.isArray(job.occludes) ? job.occludes : null,
		garment_id: job.garment_id || null,
		triangle_count: Number.isFinite(job.triangle_count) ? job.triangle_count : null,
		error: null,
	};
	if (failed) {
		const why = describeGarmentFailure(job);
		out.error = why.message;
		out.error_code = why.code;
		out.ref = why.ref;
	}
	return out;
}

async function readWorkerJob(cfg, jobId) {
	const upstream = await fetchUpstream(`${cfg.base}/jobs/${jobId}`, {
		headers: { authorization: `Bearer ${cfg.key}` },
	}, { name: WORKER_BREAKER, timeoutMs: JOB_TIMEOUT_MS, attempts: 3, okWhen: () => true }).catch(() => null);
	if (!upstream) return { down: true, status: 0 };
	if (upstream.status === 404) return { missing: true };
	if (!upstream.ok) return { down: true, status: upstream.status };
	return { job: await upstream.json() };
}

async function startJob(req, res, cfg) {
	// Making something needs an account (api/_lib/creator-account.js), and the
	// generation budget is metered per account so one person cannot spread a
	// burst across addresses. A platform job without a named person keeps the IP.
	const who = await requireCreator(req, res, { action: 'make a garment' });
	if (!who) return;

	const body = await readJson(req, 4_000).catch(() => null);
	const checked = checkGarmentRequest(body);
	if (!checked.ok) {
		const { ok: _ok, status, ...answer } = checked;
		return json(res, status, answer);
	}
	const blocked = await screenGarmentPrompt(checked.prompt, screenText);
	if (blocked) {
		const { status, ...answer } = blocked;
		return json(res, status, answer);
	}

	const rateKey = who.user ? `user:${who.user.id}` : clientIp(req);
	const rl = await limits.mcp3dGenerate(rateKey);
	if (!rl.success) return rateLimited(res, rl, 'Tool limit reached. Try again shortly.', { limit: 'tool_hourly' });
	// Charged only once the limiter admitted the request; handed back when it is
	// turned away or fails before doing work, and when its job fails later.
	refundUnlessServed(res, () => limits.mcp3dGenerateRefund(rateKey));
	noteGenerationCharge(res, { hourly: { key: rateKey, free: false } });

	const upstream = await fetchUpstream(`${cfg.base}/generate`, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${cfg.key}`,
			'content-type': 'application/json',
		},
		body: JSON.stringify({
			prompt: checked.prompt,
			slot: checked.slot,
			publish: 'manual',
			// `requester`, not `owner`: the worker stamps `owner` with the
			// instance that claimed the job (workers/garment-forge/job_queue.py).
			requester: who.user ? who.user.id : null,
		}),
	}, { name: WORKER_BREAKER, timeoutMs: GENERATE_TIMEOUT_MS, attempts: 1, okWhen: () => true }).catch(() => null);
	if (!upstream || !upstream.ok) {
		return workerDown(res, upstream?.status, 'the garment could not start and nothing was charged');
	}
	const job = await upstream.json();
	await recordChargeForJob(res, `tool:garment:${job.job_id}`);
	return json(res, 202, {
		job_id: job.job_id,
		status: job.status || 'queued',
		eta_seconds: ETA_SECONDS,
	});
}

async function pollJob(req, res, cfg, jobId) {
	const rl = await limits.mcp3dStatus(clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const read = await readWorkerJob(cfg, jobId);
	if (read.missing) return json(res, 404, { error: 'job_not_found', message: 'No such garment job.' });
	if (read.down) return workerDown(res, read.status, 'this job could not be checked');
	const job = read.job;
	// A job the worker failed hands its charge back (once).
	if (job.status === 'failed') await refundFailedGeneration(`tool:garment:${jobId}`, job.error);
	const user = await getRequestUser(req, res).catch(() => null);
	return json(res, 200, publicJob(job, user?.id || null));
}

/** Why `action` cannot run on `job` right now, or null when it can. */
function actionConflict(action, job) {
	if (job.status !== 'done') {
		return 'This garment is still being made. Wait for it to finish before adding it to the wardrobe or discarding it.';
	}
	if (job.discarded) return 'This garment was discarded. Generate it again to get a new one.';
	const published = job.published !== false;
	if (action === 'publish' && published) return 'This garment is already in the wardrobe.';
	if (action === 'discard' && published) return 'This garment is in the wardrobe. Remove it instead of discarding it.';
	if (action === 'remove' && !published) return 'This garment is not in the wardrobe, so there is nothing to remove. Discard it instead.';
	return null;
}

async function runAction(req, res, cfg, jobId, action) {
	const who = await requireCreator(req, res, { action: 'manage a garment' });
	if (!who) return;
	if (!Object.hasOwn(ACTIONS, action)) {
		return json(res, 400, {
			error: 'invalid_action',
			message: `action must be one of: ${Object.keys(ACTIONS).join(', ')}.`,
		});
	}
	const rl = await limits.mcp3dStatus(who.user ? `user:${who.user.id}` : clientIp(req));
	if (!rl.success) return rateLimited(res, rl);

	const read = await readWorkerJob(cfg, jobId);
	if (read.missing) return json(res, 404, { error: 'job_not_found', message: 'No such garment job.' });
	if (read.down) return workerDown(res, read.status, 'the garment could not be changed');
	const job = read.job;

	const userId = who.user?.id || null;
	if (!userId || !job.requester || job.requester !== userId) {
		return json(res, 403, {
			error: 'not_owner',
			message: 'Only the person who generated this garment can add it to the wardrobe, discard it or remove it.',
		});
	}
	const conflict = actionConflict(action, job);
	if (conflict) return json(res, 409, { error: 'invalid_state', message: conflict });

	if (action === 'publish') {
		// The same fail-closed screen every public listing passes: the words the
		// garment was made from and the picture the wardrobe will show.
		const screen = await screenCreation({ prompt: job.prompt || '', previewImageUrl: job.thumb_url || null })
			.catch(() => ({ verdict: 'undecided' }));
		if (screen.verdict === 'blocked') {
			return json(res, 422, {
				error: 'listing_blocked',
				message:
					'This garment cannot go in the public wardrobe: the content check flagged it. ' +
					'It stays private to you. Discard it and describe a different garment.',
			});
		}
		if (screen.verdict !== 'clear') {
			return json(res, 503, {
				error: 'listing_screen_unavailable',
				message:
					'The content check every public listing passes could not answer right now, so the garment was not added. ' +
					'It is still saved for you. Try again in a minute.',
			});
		}
	}

	const upstream = await fetchUpstream(`${cfg.base}/jobs/${jobId}/${ACTIONS[action]}`, {
		method: 'POST',
		headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
		body: JSON.stringify({ requester: userId }),
	}, { name: WORKER_BREAKER, timeoutMs: ACTION_TIMEOUT_MS, attempts: 1, okWhen: () => true }).catch(() => null);
	if (upstream && upstream.status === 409) {
		const detail = await upstream.json().catch(() => ({}));
		return json(res, 409, { error: 'invalid_state', message: String(detail.detail || 'The garment changed state. Reload and try again.') });
	}
	if (!upstream || !upstream.ok) return workerDown(res, upstream?.status, 'the garment could not be changed');
	return json(res, 200, publicJob(await upstream.json(), userId));
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	const cfg = config();
	if (!cfg) return unconfigured(res);

	const url = new URL(req.url, 'http://localhost');
	const jobId = (url.searchParams.get('job') || '').trim();

	if (req.method === 'POST' && !jobId) return startJob(req, res, cfg);

	if (!jobId) return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll.' });
	if (!JOB_ID_RE.test(jobId)) return json(res, 400, { error: 'invalid_job', message: 'Malformed job id.' });

	if (req.method === 'POST') return runAction(req, res, cfg, jobId, (url.searchParams.get('action') || '').trim());
	return pollJob(req, res, cfg, jobId);
});
