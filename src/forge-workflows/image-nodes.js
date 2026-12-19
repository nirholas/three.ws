// Forge Workflows: the Image nodes (Text to image, Edit image, Inpaint,
// Upscale, Guided image), so a graph can make and tune its own reference
// picture before Generate 3D turns it into a model.
//
// Pure data plus pure request and result mapping, shared by the page
// (image-executors.js) and the headless runner
// (api/_lib/workflow-runner/image-steps.js). Every node calls one endpoint,
// POST /api/forge-image (api/forge-image.js), with the signed-in caller's own
// allowance. Edit, Inpaint and Guided need Grok, which runs on the caller's own
// saved xAI key or, while Grok is tested in house, on the platform key for
// internal accounts. The catalog's `grok_image` flag is replaced by the
// caller's own answer (catalogForCaller), so preflight blocks these steps (and
// the palette marks them Offline) for a caller Grok cannot serve, before
// anything is spent.

import { StepError } from './runner.js';
import { MASK_DATA_RE, MASK_MAX_CHARS } from './graph.js';

export const IMAGE_STEP_ENDPOINT = '/api/forge-image';

const ASPECT_OPTIONS = [
	{ value: '1:1', label: 'Square (1:1)' },
	{ value: '4:3', label: 'Landscape (4:3)' },
	{ value: '3:4', label: 'Portrait (3:4)' },
	{ value: '16:9', label: 'Wide (16:9)' },
	{ value: '9:16', label: 'Tall (9:16)' },
];

const PROVIDER_OPTIONS = [
	{ value: 'auto', label: 'Free image engines' },
	{ value: 'grok', label: 'Grok Imagine' },
];

export const GROK_TOOL = 'grok_image';
const GROK_UNAVAILABLE =
	'this step runs on Grok with your own xAI key. Save one under Provider keys at /dashboard/account, or remove this step and link the next step to the image before it.';

/**
 * The catalog as one caller sees it: the public `grok_image` flag says whether
 * three.ws has a key, not whether that key serves this caller, so it is
 * replaced by the caller's own answer (GET /api/forge-image?access=1 on the
 * page, xaiKeyFor in the headless runner). A missing catalog or an unknown
 * answer leaves the catalog as it was.
 */
export function catalogForCaller(catalog, grokAvailable) {
	if (!catalog || typeof catalog !== 'object' || typeof grokAvailable !== 'boolean') return catalog;
	const tools = catalog.tools && typeof catalog.tools === 'object' ? catalog.tools : {};
	const current = tools[GROK_TOOL] || { label: 'Grok image editing' };
	return { ...catalog, tools: { ...tools, [GROK_TOOL]: { ...current, available: grokAvailable } } };
}

const image = (id = 'image', label = 'Image', optional = false) => ({ id, type: 'image', label, ...(optional ? { optional } : {}) });
const text = (label) => ({ id: 'prompt', type: 'text', label });
const IMAGE_OUT = [{ id: 'image', type: 'image', label: 'Image' }];
const aspectLabel = (v) => ASPECT_OPTIONS.find((o) => o.value === v)?.label || v;

