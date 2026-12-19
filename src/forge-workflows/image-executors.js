// Forge Workflows: what the Image nodes do in the browser.
//
// Each one is a single POST /api/forge-image (image-nodes.js builds the body
// and reads the answer). Inpaint first uploads its painted mask through
// /api/forge-upload, once per mask, so the endpoint reads it like any image.
// Waits and allowance refusals go through the page's shared refusal copy, so a
// paced image engine counts down and retries once on its own, exactly as
// Generate 3D does.

import {
	IMAGE_NODE_IDS,
	IMAGE_NODE_TYPES,
	IMAGE_STEP_ENDPOINT,
	RUNNING_LABEL,
	imageStepBody,
	imageStepOutput,
	imageStepRefusal,
	maskBytes,
} from './image-nodes.js';

/**
 * @param {object} deps
 * @param {(url:string, opts:object) => Promise<{res:Response, data:object}>} deps.request  the page's JSON client
 * @param {(res:Response, data:object, what:string) => Error} deps.errorFromResponse      the page's refusal copy
 * @param {(file:File, opts:{signal?:AbortSignal}) => Promise<{url:string}>} deps.uploadImage
 * @param {() => boolean} [deps.isSignedOut]  true once the page knows nobody is signed in
 */
export function createImageExecutors({ request, errorFromResponse, uploadImage, isSignedOut = () => false }) {
	const uploadedMasks = new Map();

	async function maskUrl(dataUrl, signal) {
		const known = uploadedMasks.get(dataUrl);
		if (known) return known;
		const file = new File([maskBytes(dataUrl)], 'inpaint-mask.png', { type: 'image/png' });
		const { url } = await uploadImage(file, { signal });
		uploadedMasks.set(dataUrl, url);
		return url;
	}

	async function run(type, { params, inputs, signal, progress, iter }) {
		// Every image step needs an account; a page that already knows the visitor
		// is signed out shows the sign-in action without a request it knows fails.
		if (isSignedOut()) throw errorFromResponse({ status: 401, ok: false, headers: new Headers() }, {}, IMAGE_NODE_TYPES[type].label);
		let mask;
		if (type === 'inpaint' && params.mask) {
			progress({ label: 'Uploading the mask', pct: null });
			mask = await maskUrl(params.mask, signal);
		}
		const body = imageStepBody(type, params, inputs, { maskUrl: mask });
		progress({ label: RUNNING_LABEL[type], pct: null });
		const { res, data } = await request(IMAGE_STEP_ENDPOINT, { method: 'POST', body, signal });
		if (!res.ok) throw imageStepRefusal(res, data) || errorFromResponse(res, data, IMAGE_NODE_TYPES[type].label);
		return imageStepOutput(type, data, { iter });
	}

	return Object.fromEntries(IMAGE_NODE_IDS.map((type) => [type, (ctx) => run(type, ctx)]));
}
