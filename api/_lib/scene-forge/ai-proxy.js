// Scene Forge AI proxy: the OpenAI-compatible endpoints three-live talks to.
//
// Google's three-live speaks two OpenAI wire formats and nothing else:
//   POST <endpoint>        chat completions  {messages, temperature, stream:false, model?}
//   POST <imageEndpoint>   images            {prompt, n:1, size, response_format:'b64_json', model?}
// Two callers use them:
//   - the worker's three_live_from_image and three_live_bake_textures tools,
//     authenticated with Bearer SCENE_FORGE_AI_KEY (the worker's THREE_LIVE_AI_KEY);
//   - the <three-live> element on /scene-forge (editScene, compileFromImage),
//     which posts same-origin with the page's ai-endpoint attribute.
//
// Neither holds a provider key. Text turns run on the CAD writer ladder (free
// NIM and OpenRouter rungs, then the general chain), turns that carry images on
// the vision chain, and image requests on the text-to-image ladder, so every
// call lands on the same metered, cooled, credit-first lanes the rest of the
// platform uses. The caller's `model` is ignored: the ladder picks the model and
// the reply names the one that answered.

import { randomUUID, timingSafeEqual } from 'node:crypto';
import { writeCad } from '../cad/writer.js';
import { describeImage } from '../vision.js';
import { isInlineImageRef } from '../image-persist.js';
import { fetchSafePublicUrlPinned } from '../ssrf-guard.js';
import { getObjectBuffer, keyFromPublicUrl } from '../r2.js';
import { textToImage } from '../../_mcp3d/text-to-image.js';
import { SceneForgeError } from './worker.js';

// Large enough for three-live's longest turn (a guide-sized system prompt, a
// full scene script and the repair transcript), small enough that the proxy is
// not a bulk-text pipe.
export const MAX_TRANSCRIPT_CHARS = 240_000;
export const MAX_MESSAGES = 40;
export const MAX_IMAGES = 6;
const MAX_IMAGE_B64_CHARS = Math.ceil((12 * 1024 * 1024 * 4) / 3);
const MAX_IMAGE_PROMPT = 4_000;
const CHAT_MAX_TOKENS = 6_000;
// three-live's chat client gives up after 120 s; finish inside it.
const CHAT_BUDGET_MS = 110_000;
const IMAGE_BUDGET_MS = 100_000;
const DATA_IMAGE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;

/** True when `header` carries the worker's shared AI key. */
export function workerKeyOk(header, env = process.env) {
	const want = env.SCENE_FORGE_AI_KEY || '';
	const m = /^Bearer\s+(.+)$/i.exec(String(header || ''));
	if (!want || !m) return false;
	const got = Buffer.from(m[1].trim());
	const exp = Buffer.from(want);
	return got.length === exp.length && timingSafeEqual(got, exp);
}

/**
 * True when the request comes from a three.ws page: the browser's Origin must be
 * the site itself (APP_ORIGIN, or the host serving this request), or localhost
 * outside production. Other allow-listed partner origins do not get the proxy.
 */
