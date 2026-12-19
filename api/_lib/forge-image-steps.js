// The 2D image steps behind Forge Workflows' Image nodes (api/forge-image.js).
//
//   generate  a prompt to a picture: the reference ladder (textToImage in
//             api/_mcp3d/text-to-image.js), called exactly as Forge calls it, or
//             Grok Imagine when the caller asks for Grok and it is configured
//   edit      an instruction applied to one image (Grok edit)
//   guided    a guide image's style or pose applied to a prompt, optionally to a
//             subject image (Grok edit with both images)
//   inpaint   Grok edits the whole image, then only the painted region of that
//             edit is blended back over the original with a feather that stays
//             inside the mask, so every pixel outside the mask is untouched
//   upscale   a Lanczos resize plus an unsharp mask on the server, labelled
//             "Resize (not AI)". An AI super-resolution model was measured on
//             CPU and does not fit the production host (docs/forge-workflows.md,
//             "Image steps"); this step says what it is rather than overclaiming
//
// Every image a model drew carries the machine-readable AI mark
// (ai-image-mark.js). A resize keeps the mark when its input had one and adds
// none to a person's own photo.

import { textToImage } from '../_mcp3d/text-to-image.js';
import { isProviderRefusal } from './ai-image-lanes.js';
import { hasAiMark } from './ai-image-mark.js';
import { isInlineImageRef, looksLikeImageBytes, persistImageBytes } from './image-persist.js';
import { importImageFromUrl, ImageImportError } from './forge-image-import.js';
import { assertPublicHttpsUrl } from './ssrf.js';
import { editXaiImage, generateXaiImage } from './xai-image.js';
import { xaiCallKey } from './xai-access.js';

export const IMAGE_STEP_OPS = Object.freeze(['generate', 'edit', 'inpaint', 'upscale', 'guided']);
export const GROK_OPS = new Set(['edit', 'inpaint', 'guided']);
export const IMAGE_STEP_ASPECTS = Object.freeze(['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3']);
export const PROMPT_MAX = 1000;
export const UPSCALE_MAX_EDGE = 4096;
const MAX_SEED = 2_147_483_647;
// Decoding guard for anything a caller points us at: 40 megapixels is a
// 6300 px square, well past any photo the page accepts.
const MAX_INPUT_PIXELS = 40_000_000;

// xAI documents a per-second rate for Image 2.0 but no Retry-After header, so a
// pacing refusal is answered with a short fixed wait the page can count down.
export const XAI_PACING_RETRY_S = 10;

export const ENGINE_LABELS = Object.freeze({
	ladder: 'Free image engines',
	grok: 'Grok Imagine',
	resize: 'Resize (not AI)',
});

/** A refusal the handler answers as-is: an HTTP status, a machine code and a sentence. */
export class ImageStepError extends Error {
	constructor(status, code, message, extra = {}) {
		super(message);
		this.status = status;
		this.code = code;
		this.extra = extra;
	}
}

const invalid = (message) => new ImageStepError(400, 'invalid_input', message);

async function publicUrl(raw, field) {
	if (raw == null || raw === '') return null;
	if (typeof raw !== 'string' || raw.length > 2048) throw invalid(`"${field}" must be a public https link to an image.`);
	try {
		return await assertPublicHttpsUrl(raw);
	} catch {
		throw invalid(`"${field}" must be a public https link to an image.`);
	}
}

/**
 * Read and check one image-step request. Throws ImageStepError (invalid_input)
 * with a sentence that names the field.
 */
