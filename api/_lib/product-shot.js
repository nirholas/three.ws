// Product Shots: request validation, the GPU worker client, and delivery.
//
// The browser renders three passes of the hero GLB (beauty RGBA, depth, edges).
// The worker paints the surroundings and locks the real product pixels back in,
// failing the request when SSIM inside the product mask drops below 0.98.
//
//   preview   free, rate limited. Fewer steps, long side 512, watermarked JPEG,
//             no content credential.
//   full      paid (x402) or MCP. Full size master PNG plus derived share
//             formats, and a signed content credential for the master PNG that
//             names the source asset in its lineage.

import { randomInt } from 'node:crypto';
import sharp from 'sharp';
import { autoCredentialForBytes } from './auto-provenance.js';
import { sha256Hex } from './provenance-3d.js';

export const PRICE_ATOMICS = '80000'; // $0.08 USDC per image
export const PREVIEW_MAX_SIDE = 512;
export const PREVIEW_STEPS = 12;
export const FULL_STEPS = 28;
export const MAX_PASS_B64 = 9_000_000;
export const MAX_COPY_CHARS = 90;
const WORKER_TIMEOUT_MS = 280_000;
const HEX64 = /^[0-9a-f]{64}$/;

export class ShotError extends Error {
	constructor(status, code, message, extra = {}) {
		super(message);
		this.status = status;
		this.code = code;
		this.extra = extra;
	}
}