export const IMAGE_NODE_TYPES = {
	textToImage: {
		label: 'Text to image',
		category: 'image',
		blurb: 'Draws a reference picture from a prompt, on the free image engines or on Grok. Wire it into Generate 3D (From: Photo) to see and tune the picture before the model is built.',
		inputs: [text('Prompt')],
		outputs: IMAGE_OUT,
		params: [
			{ id: 'aspect', label: 'Shape', kind: 'select', default: '1:1', options: ASPECT_OPTIONS },
			{ id: 'provider', label: 'Engine', kind: 'select', default: 'auto', options: PROVIDER_OPTIONS, hint: 'Grok draws with your own xAI key, saved under Provider keys at /dashboard/account; otherwise the free engines draw the picture and the card says so.' },
			{ id: 'seed', label: 'Seed', kind: 'number', default: 0, min: 0, max: 2147483647, step: 1, hint: '0 lets the engine pick. A fixed seed redraws a close match on the engines that take one.' },
		],
		summary(params) {
			return `${params.provider === 'grok' ? 'Grok Imagine' : 'Free engines'} · ${aspectLabel(params.aspect)}`;
		},
	},

	editImage: {
		label: 'Edit image',
		category: 'image',
		tool: GROK_TOOL,
		unavailableReason: GROK_UNAVAILABLE,
		blurb: 'Applies an instruction to an image with Grok, such as "make the cap brushed steel" or "remove the background clutter". Needs Grok.',
		inputs: [image(), text('Instruction')],
		outputs: IMAGE_OUT,
		params: [],
		summary() {
			return 'Grok edit';
		},
	},

	inpaint: {
		label: 'Inpaint',
		category: 'image',
		tool: GROK_TOOL,
		unavailableReason: GROK_UNAVAILABLE,
		blurb: 'Paint over part of an image in the inspector and describe what goes there. Only the painted area changes; every other pixel stays exactly as it was. Needs Grok.',
		inputs: [image(), text('What goes there')],
		outputs: IMAGE_OUT,
		params: [{ id: 'mask', label: 'Mask', kind: 'mask', default: '', hint: 'Paint the area to change. Only that area is replaced.' }],
		validate(node) {
			return node.params.mask ? [] : ['paint the area to change (select this step, then use Mask in the inspector).'];
		},
		summary(params) {
			return params.mask ? 'Mask painted' : 'No mask yet';
		},
	},

	upscale: {
		label: 'Upscale',
		category: 'image',
		blurb: 'Enlarges an image 2x or 4x with a Lanczos resize and light sharpening, up to 4096 px on the long edge. A resize, not an AI upscaler: it adds no detail that was not there.',
		inputs: [image()],
		outputs: IMAGE_OUT,
		params: [
			{
				id: 'scale',
				label: 'Scale',
				kind: 'select',
				default: 2,
				options: [
					{ value: 2, label: '2x' },
					{ value: 4, label: '4x' },
				],
			},
		],
		summary(params) {
			return `Resize (not AI) · ${params.scale}x`;
		},
	},

	guidedImage: {
		label: 'Guided image',
		category: 'image',
		tool: GROK_TOOL,
		unavailableReason: GROK_UNAVAILABLE,
		blurb: 'Makes a new image in the style or pose of a guide image. Connect a Subject too and Grok redraws that subject to match the guide. Needs Grok.',
		inputs: [image('guide', 'Guide'), image('image', 'Subject', true), text('Prompt')],
		outputs: IMAGE_OUT,
		params: [{ id: 'aspect', label: 'Shape', kind: 'select', default: '1:1', options: ASPECT_OPTIONS }],
		summary(params) {
			return `Grok · ${aspectLabel(params.aspect)}`;
		},
	},
};

export const IMAGE_NODE_IDS = Object.freeze(Object.keys(IMAGE_NODE_TYPES));
export const IMAGE_PALETTE_GROUP = Object.freeze({ id: 'image', label: 'Image', types: IMAGE_NODE_IDS });

const OP = { textToImage: 'generate', editImage: 'edit', inpaint: 'inpaint', upscale: 'upscale', guidedImage: 'guided' };
const FILE_BASE = { textToImage: 'text-to-image', editImage: 'edited-image', inpaint: 'inpainted-image', upscale: 'upscaled-image', guidedImage: 'guided-image' };
export const RUNNING_LABEL = {
	textToImage: 'Drawing the picture',
	editImage: 'Grok is editing the image',
	inpaint: 'Grok is painting the masked area',
	upscale: 'Resizing',
	guidedImage: 'Grok is drawing from the guide',
};

function promptOf(inputs) {
	return typeof inputs?.prompt === 'string' ? inputs.prompt.trim().slice(0, 1000) : '';
}

function imageUrlOf(img, what) {
	const url = img?.url;
	if (typeof url !== 'string' || !/^https:\/\//i.test(url)) {
		throw new StepError(`No image arrived ${what}. Run the step before it, or connect an image.`, { code: 'no_input' });
	}
	return url;
}

/**
 * The POST /api/forge-image body for one step. Throws a StepError the card
 * shows when an input is missing.
 * @param {string} type   a key of IMAGE_NODE_TYPES
 * @param {object} params the node's params
 * @param {object} inputs what arrived on its ports
 * @param {{ maskUrl?: string }} [extra] the uploaded mask, for Inpaint
 */