export async function parseImageStep(body) {
	const op = typeof body?.op === 'string' ? body.op : '';
	if (!IMAGE_STEP_OPS.includes(op)) throw invalid(`"op" must be one of ${IMAGE_STEP_OPS.join(', ')}.`);
	const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
	if (prompt.length > PROMPT_MAX) throw invalid(`Keep "prompt" under ${PROMPT_MAX} characters.`);
	const provider = body?.provider == null ? 'auto' : String(body.provider);
	if (provider !== 'auto' && provider !== 'grok') throw invalid('"provider" must be auto or grok.');
	let aspectRatio = '1:1';
	if (body?.aspect_ratio != null) {
		aspectRatio = String(body.aspect_ratio);
		if (!IMAGE_STEP_ASPECTS.includes(aspectRatio)) throw invalid(`"aspect_ratio" must be one of ${IMAGE_STEP_ASPECTS.join(', ')}.`);
	}
	let seed;
	if (body?.seed != null) {
		if (!Number.isInteger(body.seed) || body.seed < 0 || body.seed > MAX_SEED) throw invalid(`"seed" must be a whole number from 0 to ${MAX_SEED}.`);
		seed = body.seed;
	}
	let scale = 2;
	if (body?.scale != null) {
		if (body.scale !== 2 && body.scale !== 4) throw invalid('"scale" must be 2 or 4.');
		scale = body.scale;
	}
	const imageUrl = await publicUrl(body?.image_url, 'image_url');
	const maskUrl = await publicUrl(body?.mask_url, 'mask_url');
	const guideUrl = await publicUrl(body?.guide_url, 'guide_url');

	if (op !== 'upscale' && !prompt) throw invalid('Write a "prompt" for this step.');
	if ((op === 'edit' || op === 'inpaint' || op === 'upscale') && !imageUrl) throw invalid(`"${op}" needs "image_url".`);
	if (op === 'inpaint' && !maskUrl) throw invalid('"inpaint" needs "mask_url": a PNG with the area to change painted white.');
	if (op === 'guided' && !guideUrl) throw invalid('"guided" needs "guide_url": the image whose style or pose to follow.');
	return { op, prompt, provider, aspectRatio, seed, scale, imageUrl, maskUrl, guideUrl };
}

/** Whether this step asks for Grok, so the caller's xAI key has to be decided first. */
export function stepUsesGrok(input) {
	return GROK_OPS.has(input.op) || (input.op === 'generate' && input.provider === 'grok');
}

/**
 * Whether this step can run for this caller, before any allowance is spent.
 * `grant` is the caller's xAI key from xaiKeyFor (api/_lib/xai-access.js):
 * their own saved key, or the platform key for internal accounts, else null.
 */
export function imageStepAvailability(input, grant = null) {
	if (GROK_OPS.has(input.op) && !grant) {
		const name = { edit: 'Edit image', inpaint: 'Inpaint', guided: 'Guided image' }[input.op];
		return {
			ok: false,
			error: new ImageStepError(
				503,
				'image_unavailable',
				`${name} runs on Grok. To use it, save your own xAI key under Provider keys at /dashboard/account. Text to image and Upscale work without one.`,
				{ retry: false, needs: 'grok' },
			),
		};
	}
	return { ok: true };
}

// ── Bytes in and out ────────────────────────────────────────────────────────

/** The bytes behind an image reference: a data URI, or a public link fetched through the SSRF guard. */
export async function loadImageBytes(url) {
	if (isInlineImageRef(url)) {
		const comma = url.indexOf(',');
		return Buffer.from(url.slice(comma + 1), 'base64');
	}
	try {
		const got = await importImageFromUrl(url);
		return Buffer.from(got.bytes.buffer, got.bytes.byteOffset, got.bytes.byteLength);
	} catch (err) {
		if (err instanceof ImageImportError) throw new ImageStepError(422, 'image_unreadable', `Could not read the image at that link: ${err.message}`);
		throw err;
	}
}

async function sharpOf(bytes) {
	const { default: sharp } = await import('sharp');
	return sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' });
}

const unreadable = (message) => new ImageStepError(422, 'image_unreadable', message);

/**
 * Refuse an image the caller supplied that cannot be worked on, as the caller's
 * input (422) rather than a server failure: past the decode guard, or damaged
 * or cut off. The size comes from the header; a small decode proves the rest.
 */
async function assertDecodable(bytes) {
	let meta;
	try {
		meta = await (await sharpOf(bytes)).metadata();
	} catch {
		throw unreadable('That image could not be decoded. Upload it as a PNG, JPEG or WebP.');
	}
	if ((meta.width || 0) * (meta.height || 0) > MAX_INPUT_PIXELS) {
		throw unreadable(`That image is ${meta.width} by ${meta.height} px, too large to work on here (the most is 40 megapixels). Resize it and try again.`);
	}
	try {
		await (await sharpOf(bytes)).resize(64, 64, { fit: 'inside' }).raw().toBuffer();
	} catch {
		throw unreadable('That image could not be decoded: the file is damaged or incomplete. Upload it again.');
	}
}

/** A caller-supplied image (the step's input or its mask), read and checked before any work. */
async function loadInputImage(url) {
	const bytes = await loadImageBytes(url);
	await assertDecodable(bytes);
	return bytes;
}

