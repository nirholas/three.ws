/**
 * /api/forge-scene-objects: turn one photo into a 3D scene of the objects in it
 * (SAM 3D Objects, workers/model-sam3d-objects).
 *
 *   POST /api/forge-scene-objects
 *     { image_url: string,
 *       boxes?: [[x0, y0, x1, y1], ...]   fractions of the frame, origin top-left
 *       mask_urls?: [string, ...]         one https PNG mask per object (white = object)
 *       detect?: true                     find the objects automatically (default when
 *                                         neither boxes nor mask_urls is sent)
 *       max_objects?: 1..12, seed?: int }
 *     → 202 { job_id, status, eta_seconds, source: 'boxes'|'masks'|'detected', objects: [{ label, box }] }
 *     → 200 { status: 'empty', job_id: null, error_code: 'nothing_found', message }
 *       when automatic detection finds nothing to lift out; the allowance is given back.
 *     → 502 { error: 'detect_failed'|'sam3d_failed', error_code, retryable, message }
 *       when finding the objects or queueing the job failed (error_code worker_cold,
 *       out_of_memory, worker_unavailable, worker_error, detect_failed, ...); the
 *       allowance is given back and the provider's wording stays in the log.
 *
 *   GET  /api/forge-scene-objects?job=<id>
 *     → { job_id, status: 'queued'|'running'|'done'|'empty'|'failed', result_url, objects,
 *         object_count, skipped, leveling, waking, error, error_code, retryable, message }
 *     `waking` is true while a scale-to-zero worker misses polls as it starts.
 *     A failure carries an error_code (out_of_memory, worker_cold, worker_unavailable,
 *     timeout, bad_photo, job_lost, bad_result, worker_error), a plain sentence and
 *     whether a retry can help; the worker's own wording never reaches the page.
 *     A finished scene is checked (public https GLB, sane count, every object has a
 *     finite position and extent) before it is handed over.
 *
 *   GET  /api/forge-scene-objects?status
 *     → 200 { available, reason: null|'backend_unconfigured'|'unavailable_in_region',
 *             message, max_objects, default_objects }
 *     A capability probe for the UI: always 200 so an off lane is a designed
 *     state, not a console error. It reads configuration only and never wakes
 *     the scale-to-zero GPU worker.
 *
 * The scene GLB has one named node per object (object_01, ...) laid out like the
 * photo, and `objects` carries each node's position and size.
 *
 * Two lanes, chosen by api/_lib/edit-provider.js: the SAM 3D Objects worker when
 * MODEL_SAM3D_URL points at one (it needs a 32 GB+ GPU), else, with HF_TOKEN set,
 * the free lane (api/_providers/hf-scene.js): each object cropped from the photo
 * and rebuilt by TRELLIS on a ZeroGPU Space, laid out on a picture plane. The free
 * lane takes boxes, not masks, makes at most HF_SCENE_MAX_OBJECTS (default 4)
 * objects, and reports a spent daily quota as error_code 'quota'. With neither,
 * this answers 503 backend_unconfigured.
 *
 * Finding the objects: the vision chain, else Florence-2 on a ZeroGPU Space. The SAM License refuses
 * comprehensively sanctioned jurisdictions, so those requests are turned away
 * before any work is queued.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp, refundUnlessServed } from './_lib/rate-limit.js';
import {
	clearGenerationCharge,
	noteGenerationCharge,
	recordChargeForJob,
	refundFailedGeneration,
} from './_lib/forge-charge-ledger.js';
import { requireCreator } from './_lib/creator-account.js';
import { withToolIdempotency } from './_lib/forge-idempotency.js';
import { assertPublicHttpsUrl, SsrfError } from './_lib/ssrf.js';
// The worker when connected, else the free ZeroGPU lane: same contract.
import { createEditProvider as createRegenProvider } from './_lib/edit-provider.js';
import { detectWithFlorence, sceneMaxObjects, uprightPhoto } from './_providers/hf-scene.js';
import { fetchModel } from './_lib/fetch-model.js';
import { requestTerritory } from './_lib/forge-territory.js';
import {
	DEFAULT_SCENE_OBJECTS,
	MAX_SCENE_OBJECTS,
	NOTHING_FOUND_MESSAGE,
	DETECT_FAILED_MESSAGE,
	checkSceneResult,
	classifySceneFailure,
	classifySceneStartFailure,
	detectObjectBoxes,
	isSanctionedTerritory,
	parseUserBoxes,
} from './_lib/forge-objects.js';

const JOB_ID_RE = /^[A-Za-z0-9_-]{20,600}$/;
const SEED_MAX = 4_294_967_295;

const UNCONFIGURED_MESSAGE =
	'Scene-from-a-photo is not switched on yet. It needs the SAM 3D Objects worker (a 32 GB+ GPU): ' +
	'deploy workers/model-sam3d-objects and set MODEL_SAM3D_URL and MODEL_SAM3D_KEY (or the shared GCP_RECONSTRUCTION_KEY), ' +
	'or set HF_TOKEN for the free lane (fewer objects a day, laid out flat).';
const MASKS_NEED_WORKER_MESSAGE =
	'This server makes scenes on its free lane, which works from boxes, not masks. Send boxes, or neither to find the objects automatically.';
const REGION_MESSAGE =
	'This model is licensed to exclude comprehensively sanctioned jurisdictions, so it is not available from your region.';

function unconfigured(res) {
	return json(res, 503, { error: 'backend_unconfigured', message: UNCONFIGURED_MESSAGE });
}

function laneConfigured() {
	try {
		return createRegenProvider().supportsMode('sam3d');
	} catch {
		return false;
	}
}

const hfLanesOn = () => Boolean(process.env.HF_TOKEN) && String(process.env.HF_TOOL_LANES || '').toLowerCase() !== 'off';

// 'worker', 'space' (the free lane), or null.
function sceneLane() {
	try {
		return createRegenProvider().laneFor('sam3d');
	} catch {
		return null;
	}
}

/**
 * Box the objects: the vision chain first, then Florence-2 on a ZeroGPU Space
 * (the vision chain has had whole days down). Throws when both fail.
 */
