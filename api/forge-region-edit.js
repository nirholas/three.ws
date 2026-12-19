/**
 * /api/forge-region-edit: rebuild one region of a model and keep the rest.
 *
 *   POST /api/forge-region-edit {
 *     glb_url: string,              // public https GLB to edit
 *     instruction: string,          // "make the handle a curved wooden grip"
 *     face_ids?: [{ node, primitive, faces: [i | [first, last], ...] }],
 *     part_name?: string,           // a named node (segmented models)
 *     bbox?: { min: [x,y,z], max: [x,y,z] },   // world space
 *                                   // exactly one of face_ids, part_name, bbox
 *     parent_prompt?, parent_lineage?, parent_index?   // the version history
 *   } -> 202 { job_id, status, stage, stages, region, ... }
 *
 *   GET /api/forge-region-edit?job=<id>
 *     -> 200 { job_id, status: queued|running|done|failed, stage, stages[],
 *              crops[], reference_url, forge, retry_after, poll_after,
 *              result?: { glb_url, viewer_url, node_name, lineage, active_index },
 *              error?: { code, stage, message, hint } }
 *     Each poll runs the job's next step (api/_lib/region-edit-job.js).
 *
 *   GET /api/forge-region-edit?health=1 -> { available, drawer }
 *     drawer is what would draw this caller's part: grok-byok (their own
 *     saved Grok key), grok (admins, on the platform key) or text-to-image.
 *
 * Signed in only. The region is checked against the model before a job
 * exists, so a bad pick is a 400 now, not a failed job later. The part itself
 * is one ordinary /api/forge image-to-3D job sent with the caller's own
 * credentials, so the generation allowance is charged, refunded and
 * attributed by /api/forge exactly as for any model. This endpoint also takes
 * one hourly tool use, the bucket every tool that edits a finished model
 * shares, handed back when the job fails (as api/forge-segment.js does).
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp, refundUnlessServed } from './_lib/rate-limit.js';
import { noteGenerationCharge, recordChargeForJob } from './_lib/forge-charge-ledger.js';
import { requireCreator, resolveCreator, forwardCreatorAuth } from './_lib/creator-account.js';
import { withToolIdempotency } from './_lib/forge-idempotency.js';
import { assertPublicHttpsUrl, SsrfError } from './_lib/ssrf.js';
import { originFromReq } from './_mcp-studio/forge-client.js';
import { RegionEditError } from './_lib/glb-region-replace.js';
import {
	advanceRegionJob,
	chargeKeyFor,
	chooseRegionDrawer,
	cleanInstruction,
	createRegionJob,
	fetchGlbBytes,
	resolveRegionInput,
	viewOf,
} from './_lib/region-edit-job.js';

// face_ids folds runs into ranges, and the body carries the version history.
const BODY_LIMIT = 1_000_000;

const ownerOf = (who) => (who.user ? String(who.user.id) : 'platform');

// A lookup that fails (the database blinked) draws from the words: it never
// fails the request and never falls through to the platform key.
const drawerFor = (who) => chooseRegionDrawer(who?.user ? String(who.user.id) : null).catch(() => 'text-to-image');

function clientIdFrom(req) {
	const raw = req.headers['x-forge-client'];
	const id = Array.isArray(raw) ? raw[0] : raw;
	return typeof id === 'string' && id.trim() ? id.trim().slice(0, 128) : null;
}

function forgeHeadersFor(req) {
	const clientId = clientIdFrom(req);
	return { ...forwardCreatorAuth(req), ...(clientId ? { 'x-forge-client': clientId } : {}) };
}

function regionError(res, err) {
	return json(res, err.status || 400, { error: err.code || 'invalid_region', message: err.message });
}

async function startJob(req, res) {
	const who = await requireCreator(req, res, { action: 'edit part of a 3D model' });
	if (!who) return;
	const rateKey = who.user ? `user:${who.user.id}` : clientIp(req);
	const rl = await limits.mcp3dGenerate(rateKey);
	if (!rl.success) return rateLimited(res, rl, 'Tool limit reached. Try again shortly.', { limit: 'tool_hourly' });
	refundUnlessServed(res, () => limits.mcp3dGenerateRefund(rateKey));
	noteGenerationCharge(res, { hourly: { key: rateKey, free: false } });

	const body = await readJson(req, BODY_LIMIT).catch(() => null);
	if (!body || typeof body !== 'object') return json(res, 400, { error: 'invalid_json', message: 'Malformed JSON body.' });

	let glbUrl;
	try {
		glbUrl = await assertPublicHttpsUrl(typeof body.glb_url === 'string' ? body.glb_url.trim() : '');
	} catch (err) {
		return json(res, 400, {
			error: 'invalid_glb_url',
			message: err instanceof SsrfError ? `glb_url rejected: ${err.message}` : 'glb_url must be a public https URL of a GLB.',
		});
	}

	try {
		const instruction = cleanInstruction(body.instruction);
		const source = await fetchGlbBytes(glbUrl);
		const { selection, faces, how } = await resolveRegionInput(source, {
			faceIds: body.face_ids,
			partName: typeof body.part_name === 'string' ? body.part_name : undefined,
			bbox: body.bbox,
		});
		const job = await createRegionJob({
			owner: ownerOf(who),
			drawer: await drawerFor(who),
			glbUrl,
			selection,
			faces,
			how,
			instruction,
			parentLineage: body.parent_lineage,
			parentIndex: Number.isInteger(body.parent_index) ? body.parent_index : undefined,
			parentPrompt: typeof body.parent_prompt === 'string' ? body.parent_prompt.trim().slice(0, 1000) : null,
		});
		await recordChargeForJob(res, chargeKeyFor(job.jobId));
		return json(res, 202, viewOf(job.token, job.state));
	} catch (err) {
		if (err instanceof RegionEditError) return regionError(res, err);
		throw err;
	}
}

async function pollJob(req, res, token) {
	const who = await requireCreator(req, res, { action: 'check a part edit' });
	if (!who) return;
	const rl = await limits.mcp3dStatus(who.user ? `user:${who.user.id}` : clientIp(req));
	if (!rl.success) return rateLimited(res, rl);
	const out = await advanceRegionJob(token, {
		owner: ownerOf(who),
		base: originFromReq(req),
		forgeHeaders: forgeHeadersFor(req),
	});
	return json(res, out.status, out.body);
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	// A repeated press or a retry with the same Idempotency-Key gets the first
	// job back instead of a second one (_lib/forge-idempotency.js).
	if (req.method === 'POST') return withToolIdempotency(req, res, 'region-edit', startJob, { bodyLimit: BODY_LIMIT });

	const url = new URL(req.url, 'http://localhost');
	if (url.searchParams.get('health') === '1') {
		const who = await resolveCreator(req, res).catch(() => null);
		const drawer = await drawerFor(who);
		const message = {
			'grok-byok': 'Edit a part is available. The new part is drawn by Grok, on your own xAI key, from renders of your selection.',
			grok: 'Edit a part is available. The new part is drawn by Grok from renders of your selection.',
			'text-to-image': 'Edit a part is available. The new part is drawn from your words.',
		}[drawer];
		return json(res, 200, { available: true, drawer, message });
	}
	const token = (url.searchParams.get('job') || '').trim();
	if (!token) return json(res, 400, { error: 'missing_job', message: 'Pass ?job=<id> to poll.' });
	return pollJob(req, res, token);
});