async function dimensions(bytes) {
	const meta = await (await sharpOf(bytes)).metadata();
	const turned = meta.orientation >= 5;
	return { width: (turned ? meta.height : meta.width) ?? null, height: (turned ? meta.width : meta.height) ?? null };
}

/**
 * Bytes Grok answered with, as a durable three.ws URL carrying the AI mark.
 * Grok can answer WebP; every reader downstream (the 3D lanes, the mark)
 * expects JPEG or PNG, so anything else is transcoded to PNG first.
 */
export async function persistGrokBytes(bytes) {
	let out = bytes;
	if (!looksLikeImageBytes(out)) out = await (await sharpOf(out)).png().toBuffer();
	return { url: await persistImageBytes(out, { generated: true }), bytes: out };
}

/**
 * The HTTP answer for a failed Grok call (an XaiImageError). The platform key
 * failing reads as "not available here", never as the caller's fault; the
 * caller's own saved key (byok) being refused is theirs to fix, so it says so.
 * @returns {{ status: number, body: object }}
 */
export function grokFailureAnswer(err, { unavailableCode, what, byok = false }) {
	if (byok && err?.kind === 'auth') {
		return {
			status: 422,
			body: {
				error: 'xai_key_refused',
				retry: false,
				message: 'xAI refused your saved xAI key. Check or replace it under Provider keys at /dashboard/account.',
			},
		};
	}
	switch (err?.kind) {
		case 'no_key':
		case 'auth':
			return { status: 503, body: { error: unavailableCode, retry: false, message: `${what} needs Grok, which is not available on three.ws right now.` } };
		case 'rate_limited':
			return { status: 429, body: { error: 'rate_limited', queued: false, retry_after: XAI_PACING_RETRY_S, message: 'Grok is pacing requests. Try again in a few seconds.' } };
		case 'refused':
			return { status: 422, body: { error: 'content_refused', message: 'Grok declined this request under its content rules. Change the wording and try again.' } };
		case 'bad_request':
			return { status: 400, body: { error: 'invalid_input', message: 'Grok needs an instruction and at least one image.' } };
		default:
			return { status: 502, body: { error: 'image_failed', message: `${what} did not finish. Try again.` } };
	}
}

function grokError(err, what, byok = false) {
	if (!err || typeof err.kind !== 'string') return err;
	const { status, body } = grokFailureAnswer(err, { unavailableCode: 'image_unavailable', what, byok });
	const { error: code, message, ...extra } = body;
	return new ImageStepError(status, code, message, extra);
}

// ── Inpaint composite ───────────────────────────────────────────────────────

/** Feather width in pixels for an image of this size: about 0.4% of the short edge, at least 2. */
export function featherSigma(width, height) {
	return Math.max(2, Math.round(Math.min(width, height) / 256));
}

const emptyMask = () => invalid('The mask is empty. Paint the area you want to change, then run again.');

/** Refuse a mask with nothing painted on it, at the mask's own size (cheap, before any paid call). */
export async function assertMaskPainted(maskBytes) {
	const grey = await (await sharpOf(maskBytes)).flatten({ background: '#000000' }).greyscale().raw().toBuffer();
	for (let i = 0; i < grey.length; i++) if (grey[i] >= 128) return;
	throw emptyMask();
}

/**
 * Blend the edited image over the original only where the mask is painted.
 * The mask is white (or any light value) where the image may change. Its edge
 * is feathered inward only: blend weight is exactly 0 everywhere the mask is
 * dark, so those pixels come out byte-identical to the decoded original.
 * Pure image work. Returns a PNG, so nothing is lost to re-encoding.
 * @returns {Promise<{ png: Buffer, width: number, height: number, maskedPixels: number }>}
 */