export function sameSiteOrigin(req, { appOrigin, production = process.env.NODE_ENV === 'production' } = {}) {
	const origin = req.headers?.origin;
	if (!origin || origin === 'null') return false;
	if (appOrigin && origin === appOrigin) return true;
	const host = req.headers?.['x-forwarded-host'] || req.headers?.host;
	if (host && (origin === `https://${host}` || (!production && origin === `http://${host}`))) return true;
	return !production && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function textOf(content) {
	if (typeof content === 'string') return content;
	if (!Array.isArray(content)) return '';
	return content
		.filter((p) => p && (p.type === 'text' || p.type === 'input_text') && typeof p.text === 'string')
		.map((p) => p.text)
		.join('\n');
}

function imagesOf(content) {
	if (!Array.isArray(content)) return [];
	return content
		.filter((p) => p && (p.type === 'image_url' || p.type === 'input_image'))
		.map((p) => (typeof p.image_url === 'string' ? p.image_url : p.image_url?.url))
		.filter((u) => typeof u === 'string' && u);
}

/**
 * Flatten an OpenAI messages array into the { system, user, images } a single
 * completion takes. System turns join into the system prompt; every other turn
 * becomes a labelled block of one transcript, so a multi-turn repair loop keeps
 * its history; images keep their order across turns.
 */
export function flattenMessages(messages) {
	if (!Array.isArray(messages) || !messages.length) throw new SceneForgeError('invalid_request', 'messages must be a non-empty array.', 400);
	if (messages.length > MAX_MESSAGES) throw new SceneForgeError('invalid_request', `At most ${MAX_MESSAGES} messages per request.`, 400);
	const system = [];
	const turns = [];
	const images = [];
	for (const m of messages) {
		const role = String(m?.role || '');
		const text = textOf(m?.content).trim();
		if (role === 'system' || role === 'developer') {
			if (text) system.push(text);
			continue;
		}
		if (role !== 'user' && role !== 'assistant') continue;
		images.push(...imagesOf(m.content));
		if (text) turns.push({ role, text });
	}
	if (!turns.length) throw new SceneForgeError('invalid_request', 'messages carry no user text.', 400);
	if (images.length > MAX_IMAGES) throw new SceneForgeError('invalid_request', `At most ${MAX_IMAGES} images per request.`, 400);
	const user =
		turns.length === 1
			? turns[0].text
			: `${turns.map((t) => `[${t.role === 'assistant' ? 'Your earlier reply' : 'User'}]\n${t.text}`).join('\n\n')}\n\nReply to the last User message.`;
	const out = { system: system.join('\n\n'), user, images };
	if (out.system.length + out.user.length > MAX_TRANSCRIPT_CHARS) {
		throw new SceneForgeError('too_large', `The conversation is longer than ${MAX_TRANSCRIPT_CHARS.toLocaleString('en-US')} characters.`, 413);
	}
	return out;
}

/** Resolve one image reference to inline base64 the vision chain can send. */
// Fetched image bytes are forwarded to the vision and image models, so the
// fetch pins the address it validated: an unpinned fetch resolves the name a
// second time, and a rebinding DNS answer could point that connect inward.
export async function inlineImage(ref, { fetchImpl = fetchSafePublicUrlPinned } = {}) {
	const m = DATA_IMAGE.exec(ref);
	if (m) {
		const b64 = m[2].replace(/\s+/g, '');
		if (b64.length > MAX_IMAGE_B64_CHARS) throw new SceneForgeError('too_large', 'An image is larger than 12 MB.', 413);
		return { imageBase64: b64, mimeType: m[1].toLowerCase().replace('image/jpg', 'image/jpeg') };
	}
	if (!/^https:\/\//i.test(ref)) throw new SceneForgeError('invalid_request', 'Images must be data:image base64 URIs or https URLs.', 400);
	let res;
	try {
		res = await fetchImpl(ref, { signal: AbortSignal.timeout(15_000) }, { maxBytes: 12 * 1024 * 1024 });
	} catch (err) {
		throw new SceneForgeError('invalid_request', `Could not fetch an image: ${String(err?.message || err).slice(0, 200)}`, 400);
	}
	if (!res.ok) throw new SceneForgeError('invalid_request', `An image URL answered HTTP ${res.status}.`, 400);
	const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
	if (!type.startsWith('image/')) throw new SceneForgeError('invalid_request', 'An image URL did not return an image.', 400);
	return { imageBase64: Buffer.from(await res.arrayBuffer()).toString('base64'), mimeType: type };
}

function completionBody({ content, model, usage }) {
	return {
		id: `chatcmpl-${randomUUID()}`,
		object: 'chat.completion',
		created: Math.floor(Date.now() / 1000),
		model: model || 'three-ws-scene-forge',
		choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
		usage: {
			prompt_tokens: usage?.input ?? 0,
			completion_tokens: usage?.output ?? 0,
			total_tokens: (usage?.input ?? 0) + (usage?.output ?? 0),
		},
	};
}

/**
 * Answer one chat-completions request. Returns the OpenAI response body.
 * Turns with images go to the vision chain; text-only turns to the writer ladder.
 */
export async function chatCompletion(body, { track = {}, writeImpl = writeCad, visionImpl = describeImage, inlineImpl = inlineImage } = {}) {
	const { system, user, images } = flattenMessages(body?.messages);
	if (images.length) {
		const [first, ...rest] = await Promise.all(images.map((ref) => inlineImpl(ref)));
		let out;
		try {
			out = await visionImpl({
				prompt: user,
				system: system || null,
				imageBase64: first.imageBase64,
				mimeType: first.mimeType,
				extraImages: rest,
				keyless: true,
				maxTokens: CHAT_MAX_TOKENS,
				timeoutMs: 90_000,
				deadlineMs: CHAT_BUDGET_MS,
				track: { tool: 'scene-forge-ai', ...track },
			});
		} catch (err) {
			throw new SceneForgeError('ai_unavailable', 'No vision model could answer right now. Try again in a moment.', 503, err?.message);
		}
		if (!out?.text) throw new SceneForgeError('ai_unavailable', 'The vision model returned no answer.', 503);
		return completionBody({ content: out.text, model: out.model, usage: out.usage });
	}
	let out;
	try {
		out = await writeImpl({ system, user, deadline: Date.now() + CHAT_BUDGET_MS, track, tool: 'scene-forge-ai', maxTokens: CHAT_MAX_TOKENS });
	} catch (err) {
		if (err?.status === 429) throw new SceneForgeError('rate_limited', 'The model ladder is rate limited. Try again shortly.', 429);
		throw new SceneForgeError('ai_unavailable', 'No model could answer right now. Try again in a moment.', 503, err?.message);
	}
	if (!out?.text) throw new SceneForgeError('ai_unavailable', 'The model returned no answer.', 503);
	return completionBody({ content: out.text, model: out.model });
}

/**
 * The base64 bytes of an image the image ladder returned. The ladder persists
 * what it makes and returns our own /cdn/<key> URL, so those are read straight
 * from the bucket: fetching our own URL back over the public internet is a
 * wasted round trip, and the guarded fetch refuses a local run's http origin.
 */
export async function imageBytes(imageUrl, { fetchImpl = fetchSafePublicUrlPinned, keyOf = keyFromPublicUrl, readStored = getObjectBuffer } = {}) {
	if (isInlineImageRef(imageUrl)) {
		const m = DATA_IMAGE.exec(imageUrl);
		if (!m) throw new SceneForgeError('ai_unavailable', 'The image model returned an unreadable image.', 503);
		return m[2].replace(/\s+/g, '');
	}
	const key = keyOf(imageUrl);
	if (key) return (await readStored(key)).toString('base64');
	const res = await fetchImpl(imageUrl, { signal: AbortSignal.timeout(20_000) }, { maxBytes: 16 * 1024 * 1024 });
	if (!res.ok) throw new SceneForgeError('ai_unavailable', `The generated image could not be read (HTTP ${res.status}).`, 503);
	return Buffer.from(await res.arrayBuffer()).toString('base64');
}

/**
 * Answer one images/generations request with a single b64_json image (the only
 * response_format three-live accepts). Returns the OpenAI response body.
 */
export async function generateImage(body, { imageImpl = textToImage, bytesImpl = imageBytes } = {}) {
	const prompt = String(body?.prompt ?? '').trim();
	if (!prompt) throw new SceneForgeError('invalid_request', 'prompt is required.', 400);
	if (prompt.length > MAX_IMAGE_PROMPT) throw new SceneForgeError('too_large', `prompt is at most ${MAX_IMAGE_PROMPT} characters.`, 413);
	const size = String(body?.size || '1024x1024');
	const [w, h] = size.split('x').map(Number);
	const aspectRatio = w && h && w !== h ? (w > h ? '16:9' : '9:16') : '1:1';
	let out;
	try {
		out = await imageImpl(prompt, { aspectRatio, budgetMs: IMAGE_BUDGET_MS });
	} catch (err) {
		if (err?.code === 'safety_blocked') throw new SceneForgeError('safety_blocked', 'The image model declined this prompt.', 422);
		if (err?.code === 'rate_limited') throw new SceneForgeError('rate_limited', 'The image models are busy. Try again shortly.', 429);
		throw new SceneForgeError('ai_unavailable', 'No image model could answer right now. Try again in a moment.', 503, err?.message);
	}
	if (!out?.imageUrl) throw new SceneForgeError('ai_unavailable', 'The image model returned no image.', 503);
	const b64 = await bytesImpl(out.imageUrl);
	return {
		created: Math.floor(Date.now() / 1000),
		data: [{ b64_json: b64, revised_prompt: prompt }],
		model: out.model || null,
	};
}
