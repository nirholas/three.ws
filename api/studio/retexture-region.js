// Magic Brush — local region retexture.
//
//   POST /api/studio/retexture-region   submit a masked region edit → { job }
//   GET  /api/studio/retexture-region?job=<token>   poll → { status, result_url? }
//   GET  /api/studio/retexture-region?health=1      → { available, message } (no auth)
//
// Repaints ONLY the masked UV region of an existing texture from a prompt and/or
// colour, preserving the rest of the surface and feathering the seam. The heavy
// SDXL inpainting runs on the GCP texture worker (workers/texture/main.py,
// /retexture_region); this endpoint is the thin, auth'd, SSRF-guarded gateway.
//
// Stateless jobs: the worker task handle (mode + taskId + worker baseUrl) is
// packed into the opaque `job` token the provider returns. We hand that straight
// back to the client and, on status, re-validate that its baseUrl is the worker
// we actually configured before polling — so a forged token can never steer the
// server's fetch at an attacker-chosen host (no SSRF, no DB row needed).
//
// A finished edit is never handed over on the worker's word alone: the poll
// downloads the source and the result and runs checkTextureResult
// (api/_lib/texture-result-checks.js). A result that moved the mesh or UVs,
// dropped the rig or clips, or wrote a wrong-size or linear atlas is reported
// as failed, so the page keeps the model the user had.

import { cors, json, method, readJson, wrap, error, rateLimited } from '../_lib/http.js';
import { getSessionUser, authenticateBearer, extractBearer, hasScope } from '../_lib/auth.js';
import { limits } from '../_lib/rate-limit.js';
import { assertSafePublicUrl } from '../_lib/ssrf-guard.js';
import { withTextureCheck, textureCheckContext, verifyTextureResult } from '../_lib/texture-job.js';
import { recordTextureDuration, textureTimeEstimate, describeTextureWait } from '../_lib/texture-timing.js';
import { createRegenProvider } from '../_providers/gcp.js';
import { parse } from '../_lib/validate.js';
import { z } from 'zod';

const MODE = 'retex_region';

// Mask is a small 1-channel PNG; base64 of a 1024² mask is well under 1 MB even
// when busy. Cap generously and let readJson enforce the transport ceiling.
const MAX_MASK_B64 = 10 * 1024 * 1024;

const UNCHANGED = 'Your model is unchanged. Press Apply to try again.';

