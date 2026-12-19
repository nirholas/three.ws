/**
 * /api/forge-image: one 2D image step for Forge Workflows' Image nodes, or for
 * an agent calling it directly with an API key.
 *
 *   POST /api/forge-image {
 *     op: 'generate' | 'edit' | 'inpaint' | 'upscale' | 'guided',
 *     prompt?, image_url?, mask_url?, guide_url?, scale?: 2 | 4,
 *     provider?: 'auto' | 'grok', aspect_ratio?, seed?
 *   }
 *   → 200 { image_url, engine, engine_label, model, width, height, notice? }
 *   → 400 { error: 'invalid_input', message }
 *   → 429 { error: 'rate_limited', retry_after, queued? }   queued: a provider is pacing us, not your allowance
 *   → 503 { error: 'image_unavailable', retry: false }      the step needs Grok, which this deployment lacks
 *   → 422 { error: 'content_refused' | 'image_unreadable' }
 *
 * What each op does, and why upscale is a labelled resize, is in
 * api/_lib/forge-image-steps.js and docs/forge-workflows.md.
 *
 * Signed in only (a session, an API key or OAuth bearer, or a platform job
 * acting for an account), with a per-account allowance (forgeImageStep). This
 * calls the image library directly with the caller's own allowance; it never
 * goes through the paid /api/v1/ai/image funnel, which would charge an agent
 * or spend an anonymous free slot for a step inside a workflow.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits } from './_lib/rate-limit.js';
import { requireCreator } from './_lib/creator-account.js';
import { ImageStepError, imageStepAvailability, parseImageStep, runImageStep, stepUsesGrok } from './_lib/forge-image-steps.js';
import { xaiKeyFor } from './_lib/xai-access.js';
import { xaiImageConfigured } from './_lib/xai-image.js';

function answer(res, err) {
	const retryAfter = Number(err.extra?.retry_after) || 0;
	if (retryAfter > 0) res.setHeader('retry-after', String(retryAfter));
	return json(res, err.status, { error: err.code, message: err.message, ...err.extra });
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
	if (!method(req, res, ['POST'])) return;

	const who = await requireCreator(req, res, { action: 'make an image' });
	if (!who) return;

	const body = await readJson(req, 16_000).catch(() => null);
	let input;
	try {
		input = await parseImageStep(body);
	} catch (err) {
		if (err instanceof ImageStepError) return answer(res, err);
		throw err;
	}

	// Grok runs on the caller's own saved xAI key, or on the platform key for
	// internal accounts only. A step that cannot run for this caller is refused
	// before the allowance is touched.
	const grant = stepUsesGrok(input) ? await xaiKeyFor(who.user?.id, { platformConfigured: xaiImageConfigured() }) : null;
	const available = imageStepAvailability(input, grant);
	if (!available.ok) return answer(res, available.error);

	const rl = await limits.forgeImageStep(`user:${who.user?.id || 'platform'}`);
	if (!rl.success) return rateLimited(res, rl, 'Image step limit reached. Try again shortly.');

	try {
		return json(res, 200, await runImageStep(input, { userId: who.user?.id ?? null, grant }));
	} catch (err) {
		if (err instanceof ImageStepError) return answer(res, err);
		throw err;
	}
});
