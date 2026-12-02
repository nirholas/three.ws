// Synthetic Data Studio REST API.
//
//   POST /api/synthetic { recipe, assets?, quote?: true }
//        quote:true   -> 200 { recipe, quote }  (free, nothing runs)
//        <= 24 images -> free preview tier: starts the render, 202 { job }
//        more         -> x402: 402 with the quoted USDC price (Solana first),
//                        the render starts after the payment verifies
//   GET  /api/synthetic?job=<id>   status, preview grid and download URLs
//   GET  /api/synthetic            the published prices and recipe limits
//
// The quote is always available before a job runs. Implementation shared with
// the generate_synthetic_dataset MCP tool: api/_lib/synthetic.js.

import { cors, error, json, method, rateLimited, readBody, wrap } from './_lib/http.js';
import { clientIp, limits } from './_lib/rate-limit.js';
import { paidEndpoint } from './_lib/x402-paid-endpoint.js';
import { buildBazaarSchema } from './_lib/x402-spec.js';
import { withService } from './_lib/x402/bazaar-helpers.js';
import { LIMITS, PRICING, SCENES } from '../src/synthetic/recipe.js';
import {
	parseRecipe,
	pollSyntheticJob,
	priceAtomicsFor,
	quoteFor,
	resolveAssets,
	startSyntheticJob,
	SyntheticError,
} from './_lib/synthetic.js';

const ROUTE = '/api/synthetic';
const MAX_BODY_BYTES = 256 * 1024;
const DESCRIPTION =
	'Render a labeled computer-vision dataset from a recipe: catalog or Forge models placed by physics under randomized pose, scale, color, lighting and camera, with exact instance and semantic masks, depth, normals and 2D and 3D boxes, written as COCO, YOLO and KITTI. Priced per 1,000 images in USDC on Solana.';

const INPUT_SCHEMA = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	type: 'object',
	required: ['recipe'],
	properties: {
		recipe: { type: 'object', description: 'A synthetic dataset recipe (see https://three.ws/docs/synthetic-data).' },
		assets: { type: 'object', additionalProperties: { type: 'string' }, description: 'GLB URL per Forge-prompt class name.' },
	},
};
const OUTPUT_SCHEMA = {
	$schema: 'https://json-schema.org/draft/2020-12/schema',
	type: 'object',
	properties: { job: { type: 'string' }, status: { type: 'string' }, poll: { type: 'string' } },
};
const BAZAAR = {
	description: DESCRIPTION,
	useCases: ['object detection training data', 'segmentation datasets', 'robotics perception'],
	input: { type: 'body', bodyType: 'json', example: { recipe: { classes: [{ name: 'crate', source: { type: 'catalog', id: 'plastic_crate_01' } }], images: 1000 } }, schema: INPUT_SCHEMA },
	output: { type: 'json', example: { job: 'a'.repeat(40), status: 'queued', poll: `/api/synthetic?job=${'a'.repeat(40)}` } },
	schema: buildBazaarSchema({ method: 'POST', bodyType: 'json', bodySchema: INPUT_SCHEMA, outputSchema: OUTPUT_SCHEMA }),
};

function fail(res, err) {
	if (err instanceof SyntheticError) {
		const body = { error: err.code, error_description: err.message };
		if (err.details) body.details = err.details;
		return json(res, err.status, body);
	}
	throw err;
}

async function readRequest(req) {
	const buf = req._syntheticBody ?? (await readBody(req, MAX_BODY_BYTES));
	req._syntheticBody = buf;
	let body;
	try {
		body = JSON.parse(buf.toString('utf8'));
	} catch {
		throw new SyntheticError(400, 'invalid_json', 'Send a JSON body.');
	}
	if (!body || typeof body !== 'object' || Array.isArray(body)) {
		throw new SyntheticError(400, 'invalid_json', 'Send a JSON object with a recipe.');
	}
	return body;
}

async function start(body) {
	const recipe = parseRecipe(body.recipe);
	const assets = await resolveAssets(recipe, body.assets);
	return startSyntheticJob(recipe, assets);
}

// One paid route per distinct price: the x402 challenge quotes a fixed amount.
const paidByPrice = new Map();
function paidFor(atomics) {
	let paid = paidByPrice.get(atomics);
	if (!paid) {
		paid = paidEndpoint({
			route: ROUTE,
			method: 'POST',
			priceAtomics: atomics,
			acceptThree: false,
			description: DESCRIPTION,
			bazaar: BAZAAR,
			service: withService({ serviceName: 'three.ws Synthetic Data Studio', tags: ['synthetic-data', 'computer-vision', '3d'] }),
			async handler({ req }) {
				try {
					return await start(await readRequest(req));
				} catch (err) {
					if (err instanceof SyntheticError) {
						return { error: err.code, error_description: err.message, ...(err.details ? { details: err.details } : {}) };
					}
					throw err;
				}
			},
		});
		paidByPrice.set(atomics, paid);
	}
	return paid;
}

export function catalogResponse() {
	return {
		ok: true,
		pricing: PRICING,
		limits: { max_images: LIMITS.maxImages, max_classes: LIMITS.maxClasses, photoreal_max_images: LIMITS.photorealMaxImages },
		scenes: SCENES,
		rail: 'solana',
		docs: 'https://three.ws/docs/synthetic-data',
	};
}

export default wrap(async (req, res) => {
	if (cors(req, res, { methods: 'GET,POST,OPTIONS', origins: '*' })) return;
	if (!method(req, res, ['GET', 'POST'])) return;

	if (req.method === 'GET') {
		const job = new URL(req.url, 'http://local').searchParams.get('job');
		if (!job) return json(res, 200, catalogResponse(), { 'cache-control': 'public, max-age=300' });
		const rate = await limits.mcp3dStatus(clientIp(req));
		if (!rate.success) return rateLimited(res, rate, 'too many status checks');
		try {
			return json(res, 200, await pollSyntheticJob(job), { 'cache-control': 'no-store' });
		} catch (err) {
			return fail(res, err);
		}
	}

	let body;
	let recipe;
	try {
		body = await readRequest(req);
		recipe = parseRecipe(body.recipe);
		if (body.quote === true) return json(res, 200, { recipe, quote: quoteFor(recipe) }, { 'cache-control': 'no-store' });
	} catch (err) {
		return fail(res, err);
	}

	const atomics = priceAtomicsFor(recipe);
	if (atomics) return paidFor(atomics)(req, res);

	const rate = await limits.syntheticPreviewIp(clientIp(req));
	if (!rate.success) return rateLimited(res, rate, 'too many free preview renders from this address, try again later or pay per job');
	try {
		const job = await start(body);
		return json(res, job.status === 'done' ? 200 : 202, { ...job, quote: quoteFor(recipe) }, { 'cache-control': 'no-store' });
	} catch (err) {
		return fail(res, err);
	}
});