const submitSchema = z
	.object({
		mesh_url: z.string().trim().url().max(2048),
		prompt: z.string().trim().max(500).optional().default(''),
		negative_prompt: z.string().trim().max(300).optional(),
		mask_b64: z.string().min(1).max(MAX_MASK_B64),
		color: z
			.string()
			.trim()
			.regex(/^#?[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/, 'color must be a hex value')
			.optional(),
		texture_size: z
			.union([z.literal(512), z.literal(1024), z.literal(2048)])
			.optional()
			.default(1024),
		strength: z.number().min(0.2).max(1).optional().default(0.85),
		feather: z.number().int().min(1).max(128).optional().default(24),
		seed: z.number().int().min(0).max(2 ** 31).optional().default(0),
	})
	.refine((b) => b.prompt.length >= 3 || !!b.color, {
		message: 'provide a prompt (3+ chars) and/or a color',
	});

async function resolveUser(req, scope) {
	const session = await getSessionUser(req);
	if (session) return session.id;
	const bearer = await authenticateBearer(extractBearer(req));
	if (bearer && hasScope(bearer.scope, scope)) return bearer.userId;
	return null;
}

const UNCONFIGURED_HINT =
	'Magic Brush region retexture is offline on this server: it needs the texture worker (workers/texture, an NVIDIA GPU). ' +
	'Deploy it and set GCP_TEXTURE_URL and GCP_TEXTURE_KEY (or the shared GCP_RECONSTRUCTION_KEY) on the API service.';

// The lane needs BOTH the shared worker bearer secret and the texture worker's
// base URL. Check them together so submit and status give the same 501 with the
// same code, rather than one 501 from the missing key and a different failure
// deeper in the provider from the missing URL.
function resolveProvider() {
	let provider;
	try {
		provider = createRegenProvider();
	} catch (err) {
		return { provider: null, reason: err.message };
	}
	if (!provider.supportsMode(MODE)) return { provider: null, reason: 'GCP_TEXTURE_URL is not set' };
	return { provider, reason: null };
}

function getProviderOr501(res) {
	const { provider, reason } = resolveProvider();
	if (!provider) {
		error(res, 501, 'region_retex_unconfigured', UNCONFIGURED_HINT, { reason });
		return null;
	}
	return provider;
}

// The page asks before it offers the tool, so a deployment without the worker
// never lets someone paint a mask only to be told at Apply that it cannot run.
// It also gets the measured wait (api/_lib/texture-timing.js) to show before
// the user presses Apply: null with a plain sentence until edits are timed.
async function handleHealth(res) {
	const { provider } = resolveProvider();
	const estimate = provider ? await textureTimeEstimate(MODE) : null;
	return json(res, 200, {
		ok: true,
		available: !!provider,
		message: provider
			? 'Magic Brush is available.'
			: 'Magic Brush is not available on this deployment right now: the texture worker is not running.',
		estimate,
		wait: provider ? describeTextureWait(estimate, 'edit') : null,
	});
}

// Re-validate that an opaque job token points at THE worker we configured, not
// an attacker-supplied URL. Returns true when safe to poll.
function tokenTargetsOurWorker(token) {
	try {
		const job = JSON.parse(Buffer.from(String(token), 'base64url').toString('utf8'));
		if (job?.mode !== MODE || !job?.baseUrl) return false;
		const configured = (process.env.GCP_TEXTURE_URL || '').replace(/\/$/, '');
		if (!configured) return false;
		return String(job.baseUrl).replace(/\/$/, '') === configured;
	} catch {
		return false;
	}
}

async function handleSubmit(req, res) {
	const userId = await resolveUser(req, 'avatars:write');
	if (!userId) return error(res, 401, 'unauthorized', 'sign in or provide a valid bearer token');

	const rl = await limits.upload(userId);
	if (!rl.success) return rateLimited(res, rl, 'too many requests — try again shortly');

	const body = parse(submitSchema, await readJson(req, 12 * 1024 * 1024));

	// The worker fetches the mesh server-side; validate it resolves to a public
	// host before we hand it off (the worker re-checks, but fail fast + clearly).
	try {
		await assertSafePublicUrl(body.mesh_url, { allowHttp: false });
	} catch {
		return error(res, 400, 'invalid_mesh_url', 'mesh_url must be a public https URL');
	}

	const provider = getProviderOr501(res);
	if (!provider) return;

	let submission;
	try {
		submission = await provider.submit({
			mode: MODE,
			sourceUrl: body.mesh_url,
			params: {
				prompt: body.prompt,
				negative_prompt: body.negative_prompt,
				mask_b64: body.mask_b64,
				color: body.color || null,
				texture_size: body.texture_size,
				strength: body.strength,
				feather: body.feather,
				seed: body.seed,
			},
		});
	} catch (err) {
		return error(
			res,
			err.status || 502,
			err.code || 'provider_error',
			err.message || 'texture worker rejected the job',
		);
	}

	return json(res, 202, {
		ok: true,
		// The token carries the source, the requested size and the submit time,
		// so the poll can check the result (api/_lib/texture-job.js).
		job: withTextureCheck(submission.extJobId, { src: body.mesh_url, size: body.texture_size }),
		status: 'queued',
		eta: submission.eta ?? null,
	});
}

async function handleStatus(req, res) {
	const userId = await resolveUser(req, 'avatars:read');
	if (!userId) return error(res, 401, 'unauthorized', 'sign in or provide a valid bearer token');

	// Polling is cheap for the client and an outbound worker fetch for us, so it
	// gets the same ceiling the sibling forge status endpoints use.
	const rl = await limits.mcp3dStatus(userId);
	if (!rl.success) return rateLimited(res, rl, 'too many status polls, slow down');

	const url = new URL(req.url, 'http://x');
	const token = url.searchParams.get('job');
	if (!token) return error(res, 400, 'invalid_request', 'job token required');

	// Configuration is checked BEFORE the token shape: tokenTargetsOurWorker
	// compares against GCP_TEXTURE_URL, so on a deployment without the texture
	// worker every token fails it and a legitimately-issued job would be reported
	// as "malformed" instead of the honest 501 the submit path already returns.
	const provider = getProviderOr501(res);
	if (!provider) return;

	if (!tokenTargetsOurWorker(token)) {
		return error(res, 400, 'invalid_job', 'job token is malformed or not recognized');
	}

	let update;
	try {
		update = await provider.status(token);
	} catch (err) {
		return error(res, 502, 'provider_error', err.message || 'status poll failed');
	}

	if (update.status === 'done' && update.resultGlbUrl) {
		const ctx = textureCheckContext(token);
		const rejected = await verifyTextureResult(ctx, update.resultGlbUrl, { unchanged: UNCHANGED });
		if (rejected) return json(res, 200, { ok: true, result_url: null, ...rejected });
		await recordTextureDuration({ mode: MODE, t0: ctx.t0, handle: token });
	}

	return json(res, 200, {
		ok: true,
		status: update.status,
		result_url: update.resultGlbUrl ?? null,
		error: update.error ?? null,
	});
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', credentials: true })) return;
	if (!method(req, res, ['GET', 'POST'])) return;
	if (req.method === 'POST') return handleSubmit(req, res);
	if (new URL(req.url, 'http://x').searchParams.get('health') === '1') return handleHealth(res);
	return handleStatus(req, res);
});
