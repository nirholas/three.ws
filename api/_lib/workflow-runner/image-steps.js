// Forge Workflows on the server: the Image nodes (Text to image, Edit image,
// Inpaint, Upscale, Guided image) when a saved workflow runs headless.
//
// Same request and output shapes as the page (src/forge-workflows/image-nodes.js
// builds both), one call to this deployment's own POST /api/forge-image with the
// run owner's forwarded credential. An image step answers within one request,
// so there is no job to poll; a provider wait (the free image engines pacing
// the service, Grok pacing) becomes a pending step tried again on a later
// advance, never a sleep inside the request.
//
// Inpaint's mask lives in the workflow as a PNG data URL. It is uploaded once
// through /api/forge-upload (the presigned PUT the page uses) and the link is
// kept in the step's scratch, so a resend after a crash does not upload again.

import {
	IMAGE_NODE_IDS,
	IMAGE_NODE_TYPES,
	IMAGE_STEP_ENDPOINT,
	imageStepBody,
	imageStepOutput,
	imageStepRefusal,
	maskBytes,
} from '../../../src/forge-workflows/image-nodes.js';
import { StepError } from '../../../src/forge-workflows/runner.js';

// The ladder may walk several rungs; this is the same ceiling the page waits.
const IMAGE_STEP_TIMEOUT_MS = 150_000;
const UPLOAD_TIMEOUT_MS = 30_000;
const DEFAULT_WAIT_S = 15;
const MAX_WAIT_S = 30 * 60;
// A step never waits forever: five "briefly unavailable" answers in a row (the
// same limit Generate 3D keeps), or twenty pacing waits, end it with a reason.
const MAX_BUSY = 5;
const MAX_PACED = 20;

function statedWait(data, res) {
	const s = Number(data?.retry_after ?? res?.headers?.get?.('retry-after'));
	return Math.min(MAX_WAIT_S, Number.isFinite(s) && s > 0 ? Math.ceil(s) : DEFAULT_WAIT_S);
}

async function uploadMask(ctx, dataUrl, fetchImpl) {
	const bytes = maskBytes(dataUrl);
	const { res, data } = await ctx.api.request('/api/forge-upload', {
		method: 'POST',
		body: { content_type: 'image/png', size_bytes: bytes.byteLength },
		signal: ctx.signal,
		timeoutMs: UPLOAD_TIMEOUT_MS,
	});
	if (!res.ok || !data?.upload_url || !data?.public_url) {
		throw new StepError('The painted mask could not be uploaded to three.ws storage. It is tried again when the workflow runs again.', { code: 'mask_upload_failed' });
	}
	let put;
	try {
		put = await fetchImpl(data.upload_url, {
			method: data.method || 'PUT',
			headers: data.headers || { 'content-type': 'image/png' },
			body: bytes,
			signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
		});
	} catch {
		put = null;
	}
	if (!put?.ok) throw new StepError('Storage refused the painted mask. Run the workflow again.', { code: 'mask_upload_failed' });
	return data.public_url;
}

/**
 * @param {object} deps
 * @param {typeof import('./server-executors.js').PendingStep} deps.PendingStep
 * @param {(res:Response, data:object, what:string) => Error} deps.errorFromResponse
 * @param {typeof fetch} [deps.fetchImpl] for the presigned mask PUT
 */
export function createServerImageExecutors({ PendingStep, errorFromResponse, fetchImpl = (...a) => globalThis.fetch(...a) }) {
	async function run(type, ctx) {
		const { params, inputs, api, signal, scratch, saveScratch, iter } = ctx;
		const now = ctx.now();
		const what = IMAGE_NODE_TYPES[type].label;
		if (scratch.retry_at && now < scratch.retry_at) {
			throw new PendingStep(scratch.wait_label || 'Waiting for its turn', { retryAt: scratch.retry_at });
		}
		let maskUrl;
		if (type === 'inpaint' && params.mask) {
			if (!scratch.mask_url) {
				scratch.mask_url = await uploadMask(ctx, params.mask, fetchImpl);
				await saveScratch(scratch);
			}
			maskUrl = scratch.mask_url;
		}
		const body = imageStepBody(type, params, inputs, { maskUrl });
		const { res, data } = await api.request(IMAGE_STEP_ENDPOINT, { method: 'POST', body, signal, timeoutMs: IMAGE_STEP_TIMEOUT_MS });
		if (res.ok) return imageStepOutput(type, data, { iter: iter ?? null });

		if (res.status === 429 && typeof data?.queued === 'boolean') {
			scratch.paced = (scratch.paced || 0) + 1;
			if (scratch.paced >= MAX_PACED) {
				throw new StepError(`${what} waited its turn ${MAX_PACED} times and the image engines are still pacing requests. Run the workflow again later.`, { code: 'busy' });
			}
			const wait = statedWait(data, res);
			scratch.retry_at = now + wait * 1000;
			scratch.wait_label = data.queued
				? `The free image engines are pacing requests. Tried again in about ${wait}s.`
				: `Grok is pacing requests. Tried again in about ${wait}s.`;
			await saveScratch(scratch);
			throw new PendingStep(scratch.wait_label, { retryAt: scratch.retry_at });
		}
		if (res.status === 429) {
			const mins = Math.max(1, Math.round(statedWait(data, res) / 60));
			throw new StepError(`Your image step allowance is used up, so ${what} was not run. It frees up in about ${mins} min; run the workflow again then.`, { code: 'allowance_reached' });
		}
		if (res.status === 503 && data?.error !== 'image_unavailable' && Number(data?.retry_after) > 0) {
			scratch.busy = (scratch.busy || 0) + 1;
			if (scratch.busy >= MAX_BUSY) {
				throw new StepError(`${what} was turned away ${MAX_BUSY} times because the image engines are busy. Run the workflow again in a few minutes.`, { code: 'busy' });
			}
			const wait = statedWait(data, res);
			scratch.retry_at = now + wait * 1000;
			scratch.wait_label = `${what} is briefly unavailable. Tried again in about ${wait}s.`;
			await saveScratch(scratch);
			throw new PendingStep(scratch.wait_label, { retryAt: scratch.retry_at });
		}
		throw imageStepRefusal(res, data) || errorFromResponse(res, data, what);
	}

	return Object.fromEntries(IMAGE_NODE_IDS.map((type) => [type, (ctx) => run(type, ctx)]));
}