async function findObjects(imageUrl, maxObjects) {
	try {
		return await detectObjectBoxes(imageUrl, maxObjects);
	} catch (err) {
		// Only a deployment that turned the free Space lanes on (HF_TOKEN) reaches out to one.
		if (!hfLanesOn()) throw err;
		console.warn('[forge-scene-objects] vision chain could not box the objects, trying Florence-2:', err?.message || err);
	}
	const { bytes } = await fetchModel(imageUrl, { maxBytes: 32 * 1024 * 1024, timeoutMs: 30_000 });
	return detectWithFlorence(await uprightPhoto(Buffer.from(bytes)), maxObjects, { token: process.env.HF_TOKEN || null });
}

function availability(req, res) {
	let reason = null;
	if (isSanctionedTerritory(requestTerritory(req))) reason = 'unavailable_in_region';
	else if (!laneConfigured()) reason = 'backend_unconfigured';
	res.setHeader('cache-control', 'no-store');
	// The free lane makes fewer objects per scene; the page sizes its choice by this.
	const cap = sceneLane() === 'space' ? sceneMaxObjects() : MAX_SCENE_OBJECTS;
	return json(res, 200, {
		available: reason === null,
		reason,
		message: reason === 'unavailable_in_region' ? REGION_MESSAGE : reason ? UNCONFIGURED_MESSAGE : null,
		max_objects: cap,
		default_objects: Math.min(DEFAULT_SCENE_OBJECTS, cap),
	});
}

async function publicUrl(value, field) {
	try {
		return { url: await assertPublicHttpsUrl(typeof value === 'string' ? value.trim() : '') };
	} catch (err) {
		return {
			error: `invalid_${field}`,
			message: err instanceof SsrfError ? `${field} rejected: ${err.message}` : `${field} must be a public https URL.`,
		};
	}
}

/**
 * Validate everything the caller sent before anything is charged. Returns
 * `{ error, message }` for a 400, or the request: the checked photo address,
 * the worker params, and how the objects are chosen (`detect` when the vision
 * chain must find them after the charge).
 */