export function imageStepBody(type, params, inputs, { maskUrl } = {}) {
	const body = { op: OP[type] };
	const prompt = promptOf(inputs);
	if (type !== 'upscale' && !prompt) throw new StepError('The prompt is empty. Connect a Text prompt with something in it.', { code: 'no_input' });
	if (prompt) body.prompt = prompt;
	if (type === 'textToImage') {
		body.aspect_ratio = params.aspect || '1:1';
		body.provider = params.provider === 'grok' ? 'grok' : 'auto';
		const seed = Number(params.seed);
		if (Number.isInteger(seed) && seed > 0) body.seed = seed;
	} else if (type === 'editImage') {
		body.image_url = imageUrlOf(inputs.image, 'to edit');
	} else if (type === 'inpaint') {
		body.image_url = imageUrlOf(inputs.image, 'to paint on');
		if (!maskUrl) throw new StepError('Paint the area to change first: select this step and use Mask in the inspector.', { code: 'no_input' });
		body.mask_url = maskUrl;
	} else if (type === 'upscale') {
		body.image_url = imageUrlOf(inputs.image, 'to upscale');
		body.scale = Number(params.scale) === 4 ? 4 : 2;
	} else if (type === 'guidedImage') {
		body.guide_url = imageUrlOf(inputs.guide, 'as the guide');
		if (inputs.image) body.image_url = imageUrlOf(inputs.image, 'as the subject');
		body.aspect_ratio = params.aspect || '1:1';
	}
	return body;
}

function extensionOf(url) {
	const m = /\.(png|jpe?g|webp)(?:[?#]|$)/i.exec(url || '');
	return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'png';
}

/**
 * What a finished step passes on and shows. The image output has the same
 * shape the Image (upload) node gives, so Generate 3D builds the same request
 * from either.
 */
export function imageStepOutput(type, data, { iter = null } = {}) {
	const url = data.image_url;
	const filename = `${FILE_BASE[type]}${iter != null ? `-${iter + 1}` : ''}.${extensionOf(url)}`;
	const img = { url, name: filename };
	const size = data.width && data.height ? `${data.width} × ${data.height}` : '';
	const engine = data.engine_label || '';
	return {
		outputs: { image: img },
		result: {
			image: { ...img, width: data.width || null, height: data.height || null },
			stats: [size, engine].filter(Boolean).join(' · '),
			note: typeof data.notice === 'string' ? data.notice : '',
			links: [{ label: 'Download image', href: url, download: filename }],
		},
	};
}

/**
 * The refusals only image steps answer, worded for the card. Anything else
 * (sign-in, waits, allowance) goes through the caller's shared mapping.
 * @returns {StepError|null}
 */
export function imageStepRefusal(res, data) {
	const code = typeof data?.error === 'string' ? data.error : '';
	const message = typeof data?.message === 'string' && data.message.length <= 300 && !/https?:\/\//i.test(data.message) ? data.message : '';
	if (code === 'image_unavailable') {
		return new StepError(message || 'This step runs on Grok with your own xAI key. Save one under Provider keys at /dashboard/account. Text to image and Upscale work without one.', { code });
	}
	if (code === 'xai_key_refused') {
		return new StepError(message || 'xAI refused your saved xAI key. Check or replace it under Provider keys at /dashboard/account.', { code });
	}
	if (code === 'content_refused') return new StepError(message || 'The image engine declined this prompt. Change the wording and run again.', { code });
	if (code === 'image_unreadable') return new StepError(message || 'The image from the step before could not be read. Run that step again.', { code });
	if (code === 'invalid_input') return new StepError(message || 'This step was refused as invalid. Check its inputs.', { code });
	return null;
}

/** A painted mask as PNG bytes. Throws when the stored value is not one. */
export function maskBytes(dataUrl) {
	if (typeof dataUrl !== 'string' || !MASK_DATA_RE.test(dataUrl) || dataUrl.length > MASK_MAX_CHARS) {
		throw new StepError('The painted mask could not be read. Clear it and paint again.', { code: 'bad_mask' });
	}
	const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
	if (typeof atob === 'function') return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
	return new Uint8Array(Buffer.from(b64, 'base64'));
}
