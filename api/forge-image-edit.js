/**
 * /api/forge-image-edit: one Grok image edit for a signed-in caller.
 *
 *   POST /api/forge-image-edit { instruction, image_urls: [1..5 https URLs], aspect_ratio? }
 *     → 200 { image_url, model }
 *     → 503 { error: 'image_edit_unavailable', retry: false }   Grok is not configured here
 *     → 429 { error: 'rate_limited', retry_after }               this account's edit allowance, or xAI pacing
 *     → 422 { error: 'content_refused' }                         xAI moderation declined the edit
 *     → 400 { error: 'invalid_input' }                           a missing instruction or a bad URL
 *
 * The instruction is applied to the source images by Grok Imagine
 * (editXaiImage in api/_lib/xai-image.js). With several sources the
 * instruction can name them <IMAGE_0>, <IMAGE_1> and so on. The result is
 * persisted to three.ws storage with the machine-readable "made by AI" mark
 * (api/_lib/ai-image-mark.js), because a URL xAI returns is short-lived.
 *
 * Shared piece: Forge Workflows' image nodes (api/forge-image.js) and other
 * Forge surfaces call this same edit path. Every source URL passes the SSRF
 * guard before it is handed to xAI, so a caller cannot make xAI fetch an
 * address on our own network through us.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits } from './_lib/rate-limit.js';
import { requireCreator } from './_lib/creator-account.js';
import { assertPublicHttpsUrl } from './_lib/ssrf.js';
import { XAI_IMAGE_EDIT_MAX_SOURCES, editXaiImage, xaiImageConfigured } from './_lib/xai-image.js';
import { looksLikeImageBytes, persistImageBytes } from './_lib/image-persist.js';

export const EDIT_INSTRUCTION_MAX = 1000;
const ASPECTS = new Set(['1:1', '3:4', '4:3', '9:16', '16:9', '2:3', '3:2']);

// xAI documents a per-second rate for Image 2.0 but no Retry-After header, so a
// pacing refusal is answered with a short fixed wait the page can count down.
export const XAI_PACING_RETRY_S = 10;

class EditInputError extends Error {
	constructor(message) {
		super(message);
		this.code = 'invalid_input';
	}
}

/** Read and check the request body. Throws EditInputError with a plain sentence. */
export async function parseEditBody(body) {
	const instruction = typeof body?.instruction === 'string' ? body.instruction.trim() : '';
	if (!instruction) throw new EditInputError('Describe the edit in "instruction".');
	if (instruction.length > EDIT_INSTRUCTION_MAX) throw new EditInputError(`Keep "instruction" under ${EDIT_INSTRUCTION_MAX} characters.`);
	const raw = body?.image_urls;
	if (!Array.isArray(raw) || raw.length < 1 || raw.length > XAI_IMAGE_EDIT_MAX_SOURCES) {
		throw new EditInputError(`"image_urls" takes 1 to ${XAI_IMAGE_EDIT_MAX_SOURCES} public https image links.`);
	}
	const imageUrls = [];
	for (const u of raw) {
		if (typeof u !== 'string' || u.length > 2048) throw new EditInputError('Every entry in "image_urls" must be a public https link.');
		try {
			imageUrls.push(await assertPublicHttpsUrl(u));
		} catch {
			throw new EditInputError('Every entry in "image_urls" must be a public https link.');
		}
	}
	let aspectRatio;
	if (body?.aspect_ratio != null) {
		aspectRatio = String(body.aspect_ratio);
		if (!ASPECTS.has(aspectRatio)) throw new EditInputError(`"aspect_ratio" must be one of ${[...ASPECTS].join(', ')}.`);
	}
	return { instruction, imageUrls, aspectRatio };
}

/**
 * Bytes Grok answered with, as a durable three.ws URL carrying the AI mark.
 * Grok can answer WebP; every reader downstream (the 3D lanes, the mark)
 * expects JPEG or PNG, so anything else is transcoded to PNG first.
 */
export async function persistGrokBytes(bytes) {
	let out = bytes;
	if (!looksLikeImageBytes(out)) {
		const { default: sharp } = await import('sharp');
		out = await sharp(out).png().toBuffer();
	}
	return { url: await persistImageBytes(out, { generated: true }), bytes: out };
}

/**
 * The HTTP answer for a failed Grok call (an XaiImageError). Grok without a
 * usable key reads as "not available here", never as the caller's fault.
 * @returns {{ status: number, body: object }}
 */
export function grokFailureAnswer(err, { unavailableCode, what }) {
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

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS' })) return;
	if (!method(req, res, ['POST'])) return;

	const who = await requireCreator(req, res, { action: 'edit an image' });
	if (!who) return;
	const userId = who.user?.id || 'platform';

	const body = await readJson(req, 16_000).catch(() => null);
	let input;
	try {
		input = await parseEditBody(body);
	} catch (err) {
		if (err instanceof EditInputError) return json(res, 400, { error: err.code, message: err.message });
		throw err;
	}

	if (!xaiImageConfigured()) {
		return json(res, 503, { error: 'image_edit_unavailable', retry: false, message: 'Image editing needs Grok, which is not available on three.ws right now.' });
	}

	const rl = await limits.forgeImageEdit(`user:${userId}`);
	if (!rl.success) return rateLimited(res, rl, 'Image edit limit reached. Try again shortly.');

	let out;
	try {
		out = await editXaiImage(input.instruction, input.imageUrls, {
			aspectRatio: input.aspectRatio,
			track: { userId: who.user?.id ?? null, tool: 'forge_image_edit' },
		});
	} catch (err) {
		const answer = grokFailureAnswer(err, { unavailableCode: 'image_edit_unavailable', what: 'Image editing' });
		if (answer.status === 429) res.setHeader('retry-after', String(XAI_PACING_RETRY_S));
		return json(res, answer.status, answer.body);
	}
	const { url } = await persistGrokBytes(out.bytes);
	return json(res, 200, { image_url: url, model: out.model });
});