async function parseSceneRequest(body) {
	const image = await publicUrl(body.image_url, 'image_url');
	if (image.error) return image;

	let maxObjects = DEFAULT_SCENE_OBJECTS;
	if (body.max_objects !== undefined && body.max_objects !== null) {
		const n = Number(body.max_objects);
		if (!Number.isInteger(n) || n < 1 || n > MAX_SCENE_OBJECTS) {
			return { error: 'invalid_max_objects', message: `max_objects must be an integer from 1 to ${MAX_SCENE_OBJECTS}.` };
		}
		maxObjects = n;
	}

	let seed;
	if (body.seed !== undefined && body.seed !== null) {
		const n = Number(body.seed);
		if (!Number.isInteger(n) || n < 0) return { error: 'invalid_seed', message: 'seed must be a non-negative integer.' };
		seed = Math.min(n, SEED_MAX);
	}

	const hasMasks = Array.isArray(body.mask_urls) && body.mask_urls.length > 0;
	const hasBoxes = Array.isArray(body.boxes) && body.boxes.length > 0;
	if (hasMasks && hasBoxes) return { error: 'ambiguous_objects', message: 'Send mask_urls or boxes, not both.' };

	const params = { seed, maxObjects };
	if (hasMasks) {
		if (body.mask_urls.length > maxObjects) {
			return { error: 'too_many_objects', message: `${body.mask_urls.length} masks sent but max_objects is ${maxObjects}.` };
		}
		const masks = [];
		for (const raw of body.mask_urls) {
			const mask = await publicUrl(raw, 'mask_urls');
			if (mask.error) return mask;
			masks.push(mask.url);
		}
		params.maskUrls = masks;
		return { imageUrl: image.url, params, source: 'masks', objects: masks.map((_, i) => ({ label: `object ${i + 1}`, box: null })) };
	}
	if (hasBoxes) {
		const parsed = parseUserBoxes(body.boxes, maxObjects);
		if (parsed.error) return { error: 'invalid_boxes', message: parsed.error };
		params.boxes = parsed.boxes;
		return { imageUrl: image.url, params, source: 'boxes', objects: parsed.boxes.map((box, i) => ({ label: `object ${i + 1}`, box })) };
	}
	return { imageUrl: image.url, params, source: 'detected', detect: true };
}

async function startJob(req, res) {
	if (isSanctionedTerritory(requestTerritory(req))) {
		return json(res, 451, { error: 'unavailable_in_region', message: REGION_MESSAGE });
	}

	// Making something needs an account (api/_lib/creator-account.js), and the
	// generation budget is metered per account so one person cannot spread a
	// burst across addresses. A platform job without a named person keeps the IP.
	const who = await requireCreator(req, res, { action: 'make 3D objects from a scene' });
	if (!who) return;

	// Everything that can be refused is refused before the allowance is touched:
	// a malformed body, a lane that is off, an unsafe address, bad boxes.
	const body = await readJson(req, 16_000).catch(() => null);
	if (!body || typeof body !== 'object') {
		return json(res, 400, { error: 'invalid_body', message: 'Send a JSON body with image_url.' });
	}

	let provider;
	try {
		provider = createRegenProvider();
		if (!provider.supportsMode('sam3d')) return unconfigured(res);
	} catch {
		return unconfigured(res);
	}

	const request = await parseSceneRequest(body);
	if (request.error) return json(res, 400, { error: request.error, message: request.message });
	const onFreeLane = provider.laneFor?.('sam3d') === 'space';
	if (onFreeLane) {
		const cap = sceneMaxObjects();
		if (request.source === 'masks') return json(res, 400, { error: 'masks_need_worker', message: MASKS_NEED_WORKER_MESSAGE });
		if (request.source === 'boxes' && request.params.boxes.length > cap) {
			return json(res, 400, { error: 'too_many_objects', message: `${request.params.boxes.length} boxes sent but this server's free lane makes at most ${cap} objects per scene.` });
		}
		request.params.maxObjects = Math.min(request.params.maxObjects, cap);
	}

	const rateKey = who.user ? `user:${who.user.id}` : clientIp(req);
	const rl = await limits.mcp3dGenerate(rateKey);
	if (!rl.success) return rateLimited(res, rl, 'Tool limit reached. Try again shortly.', { limit: 'tool_hourly' });
	// Charged only once the limiter admitted the request; handed back when it is
	// turned away or fails before doing work, and when its job fails later.
	refundUnlessServed(res, () => limits.mcp3dGenerateRefund(rateKey));
	noteGenerationCharge(res, { hourly: { key: rateKey, free: false } });

	const { imageUrl, params, source } = request;
	let objects = request.objects;
	if (request.detect) {
		let boxes;
		try {
			boxes = await findObjects(imageUrl, params.maxObjects);
		} catch (err) {
			// The vision chain's error names its providers and their billing
			// state: that goes to the log, a plain sentence goes to the page.
			// The 502 hands the allowance back (refundUnlessServed above).
			console.warn('[forge-scene-objects] object detection failed:', err?.message || err);
			return json(res, 502, {
				error: 'detect_failed', error_code: 'detect_failed', retryable: true, message: DETECT_FAILED_MESSAGE,
			});
		}
		if (!boxes.length) {
			// Not an error: the photo has nothing separate to lift out. No GPU
			// work was queued, so the allowance goes back.
			clearGenerationCharge(res);
			await Promise.resolve(limits.mcp3dGenerateRefund(rateKey)).catch(() => {});
			return json(res, 200, {
				status: 'empty', job_id: null, source, objects: [],
				error: null, error_code: 'nothing_found', message: NOTHING_FOUND_MESSAGE,
			});
		}
		params.boxes = boxes.map((b) => b.box);
		objects = boxes;
	}
	// The free lane names each object node after what it is.
	if (onFreeLane) params.labels = objects.map((o) => o.label || null);

	try {
		const job = await provider.submit({ mode: 'sam3d', sourceUrl: imageUrl, params });
		await recordChargeForJob(res, `tool:${job.extJobId}`);
		return json(res, 202, { job_id: job.extJobId, status: 'queued', eta_seconds: job.eta, source, objects });
	} catch (err) {
		// Classified like a failed job, so a cold, out-of-memory or unreachable
		// worker reads as what it is and the page can offer a retry. The 502
		// hands the allowance back (refundUnlessServed above).
		console.warn('[forge-scene-objects] submit failed:', err?.message || err);
		const failure = classifySceneStartFailure(err);
		return json(res, 502, {
			error: 'sam3d_failed', error_code: failure.code, retryable: failure.retryable, message: failure.message,
		});
	}
}

