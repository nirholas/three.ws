/**
 * Product Shots, free preview. POST /api/product-shot
 *
 * Body: { prompt, beauty, depth, edges, seed?, copy_line?, source_sha256?, source_name? }
 *   beauty, depth and edges are base64 PNGs rendered in the browser from the hero GLB.
 *
 * Returns a small watermarked JPEG with the measured product fidelity and no content
 * credential. The paid, full size render with a signed credential is
 * POST /api/x402/product-shot. GET returns the lane description and price.
 */

import { cors, json, method, readJson, wrap, rateLimited } from './_lib/http.js';
import { limits, clientIp } from './_lib/rate-limit.js';
import {
	PRICE_ATOMICS,
	PREVIEW_MAX_SIDE,
	parseShotRequest,
	previewShot,
	shotErrorBody,
	ShotError,
	workerConfigured,
} from './_lib/product-shot.js';

const BODY_LIMIT_BYTES = 30 * 1024 * 1024;

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	if (req.method === 'GET') {
		return json(res, 200, {
			service: 'product-shot',
			available: workerConfigured(),
			preview: { free: true, max_side: PREVIEW_MAX_SIDE, watermarked: true, credential: false },
			full: { path: '/api/x402/product-shot', price_atomics: PRICE_ATOMICS, asset: 'USDC', networks: ['solana', 'base'], credential: true },
		});
	}

	const ip = clientIp(req);
	const rl = await limits.mcp3dGenerate(ip);
	if (!rl.success) return rateLimited(res, rl, 'Preview limit reached. Try again shortly.', { limit: 'tool_hourly' });

	let body;
	try {
		body = await readJson(req, BODY_LIMIT_BYTES);
	} catch (err) {
		if (err?.status === 413) return json(res, 413, { error: 'too_large', message: 'The render passes are too large.' });
		return json(res, 400, { error: 'invalid_request', message: 'Send a JSON body.' });
	}

	try {
		const parsed = parseShotRequest(body, { tier: 'preview' });
		const global = await limits.mcp3dGenerateGlobal();
		if (!global.success) return rateLimited(res, global);
		return json(res, 200, await previewShot(parsed));
	} catch (err) {
		if (err instanceof ShotError) return json(res, err.status, shotErrorBody(err));
		throw err;
	}
});
