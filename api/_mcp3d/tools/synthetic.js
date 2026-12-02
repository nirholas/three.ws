// generate_synthetic_dataset: a labeled computer-vision dataset from a recipe
// (MCP tool). Same code path as POST/GET /api/synthetic (api/_lib/synthetic.js).
//
// The quote always comes first and is free. A render of up to 24 images is the
// free preview tier and runs at once; a bigger render is paid per 1,000 images
// over x402 on the REST route, so the tool returns the quote and that route
// instead of starting an unpaid job. A finished job returns COCO, YOLO and KITTI
// in one zip, the report and a preview grid. Renders take minutes: the tool
// waits up to `wait_seconds`, then returns the running job to poll with `job`.

import { clientIp, limits } from '../../_lib/rate-limit.js';
import {
	parseRecipe,
	pollSyntheticJob,
	quoteFor,
	resolveAssets,
	startSyntheticJob,
	SyntheticError,
} from '../../_lib/synthetic.js';

const POLL_MS = 4_000;
const DEFAULT_WAIT_S = 30;
const MAX_WAIT_S = 50;

function toolError(message, code, extra) {
	return {
		content: [{ type: 'text', text: message }],
		structuredContent: { error: true, code, message, ...extra },
		isError: true,
	};
}

function quoteText(quote) {
	const parts = [`${quote.images} images`, quote.free ? 'free preview tier' : `${quote.total_usdc} USDC on Solana`];
	if (quote.photoreal_usdc) parts.push(`includes ${quote.photoreal_usdc} USDC photoreal transfer`);
	if (quote.minimum_applied && !quote.free) parts.push('minimum charge applied');
	return `Quote: ${parts.join(', ')}.`;
}

function jobText(job) {
	if (job.status === 'done') {
		const s = job.summary || {};
		const hist = s.class_histogram ? Object.entries(s.class_histogram).map(([k, v]) => `${k} ${v}`).join(', ') : null;
		return [
			`Dataset ready: ${s.images} images, ${s.annotations} annotations${hist ? ` (${hist})` : ''}.`,
			job.files?.zip && `Download (COCO, YOLO, KITTI, masks, depth, normals): ${job.files.zip}`,
			job.files?.report && `Report (seed, recipe hash, per-image label stats): ${job.files.report}`,
			job.files?.preview_grid && `Preview grid: ${job.files.preview_grid}`,
		]
			.filter(Boolean)
			.join('\n');
	}
	return `Rendering: ${job.stage_label} (${job.images_done}/${job.images} images). Call generate_synthetic_dataset again with job="${job.job}" in a minute for the files.`;
}

export function createSyntheticHandler({
	resolve = resolveAssets,
	start = startSyntheticJob,
	poll = pollSyntheticJob,
	sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
	pollMs = POLL_MS,
} = {}) {
	return async function handler(args = {}, _auth, req) {
		try {
			if (args.job) {
				const job = await poll(args.job);
				return { content: [{ type: 'text', text: jobText(job) }], structuredContent: job };
			}
			const recipe = parseRecipe(args.recipe);
			const quote = quoteFor(recipe);
			if (args.quote_only) {
				return { content: [{ type: 'text', text: quoteText(quote) }], structuredContent: { quote, recipe } };
			}
			if (!quote.free) {
				const text = `${quoteText(quote)} Renders above ${quote.free_preview_images} images are paid per 1,000 images over x402: POST the same recipe to https://three.ws/api/synthetic and settle the 402 challenge (Solana USDC first).`;
				return {
					content: [{ type: 'text', text }],
					structuredContent: { quote, requires_payment: true, pay_url: 'https://three.ws/api/synthetic' },
				};
			}
			if (req) {
				const rate = await limits.syntheticPreviewIp(clientIp(req));
				if (!rate.success) return toolError('Too many free preview renders from this caller this hour. Try again later.', 'rate_limited');
			}
			const assets = await resolve(recipe, args.assets);
			let job = await start(recipe, assets);
			const deadline = Date.now() + Math.min(MAX_WAIT_S, Math.max(0, Number(args.wait_seconds ?? DEFAULT_WAIT_S) || 0)) * 1000;
			while ((job.status === 'queued' || job.status === 'running') && Date.now() + pollMs < deadline) {
				await sleep(pollMs);
				job = await poll(job.job);
			}
			if (job.status === 'error') return toolError(job.error || 'The render failed. Try again.', 'render_failed');
			return {
				content: [{ type: 'text', text: `${quoteText(quote)}\n${jobText(job)}` }],
				structuredContent: { quote, ...job },
			};
		} catch (err) {
			if (err instanceof SyntheticError) return toolError(err.message, err.code, err.details);
			throw err;
		}
	};
}

export const toolDefs = [
	{
		name: 'generate_synthetic_dataset',
		title: 'Generate a labeled synthetic computer-vision dataset',
		annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
		description:
			'Use this when a vision model needs training or test data: object detection, instance segmentation, depth or pose. ' +
			'Give a recipe (classes from the asset catalog, a Forge GLB or any public GLB; scene tabletop, warehouse, indoor, aerial or studio; ' +
			'randomization of pose, scale, color, lighting, clutter and camera; image count and resolution) and get COCO, YOLO and KITTI ' +
			'with exact instance and semantic masks, depth and normals, 2D and 3D boxes and a report. Labels come from the rendered scene, never from an ' +
			'image model. Always returns a quote first: set quote_only to price a recipe without running it. Up to 24 images is a free preview; larger ' +
			'renders are $20 per 1,000 images (photoreal transfer adds $100 per 1,000), settled over x402 on Solana at POST /api/synthetic. ' +
			'Renders take minutes: the tool waits up to wait_seconds, otherwise returns a job; call again with job to collect the files. ' +
			'Docs: https://three.ws/docs/synthetic-data',
		inputSchema: {
			type: 'object',
			additionalProperties: false,
			properties: {
				recipe: { type: 'object', description: 'The dataset recipe: { classes: [{ name, source: { type: "catalog", id } | { type: "forge", prompt } | { type: "glb", url } }], scene, images, resolution, randomize, sensor, formats, seed }.' },
				assets: { type: 'object', additionalProperties: { type: 'string' }, description: 'GLB URL per Forge-prompt class name, from text_to_3d.' },
				quote_only: { type: 'boolean', default: false, description: 'Return the validated recipe and its price without rendering.' },
				job: { type: 'string', description: 'A job id a previous call returned; polls it instead of starting a render.' },
				wait_seconds: { type: 'number', minimum: 0, maximum: MAX_WAIT_S, default: DEFAULT_WAIT_S, description: 'How long to wait for the render before returning the running job.' },
			},
		},
		handler: createSyntheticHandler(),
	},
];

export default { toolDefs };
