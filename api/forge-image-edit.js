/**
 * /api/forge-image-edit: one Grok image edit for a signed-in caller.
 *
 *   POST /api/forge-image-edit { instruction, image_urls: [1..5 https URLs], aspect_ratio? }
 *     → 200 { image_url, model }
 *     → 503 { error: 'image_edit_unavailable', retry: false }   no xAI key serves this caller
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
 * The edit runs on the caller's own saved xAI key (BYOK) or, for internal
 * accounts only, on the platform key (xaiKeyFor in api/_lib/xai-access.js):
 * no other account spends the platform key while Grok is tested in house.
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
import { xaiKeyFor, xaiCallKey } from './_lib/xai-access.js';
import { XAI_PACING_RETRY_S, grokFailureAnswer, persistGrokBytes } from './_lib/forge-image-steps.js';

export const EDIT_INSTRUCTION_MAX = 1000;
const ASPECTS = new Set(['1:1', '3:4', '4:3', '9:16', '16:9', '2:3', '3:2']);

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

	const grant = await xaiKeyFor(who.user?.id, { platformConfigured: xaiImageConfigured() });
	if (!grant) {
		return json(res, 503, {
			error: 'image_edit_unavailable',
			retry: false,
			message: 'Image editing runs on Grok. To use it, save your own xAI key under Provider keys at /dashboard/account.',
		});
	}

	const rl = await limits.forgeImageEdit(`user:${userId}`);
	if (!rl.success) return rateLimited(res, rl, 'Image edit limit reached. Try again shortly.');

	let out;
	try {
		out = await editXaiImage(input.instruction, input.imageUrls, {
			aspectRatio: input.aspectRatio,
			...xaiCallKey(grant),
			track: { userId: who.user?.id ?? null, tool: 'forge_image_edit' },
		});
	} catch (err) {
		const answer = grokFailureAnswer(err, { unavailableCode: 'image_edit_unavailable', what: 'Image editing', byok: grant.source === 'byok' });
		if (answer.status === 429) res.setHeader('retry-after', String(XAI_PACING_RETRY_S));
		return json(res, answer.status, answer.body);
	}
	const { url } = await persistGrokBytes(out.bytes);
	return json(res, 200, { image_url: url, model: out.model });
});
