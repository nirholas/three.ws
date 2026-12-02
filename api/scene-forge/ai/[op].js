/**
 * Scene Forge AI proxy (OpenAI-compatible), for three-live only.
 *
 *   POST /api/scene-forge/ai/chat/completions     → chat.completion
 *   POST /api/scene-forge/ai/images/generations   → { data: [{ b64_json }] }
 *
 * Callers: the three-live worker (Bearer SCENE_FORGE_AI_KEY, its
 * THREE_LIVE_AI_KEY) for three_live_from_image and three_live_bake_textures,
 * and the <three-live> element on /scene-forge (same-origin, per-IP limits)
 * for editScene and compileFromImage. Anything else gets a 403. Errors use the
 * OpenAI error envelope, which three-live surfaces verbatim.
 */

import { cors, json, method, readJson, wrap, setRateLimitHeaders } from '../../_lib/http.js';
import { env } from '../../_lib/env.js';
import { limits, clientIp } from '../../_lib/rate-limit.js';
import { getSessionUser } from '../../_lib/auth.js';
import { SceneForgeError } from '../../_lib/scene-forge/worker.js';
import { chatCompletion, generateImage, sameSiteOrigin, workerKeyOk } from '../../_lib/scene-forge/ai-proxy.js';

const OPS = new Set(['chat', 'images']);

function fail(res, status, code, message, headers = {}) {
	return json(res, status, { error: { message, type: code, code } }, headers);
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'POST,OPTIONS', credentials: true, origins: [env.APP_ORIGIN] })) return;
	if (!method(req, res, ['POST'])) return;
	const op = new URL(req.url, 'http://x').searchParams.get('op');
	if (!OPS.has(op)) return fail(res, 404, 'not_found', 'Use /chat/completions or /images/generations.');

	const fromWorker = workerKeyOk(req.headers.authorization);
	if (!fromWorker && !sameSiteOrigin(req, { appOrigin: env.APP_ORIGIN })) {
		return fail(res, 403, 'forbidden', 'This endpoint serves three.ws Scene Forge only.');
	}

	if (!fromWorker) {
		const rl = op === 'images' ? await limits.sceneAiImageIp(clientIp(req)) : await limits.sceneAiChatIp(clientIp(req));
		if (!rl.success) {
			setRateLimitHeaders(res, rl);
			return fail(res, 429, 'rate_limited', 'Too many AI edits from this address. Try again in a few minutes.');
		}
	}
	const global = await limits.sceneAiGlobal();
	if (!global.success) {
		setRateLimitHeaders(res, global);
		return fail(res, 429, 'rate_limited', 'Scene Forge AI is at capacity. Try again shortly.');
	}

	const body = await readJson(req, 16_000_000).catch(() => null);
	if (!body || typeof body !== 'object') return fail(res, 400, 'invalid_request', 'Send a JSON body.');
	if (op === 'chat' && body.stream === true) {
		return fail(res, 400, 'invalid_request', 'Streaming is not supported here; send stream:false.');
	}

	const user = fromWorker ? null : await getSessionUser(req).catch(() => null);
	try {
		const out = op === 'chat' ? await chatCompletion(body, { track: { userId: user?.id ?? null } }) : await generateImage(body);
		return json(res, 200, out, { 'cache-control': 'no-store' });
	} catch (err) {
		if (err instanceof SceneForgeError) return fail(res, err.status, err.code, err.message);
		console.error('[scene-forge-ai] request failed:', err?.message);
		return fail(res, 500, 'internal_error', 'The AI proxy failed on this request. Try again.');
	}
});