function pngBase64(value, field) {
	if (typeof value !== 'string' || !value) throw new ShotError(400, 'invalid_request', `${field} is required: a base64 PNG.`);
	const raw = value.startsWith('data:') ? value.slice(value.indexOf(',') + 1) : value;
	if (raw.length > MAX_PASS_B64) throw new ShotError(413, 'too_large', `${field} is larger than ${Math.round(MAX_PASS_B64 / 1e6)} MB.`);
	if (!/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw new ShotError(400, 'invalid_request', `${field} is not valid base64.`);
	const bytes = Buffer.from(raw, 'base64');
	if (bytes.length < 8 || bytes.readUInt32BE(0) !== 0x89504e47) throw new ShotError(400, 'invalid_request', `${field} must be a PNG image.`);
	return raw.replace(/\s+/g, '');
}

/**
 * Validate a request body shared by the preview, x402 and MCP entry points.
 * @returns {{ prompt, negative, beauty, depth, edges, seed, steps, copyLine, source }}
 */
export function parseShotRequest(body, { tier }) {
	if (!body || typeof body !== 'object') throw new ShotError(400, 'invalid_request', 'Send a JSON body.');
	const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
	if (prompt.length < 3 || prompt.length > 600) throw new ShotError(400, 'invalid_request', 'prompt must be 3 to 600 characters.');
	const negative = typeof body.negative_prompt === 'string' ? body.negative_prompt.trim().slice(0, 300) : '';
	const copyLine = typeof body.copy_line === 'string' ? body.copy_line.replace(/\s+/g, ' ').trim() : '';
	if (copyLine.length > MAX_COPY_CHARS) throw new ShotError(400, 'invalid_request', `copy_line is ${copyLine.length} characters. The limit is ${MAX_COPY_CHARS}.`);

	let seed = body.seed;
	if (seed === undefined || seed === null || seed === '') seed = randomInt(0, 2 ** 31);
	seed = Number(seed);
	if (!Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32) throw new ShotError(400, 'invalid_request', 'seed must be an integer from 0 to 4294967295.');

	let steps = tier === 'preview' ? PREVIEW_STEPS : FULL_STEPS;
	if (tier === 'full' && body.steps !== undefined) {
		steps = Number(body.steps);
		if (!Number.isInteger(steps) || steps < 10 || steps > 40) throw new ShotError(400, 'invalid_request', 'steps must be an integer from 10 to 40.');
	}

	const sourceSha = typeof body.source_sha256 === 'string' ? body.source_sha256.trim().toLowerCase() : '';
	if (sourceSha && !HEX64.test(sourceSha)) throw new ShotError(400, 'invalid_request', 'source_sha256 must be the 64 character sha256 of the source GLB.');
	const sourceName = typeof body.source_name === 'string' ? body.source_name.trim().slice(0, 120) : '';

	return {
		prompt,
		negative,
		beauty: pngBase64(body.beauty, 'beauty'),
		depth: pngBase64(body.depth, 'depth'),
		edges: pngBase64(body.edges, 'edges'),
		seed,
		steps,
		copyLine,
		source: { sha256: sourceSha || null, name: sourceName || null },
	};
}

export function workerConfigured() {
	return Boolean(process.env.GCP_PRODUCT_SHOT_URL && process.env.GCP_RECONSTRUCTION_KEY);
}

/** Call the worker. Resolves with the worker JSON or throws a ShotError. */
export async function runWorker(req, { fetchImpl = fetch } = {}) {
	if (!workerConfigured()) {
		throw new ShotError(503, 'unconfigured', 'Product Shots is not configured. Set GCP_PRODUCT_SHOT_URL and GCP_RECONSTRUCTION_KEY to your deployed workers/product-shot service.');
	}
	const url = `${process.env.GCP_PRODUCT_SHOT_URL.replace(/\/$/, '')}/generate`;
	let res;
	try {
		res = await fetchImpl(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.GCP_RECONSTRUCTION_KEY}` },
			body: JSON.stringify({
				prompt: req.prompt,
				negative_prompt: req.negative,
				beauty_b64: req.beauty,
				depth_b64: req.depth,
				edges_b64: req.edges,
				seed: req.seed,
				steps: req.steps,
				copy_line: req.copyLine,
			}),
			signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
		});
	} catch (err) {
		const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
		throw new ShotError(timedOut ? 504 : 502, timedOut ? 'worker_timeout' : 'worker_unreachable', timedOut ? 'The image worker took too long. Try again, or lower the steps.' : 'The image worker could not be reached. Try again in a minute.');
	}
	const text = await res.text();
	let data = null;
	try {
		data = JSON.parse(text);
	} catch {
		data = null;
	}
	if (res.ok && data?.image_b64) return data;
	if (res.status === 422 && data?.error === 'fidelity_below_threshold') {
		throw new ShotError(422, 'fidelity_below_threshold', `The product did not survive compositing: SSIM ${data.ssim} is below ${data.threshold}. No image was returned and nothing was charged.`, { ssim: data.ssim, threshold: data.threshold });
	}
	if (res.status === 400) {
		throw new ShotError(400, 'invalid_passes', typeof data?.detail === 'string' ? data.detail : 'The render passes were rejected.');
	}
	throw new ShotError(502, 'worker_failed', 'The image worker failed. Try again in a minute.');
}

async function previewImage(png) {
	const meta = await sharp(png).metadata();
	const scale = PREVIEW_MAX_SIDE / Math.max(meta.width, meta.height);
	const width = Math.round(meta.width * scale);
	const height = Math.round(meta.height * scale);
	const mark = Buffer.from(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
			`<text x="50%" y="52%" text-anchor="middle" font-family="sans-serif" font-size="${Math.round(width / 9)}" font-weight="700" ` +
			`fill="white" fill-opacity="0.55" stroke="black" stroke-opacity="0.35" stroke-width="2" transform="rotate(-24 ${width / 2} ${height / 2})">PREVIEW</text></svg>`,
	);
	const jpeg = await sharp(png).resize(width, height).composite([{ input: mark }]).jpeg({ quality: 82 }).toBuffer();
	return { jpeg, width, height };
}

/** Free preview: small, watermarked, no credential. */
export async function previewShot(req, deps) {
	const worker = await runWorker(req, deps);
	const png = Buffer.from(worker.image_b64, 'base64');
	const { jpeg, width, height } = await previewImage(png);
	return {
		tier: 'preview',
		image: { mime: 'image/jpeg', width, height, b64: jpeg.toString('base64') },
		seed: worker.seed,
		fidelity: { ssim: worker.ssim, threshold: worker.threshold, region: 'product mask' },
		credential: null,
		note: 'Preview only: reduced size, watermarked, no content credential. The paid render is full size, uses the same seed on request and carries a credential.',
	};
}

async function derivedFormats(png) {
	const meta = await sharp(png).metadata();
	const scale = Math.min(1, 1080 / Math.max(meta.width, meta.height));
	const width = Math.round(meta.width * scale);
	const height = Math.round(meta.height * scale);
	const resized = sharp(png).resize(width, height);
	const [webp, jpeg] = await Promise.all([resized.clone().webp({ quality: 90 }).toBuffer(), resized.clone().jpeg({ quality: 90 }).toBuffer()]);
	return [
		{ format: 'webp', mime: 'image/webp', width, height, b64: webp.toString('base64'), derived: true },
		{ format: 'jpeg', mime: 'image/jpeg', width, height, b64: jpeg.toString('base64'), derived: true },
	];
}

/** Full render: master PNG, derived share formats, signed credential. */
export async function fullShot(req, deps) {
	const worker = await runWorker(req, deps);
	const png = Buffer.from(worker.image_b64, 'base64');
	const sha256 = sha256Hex(png);
	const lineage = [];
	if (req.source.sha256) lineage.push(`source-glb:sha256:${req.source.sha256}`);
	if (req.source.name) lineage.push(`source-name:${req.source.name}`);
	const envelope = await autoCredentialForBytes({
		buffer: png,
		assetId: req.source.name || undefined,
		prompt: req.copyLine ? `${req.prompt} | copy: ${req.copyLine}` : req.prompt,
		model: `${worker.model.base} + depth and canny ControlNets, product-locked`,
		provider: 'three.ws product-shot',
		lineage,
	});
	return {
		tier: 'full',
		image: { mime: 'image/png', width: worker.width, height: worker.height, sha256, b64: worker.image_b64 },
		formats: await derivedFormats(png),
		seed: worker.seed,
		steps: worker.steps,
		fidelity: { ssim: worker.ssim, threshold: worker.threshold, region: 'product mask' },
		credential: envelope
			? { issued: true, verify_url: `https://three.ws/api/provenance?hash=${sha256}`, issuer: envelope.issuer, source: lineage }
			: { issued: false, reason: 'No issuer key is configured on this deployment, so this image carries no credential.' },
		model: worker.model,
	};
}

export function shotErrorBody(err) {
	return { error: err.code, message: err.message, ...err.extra };
}