/** A poll answer always carries every field, so the page reads one shape. */
function pollAnswer(jobId, fields) {
	return {
		job_id: jobId,
		status: 'queued',
		result_url: null,
		objects: null,
		object_count: null,
		skipped: null,
		leveling: null,
		waking: false,
		error: null,
		error_code: null,
		retryable: null,
		message: null,
		...fields,
	};
}

// The provider reports a poll it could not complete (the worker is starting,
// or briefly unreachable) as still running with this note. That is not a
// failure of the job, so it never reaches the page as an error.
const MISSED_POLL = /^(poll failed|gcp returned \d+)/i;

async function pollJob(req, res, jobId) {
	if (!JOB_ID_RE.test(jobId)) return json(res, 400, { error: 'invalid_job', message: 'Malformed job id.' });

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
		return json(res, 502, { error: 'sam3d_status_failed', message: err?.message || 'Could not read the scene job.' });
	}
	const chargeId = `tool:${jobId}`;

	if (result.status === 'failed' && result.errorKind === 'quota') {
		// The free lane's daily GPU time is spent: say so and when it comes back.
		await refundFailedGeneration(chargeId, 'free GPU quota spent');
		return json(res, 200, pollAnswer(jobId, {
			status: 'failed', error: result.error, error_code: 'quota', retryable: false, message: result.error,
		}));
	}

	if (result.status === 'failed') {
		// `cause` is the free lane's unwrapped wording, classified like the worker's.
		const failure = classifySceneFailure(result.cause || result.error, result.code);
		// Every failure hands its charge back once, except a photo the worker
		// could not read: that is the caller's input, as the ledger rules.
		if (failure.code !== 'bad_photo') await refundFailedGeneration(chargeId, result.error);
		if (failure.code === 'nothing_found') {
			return json(res, 200, pollAnswer(jobId, { status: 'empty', error_code: 'nothing_found', message: failure.message }));
		}
		return json(res, 200, pollAnswer(jobId, {
			status: 'failed', error: failure.message, error_code: failure.code, retryable: failure.retryable, message: failure.message,
		}));
	}

	if (result.status === 'done') {
		const checked = checkSceneResult(result);
		if (checked.status === 'empty') {
			await refundFailedGeneration(chargeId, 'no objects in the finished scene');
			return json(res, 200, pollAnswer(jobId, { status: 'empty', error_code: 'nothing_found', message: NOTHING_FOUND_MESSAGE }));
		}
		if (checked.status === 'failed') {
			await refundFailedGeneration(chargeId, checked.message);
			return json(res, 200, pollAnswer(jobId, {
				status: 'failed', error: checked.message, error_code: 'bad_result', retryable: true, message: checked.message,
			}));
		}
		return json(res, 200, pollAnswer(jobId, {
			status: 'done',
			result_url: checked.resultUrl,
			objects: checked.objects,
			object_count: checked.objects.length,
			skipped: result.skipped || null,
			leveling: result.leveling || null,
		}));
	}

	const waking = typeof result.error === 'string' && MISSED_POLL.test(result.error);
	return json(res, 200, pollAnswer(jobId, { status: result.status === 'running' ? 'running' : 'queued', waking }));
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	// A repeated press or a client retry with the same Idempotency-Key gets the
	// first job back instead of a second one (_lib/forge-idempotency.js).
	if (req.method === 'POST') return withToolIdempotency(req, res, 'scene-objects', startJob, { bodyLimit: 16_000 });

	const url = new URL(req.url, 'http://localhost');
	if (url.searchParams.has('status')) return availability(req, res);
	const jobId = (url.searchParams.get('job') || '').trim();
	if (!jobId) return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll.' });
	return pollJob(req, res, jobId);
});
