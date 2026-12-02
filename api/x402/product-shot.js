// POST /api/x402/product-shot
//
// Product Shots, full render: $0.08 USDC per image (Solana first, Base also accepted).
// A scene is painted around the hero product from the three browser-rendered passes and
// the real product pixels are locked back in. SSIM inside the product mask is measured
// on the output and a render below 0.98 fails. The handler runs before settlement, so a
// failed or rejected render is never charged.
//
// Body: { prompt, beauty, depth, edges, seed?, steps?, copy_line?, source_sha256?, source_name? }
// Returns the master PNG (content credentialed), derived webp and jpeg, the measured
// fidelity and the verify URL. The free watermarked preview is POST /api/product-shot.

import { paidEndpoint } from '../_lib/x402-paid-endpoint.js';
import { readJson } from '../_lib/http.js';
import { buildBazaarSchema } from '../_lib/x402-spec.js';
import { withService } from '../_lib/x402/bazaar-helpers.js';
import { priceFor } from '../_lib/x402-prices.js';
import { PRICE_ATOMICS, fullShot, parseShotRequest, ShotError } from '../_lib/product-shot.js';

const ROUTE = '/api/x402/product-shot';
const BODY_LIMIT_BYTES = 30 * 1024 * 1024;

const DESCRIPTION =
	'three.ws Product Shots: pay $0.08 USDC per image to place a hero 3D product in a generated scene without ever redrawing it. ' +
	'Send the beauty, depth and edge passes rendered from your GLB and a prompt. The real product pixels are composited back ' +
	'through the mask and the output is rejected if SSIM inside the mask is below 0.98. Returns a full size PNG with a signed ' +
	'content credential naming the source asset, plus webp and jpeg exports.';

export const INPUT_SCHEMA = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	type: 'object',
	required: ['prompt', 'beauty', 'depth', 'edges'],
	properties: {
		prompt: { type: 'string', minLength: 3, maxLength: 600, description: 'The scene to paint around the product.' },
		beauty: { type: 'string', description: 'Base64 RGBA PNG of the product alone. Alpha is the mask.' },
		depth: { type: 'string', description: 'Base64 PNG scene depth, near is bright.' },
		edges: { type: 'string', description: 'Base64 PNG of the lit scene that edges are traced from.' },
		seed: { type: 'integer', minimum: 0, description: 'Reproducible seed. Random when omitted.' },
		steps: { type: 'integer', minimum: 10, maximum: 40, default: 28 },
		copy_line: { type: 'string', maxLength: 90, description: 'One caption line set in free space, never over the product.' },
		source_sha256: { type: 'string', description: 'sha256 of the source GLB, recorded in the content credential lineage.' },
		source_name: { type: 'string', maxLength: 120, description: 'Name of the source asset, recorded in the credential.' },
	},
};

export const OUTPUT_SCHEMA = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	type: 'object',
	required: ['image', 'fidelity', 'credential'],
	properties: {
		image: { type: 'object' },
		formats: { type: 'array', items: { type: 'object' } },
		fidelity: { type: 'object' },
		credential: { type: 'object' },
		seed: { type: 'integer' },
	},
};

export const BAZAAR = {
	description: DESCRIPTION,
	useCases: ['ecommerce product imagery', 'ad creative', 'catalog personalization'],
	input: {
		type: 'json',
		example: { prompt: 'a marble kitchen counter, morning light', beauty: '<base64 png>', depth: '<base64 png>', edges: '<base64 png>', seed: 7 },
		schema: INPUT_SCHEMA,
	},
	output: { type: 'json', example: { image: { mime: 'image/png', width: 1024, height: 1024 }, fidelity: { ssim: 1, threshold: 0.98 } } },
	schema: buildBazaarSchema({ method: 'POST', bodySchema: INPUT_SCHEMA, outputSchema: OUTPUT_SCHEMA }),
};

export default paidEndpoint({
	route: ROUTE,
	method: 'POST',
	priceAtomics: priceFor('product-shot', PRICE_ATOMICS),
	networks: ['solana', 'base'],
	description: DESCRIPTION,
	bazaar: BAZAAR,
	service: withService({ serviceName: 'three.ws Product Shots', tags: ['image', 'ecommerce', 'generative', 'provenance'] }),
	async handler({ req }) {
		let body;
		try {
			body = await readJson(req, BODY_LIMIT_BYTES);
		} catch (err) {
			throw Object.assign(new Error(err?.status === 413 ? 'The render passes are too large.' : 'Send a JSON body.'), {
				status: err?.status === 413 ? 413 : 400,
				code: 'invalid_request',
			});
		}
		try {
			return await fullShot(parseShotRequest(body, { tier: 'full' }));
		} catch (err) {
			if (err instanceof ShotError) throw Object.assign(new Error(err.message), { status: err.status, code: err.code });
			throw err;
		}
	},
});
