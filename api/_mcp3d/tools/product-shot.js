// product_shot: place a hero 3D product in a generated scene without redrawing it.
//
// Same code path as POST /api/x402/product-shot (api/_lib/product-shot.js). The
// caller supplies the three passes rendered from the GLB (beauty RGBA, depth,
// edges): the product pixels in the result are the beauty render bit for bit, and
// the call fails when SSIM inside the product mask is below 0.98. The result
// carries a signed content credential naming the source asset.

import { fullShot, parseShotRequest, ShotError } from '../../_lib/product-shot.js';
import { limits } from '../../_lib/rate-limit.js';

function toolError(message, code, extra = {}) {
	return {
		content: [{ type: 'text', text: message }],
		structuredContent: { error: true, code, message, ...extra },
		isError: true,
	};
}

// Every call runs the product-shot GPU worker, and OAuth callers run studio
// tools operator-funded, so the call draws on the same per-principal and
// platform-wide generation buckets as the REST preview and the studio's other
// GPU tools before the worker is reached.
async function rationed(limiter, key) {
	const rl = await limiter(key);
	if (rl.success) return;
	const retryAfter = Math.max(1, Math.ceil(((rl.reset || Date.now()) - Date.now()) / 1000));
	throw new ShotError(429, 'rate_limited', `Product shot rate limit reached. Retry in ${retryAfter} s.`, { retry_after: retryAfter });
}

export async function productShotHandler(args = {}, auth = {}) {
	try {
		const parsed = parseShotRequest(args, { tier: 'full' });
		await rationed(limits.mcp3dGenerate, auth?.userId || auth?.rateKey || 'anon');
		await rationed(() => limits.mcp3dGenerateGlobal(), 'global');
		const result = await fullShot(parsed);
		const { image, formats, ...meta } = result;
		const verify = result.credential.issued ? ` Verify: ${result.credential.verify_url}` : '';
		return {
			content: [
				{
					type: 'text',
					text:
						`Product shot ready: ${image.width}x${image.height} PNG, seed ${result.seed}, ` +
						`product fidelity SSIM ${result.fidelity.ssim} (threshold ${result.fidelity.threshold}).${verify}`,
				},
				{ type: 'image', data: image.b64, mimeType: image.mime },
			],
			structuredContent: {
				...meta,
				image: { mime: image.mime, width: image.width, height: image.height, sha256: image.sha256 },
				formats: formats.map((f) => ({ format: f.format, mime: f.mime, width: f.width, height: f.height })),
			},
		};
	} catch (err) {
		if (err instanceof ShotError) return toolError(err.message, err.code, err.extra);
		throw err;
	}
}

export const toolDefs = [
	{
		name: 'product_shot',
		title: 'Place a 3D product in a generated scene, product pixels untouched',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
		description:
			'Use this to make a product image where the real product must not change: ecommerce listings, ad creative, catalog ' +
			'personalization. Send three PNG passes rendered from the product GLB with the same camera and size (multiples of 8, ' +
			'long side 512 to 1344): beauty (RGBA, product alone, alpha is the mask), depth (scene depth, near is bright) and ' +
			'edges (the lit scene on flat grey). A scene is painted from the prompt and the real beauty pixels are composited back ' +
			'through the mask, so the product is never redrawn. The call fails, and is not charged, when SSIM inside the mask is ' +
			'below 0.98. Returns a full size PNG with a signed content credential (verify at /api/provenance?hash=) whose lineage ' +
			'names the source GLB. $0.08 USDC per image. Render the passes with the studio at https://three.ws/product-shots. ' +
			'Docs: https://three.ws/docs/product-shots',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			required: ['prompt', 'beauty', 'depth', 'edges'],
			properties: {
				prompt: { type: 'string', minLength: 3, maxLength: 600, description: 'The scene to paint around the product.' },
				beauty: { type: 'string', description: 'Base64 RGBA PNG of the product alone. Alpha is the mask.' },
				depth: { type: 'string', description: 'Base64 PNG scene depth, near is bright.' },
				edges: { type: 'string', description: 'Base64 PNG of the lit scene that edges are traced from.' },
				seed: { type: 'integer', minimum: 0, description: 'Reproducible seed. Random when omitted.' },
				steps: { type: 'integer', minimum: 10, maximum: 40, default: 28 },
				copy_line: { type: 'string', maxLength: 90, description: 'One caption line set in free space, never over the product.' },
				source_sha256: { type: 'string', description: 'sha256 of the source GLB, recorded in the credential lineage.' },
				source_name: { type: 'string', maxLength: 120, description: 'Name of the source asset, recorded in the credential.' },
			},
		},
		handler: productShotHandler,
	},
];

export default { toolDefs };