export async function inpaintComposite(originalBytes, editedBytes, maskBytes) {
	const base = await (await sharpOf(originalBytes)).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const { width, height } = base.info;
	const edit = await (await sharpOf(editedBytes)).rotate().resize(width, height, { fit: 'fill', kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer();
	const maskGrey = await (await sharpOf(maskBytes))
		.flatten({ background: '#000000' })
		.resize(width, height, { fit: 'fill', kernel: 'nearest' })
		.greyscale()
		.raw()
		.toBuffer();

	const n = width * height;
	const inside = Buffer.alloc(n);
	let maskedPixels = 0;
	for (let i = 0; i < n; i++) {
		if (maskGrey[i] >= 128) {
			inside[i] = 255;
			maskedPixels++;
		}
	}
	if (!maskedPixels) throw emptyMask();

	const { default: sharp } = await import('sharp');
	const soft = await sharp(inside, { raw: { width, height, channels: 1 } })
		.blur(featherSigma(width, height))
		// libvips hands a blurred one-band image back as sRGB: keep one band.
		.extractChannel(0)
		.raw()
		.toBuffer();

	const out = Buffer.alloc(n * 4);
	for (let i = 0; i < n; i++) {
		// Inward feather: the blurred mask is ~128 on the painted edge and 255 deep
		// inside, so (2*soft - 255) runs 0 -> 255 across the inner half of the blur.
		const a = inside[i] ? Math.max(0, Math.min(255, 2 * soft[i] - 255)) : 0;
		const o = i * 4;
		for (let c = 0; c < 4; c++) {
			out[o + c] = a === 0 ? base.data[o + c] : ((base.data[o + c] * (255 - a) + edit[o + c] * a + 127) / 255) | 0;
		}
	}
	const png = await sharp(out, { raw: { width, height, channels: 4 } }).png({ compressionLevel: 9 }).toBuffer();
	return { png, width, height, maskedPixels };
}

// ── Resize ──────────────────────────────────────────────────────────────────

/**
 * A 2x or 4x Lanczos resize with a light unsharp mask, oriented upright.
 * Opaque images come back as high-quality JPEG, images with transparency as PNG.
 * @returns {Promise<{ bytes: Buffer, width: number, height: number }>}
 */
export async function resizeUpscale(bytes, scale) {
	const src = await dimensions(bytes);
	const width = src.width * scale;
	const height = src.height * scale;
	if (Math.max(width, height) > UPSCALE_MAX_EDGE) {
		throw invalid(`At ${scale}x this image would be ${width} by ${height} px. The most Upscale makes is ${UPSCALE_MAX_EDGE} px on the long edge, so pick 2x or start from a smaller image.`);
	}
	const meta = await (await sharpOf(bytes)).metadata();
	let pipe = (await sharpOf(bytes)).rotate().resize(width, height, { kernel: 'lanczos3', fit: 'fill' }).sharpen({ sigma: scale === 4 ? 1.2 : 0.8 });
	pipe = meta.hasAlpha ? pipe.png({ compressionLevel: 9 }) : pipe.jpeg({ quality: 92, chromaSubsampling: '4:4:4' });
	return { bytes: await pipe.toBuffer(), width, height };
}

// ── The steps ───────────────────────────────────────────────────────────────

function ladderError(err) {
	if (err?.code === 'rate_limited' && Number(err.retryAfter) > 0) {
		return new ImageStepError(429, 'rate_limited', 'The free image engines are pacing requests. This step waits its turn.', {
			queued: true,
			retry_after: Math.ceil(Number(err.retryAfter)),
		});
	}
	if (err?.code === 'safety_blocked' || isProviderRefusal(err)) {
		return new ImageStepError(422, 'content_refused', 'The image engine declined this prompt under its content rules. Change the wording and try again.');
	}
	if (err?.code === 'unconfigured') {
		return new ImageStepError(503, 'image_unavailable', 'No image engine is configured on this deployment.', { retry: false });
	}
	return new ImageStepError(503, 'provider_busy', 'The free image engines could not draw this right now. Try again shortly.', { retry_after: 30 });
}

async function fromLadder(input) {
	let served;
	try {
		served = await textToImage(input.prompt, { aspectRatio: input.aspectRatio, seed: input.seed });
	} catch (err) {
		throw ladderError(err);
	}
	const url = served?.imageUrl;
	if (!url) throw new ImageStepError(502, 'image_failed', 'The image engine returned no image. Try again.');
	// A durable link is the contract: the next step (Generate 3D, an edit) hands
	// it to a worker or to xAI, neither of which can read an inline image.
	if (isInlineImageRef(url)) {
		throw new ImageStepError(503, 'storage_unavailable', 'The image was drawn but could not be stored right now. Try again shortly.', { retry_after: 60 });
	}
	const bytes = await loadImageBytes(url);
	// Every rung but the paid backstop persists through image-persist with the
	// mark; a provider URL that lacks it is copied to our storage with it.
	const imageUrl = hasAiMark(bytes) && url.includes('/cdn/') ? url : await persistImageBytes(bytes, { generated: true });
	return { image_url: imageUrl, engine: 'ladder', model: served.model || null, ...(await dimensions(bytes)) };
}

async function fromGrokGenerate(input, track, key) {
	let out;
	try {
		out = await generateXaiImage(input.prompt, { aspectRatio: input.aspectRatio, track, ...key });
	} catch (err) {
		throw grokError(err, 'Text to image', Boolean(key?.apiKey));
	}
	const { url, bytes } = await persistGrokBytes(out.bytes);
	return { image_url: url, engine: 'grok', model: out.model, ...(await dimensions(bytes)) };
}

async function grokEdit(prompt, sources, input, track, what, key) {
	try {
		return await editXaiImage(prompt, sources, { aspectRatio: input.op === 'guided' ? input.aspectRatio : undefined, track, ...key });
	} catch (err) {
		throw grokError(err, what, Boolean(key?.apiKey));
	}
}

/** The guided-image instruction for Grok, naming the images in the order they are sent. */
export function guidedInstruction(prompt, hasSubject) {
	return hasSubject
		? `Redraw the subject of <IMAGE_0> following the style and pose of <IMAGE_1>. ${prompt}`
		: `Make a new image that follows the style and pose of this reference image. ${prompt}`;
}

/** The inpaint instruction for Grok. Only the painted region of its answer is kept. */
export function inpaintInstruction(prompt) {
	return `${prompt}. Keep the camera, framing, lighting and everything else in the image the same.`;
}

/**
 * Run one checked step. Resolves the response body; throws ImageStepError.
 * @param {ReturnType<typeof parseImageStep> extends Promise<infer T> ? T : never} input
 * @param {{ userId?: string|null, grant?: { source: 'byok', apiKey: string } | { source: 'platform' } | null }} [who]
 *   grant: the caller's xAI key from xaiKeyFor; without one no step reaches Grok.
 */
export async function runImageStep(input, { userId = null, grant = null } = {}) {
	const track = { userId, tool: 'forge_workflow_image' };
	const key = xaiCallKey(grant);
	let result;
	if (input.op === 'generate') {
		if (input.provider === 'grok' && grant) result = await fromGrokGenerate(input, track, key);
		else {
			result = await fromLadder(input);
			if (input.provider === 'grok') {
				result.notice = 'Grok draws only with your own xAI key here (Provider keys at /dashboard/account), so the free image engines drew this.';
			}
		}
	} else if (input.op === 'edit') {
		const out = await grokEdit(input.prompt, [input.imageUrl], input, track, 'Edit image', key);
		const { url, bytes } = await persistGrokBytes(out.bytes);
		result = { image_url: url, engine: 'grok', model: out.model, ...(await dimensions(bytes)) };
	} else if (input.op === 'guided') {
		const sources = input.imageUrl ? [input.imageUrl, input.guideUrl] : [input.guideUrl];
		const out = await grokEdit(guidedInstruction(input.prompt, Boolean(input.imageUrl)), sources, input, track, 'Guided image', key);
		const { url, bytes } = await persistGrokBytes(out.bytes);
		result = { image_url: url, engine: 'grok', model: out.model, ...(await dimensions(bytes)) };
	} else if (input.op === 'inpaint') {
		// Original and mask first: an empty mask or an unreadable image is refused
		// before a paid edit is spent on it.
		const [original, mask] = await Promise.all([loadInputImage(input.imageUrl), loadInputImage(input.maskUrl)]);
		await assertMaskPainted(mask);
		const out = await grokEdit(inpaintInstruction(input.prompt), [input.imageUrl], input, track, 'Inpaint', key);
		const composite = await inpaintComposite(original, out.bytes, mask);
		const url = await persistImageBytes(composite.png, { generated: true });
		result = { image_url: url, engine: 'grok', model: out.model, width: composite.width, height: composite.height };
	} else {
		const original = await loadInputImage(input.imageUrl);
		const up = await resizeUpscale(original, input.scale);
		const url = await persistImageBytes(up.bytes, { generated: hasAiMark(original) });
		result = { image_url: url, engine: 'resize', model: 'lanczos3+unsharp', width: up.width, height: up.height, scale: input.scale };
	}
	if (isInlineImageRef(result.image_url)) {
		throw new ImageStepError(503, 'storage_unavailable', 'The image was made but could not be stored right now. Try again shortly.', { retry_after: 60 });
	}
	return { ...result, engine_label: ENGINE_LABELS[result.engine] };
}
