import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import {
	parseShotRequest,
	runWorker,
	previewShot,
	fullShot,
	ShotError,
	PREVIEW_MAX_SIDE,
	PREVIEW_STEPS,
	FULL_STEPS,
} from '../api/_lib/product-shot.js';
import { productShotHandler } from '../api/_mcp3d/tools/product-shot.js';
import { toolDefs } from '../api/_mcp3d/tools/product-shot.js';
import { priceFor, FREE_TOOLS } from '../api/_mcp3d/pricing.js';

async function png(w = 64, h = 48, channels = 3) {
	return (await sharp({ create: { width: w, height: h, channels, background: { r: 120, g: 60, b: 30, alpha: 1 } } }).png().toBuffer()).toString('base64');
}

async function body(over = {}) {
	return { prompt: 'a marble counter in morning light', beauty: await png(64, 48, 4), depth: await png(), edges: await png(), seed: 5, ...over };
}

async function workerFetch(calls) {
	const image = await sharp({ create: { width: 1024, height: 768, channels: 3, background: { r: 10, g: 120, b: 200 } } }).png().toBuffer();
	return async (url, init) => {
		calls.push({ url, init, body: JSON.parse(init.body) });
		return new Response(
			JSON.stringify({
				image_b64: image.toString('base64'),
				width: 1024,
				height: 768,
				ssim: 1,
				threshold: 0.98,
				seed: 5,
				steps: JSON.parse(init.body).steps,
				model: { base: 'sdxl', controlnets: ['depth', 'canny'], device: 'cuda' },
			}),
			{ status: 200 },
		);
	};
}

const savedEnv = { ...process.env };
beforeEach(() => {
	process.env.GCP_PRODUCT_SHOT_URL = 'https://worker.test/';
	process.env.GCP_RECONSTRUCTION_KEY = 'secret';
	delete process.env.ATTEST_AGENT_SECRET_KEY;
});
afterEach(() => {
	process.env = { ...savedEnv };
});

describe('parseShotRequest', () => {
	it('accepts a full request and defaults steps by tier', async () => {
		const b = await body();
		expect(parseShotRequest(b, { tier: 'preview' }).steps).toBe(PREVIEW_STEPS);
		expect(parseShotRequest(b, { tier: 'full' }).steps).toBe(FULL_STEPS);
		expect(parseShotRequest({ ...b, steps: 12 }, { tier: 'full' }).steps).toBe(12);
	});

	it('refuses a preview that asks for more steps than the preview tier', async () => {
		const b = await body({ steps: 40 });
		expect(parseShotRequest(b, { tier: 'preview' }).steps).toBe(PREVIEW_STEPS);
	});

	it.each([
		[{ prompt: 'x' }, 'prompt'],
		[{ copy_line: 'z'.repeat(91) }, 'copy_line'],
		[{ seed: -1 }, 'seed'],
		[{ steps: 3 }, 'steps'],
		[{ source_sha256: 'abc' }, 'source_sha256'],
		[{ beauty: 'bm90IGEgcG5n' }, 'beauty'],
		[{ depth: '' }, 'depth'],
	])('rejects %j', async (over) => {
		const b = await body(over);
		expect(() => parseShotRequest(b, { tier: 'full' })).toThrow(ShotError);
	});

	it('strips a data URL prefix', async () => {
		const b = await body();
		const p = parseShotRequest({ ...b, beauty: `data:image/png;base64,${b.beauty}` }, { tier: 'full' });
		expect(p.beauty).toBe(b.beauty);
	});
});

describe('runWorker', () => {
	it('is 503 when the worker is not configured', async () => {
		delete process.env.GCP_PRODUCT_SHOT_URL;
		const req = parseShotRequest(await body(), { tier: 'full' });
		await expect(runWorker(req)).rejects.toMatchObject({ status: 503, code: 'unconfigured' });
	});

	it('maps a fidelity failure to 422 with the measured value', async () => {
		const req = parseShotRequest(await body(), { tier: 'full' });
		const fetchImpl = async () => new Response(JSON.stringify({ error: 'fidelity_below_threshold', ssim: 0.91, threshold: 0.98 }), { status: 422 });
		await expect(runWorker(req, { fetchImpl })).rejects.toMatchObject({ status: 422, code: 'fidelity_below_threshold', extra: { ssim: 0.91 } });
	});

	it('maps worker 400 to invalid_passes and an unreachable worker to 502', async () => {
		const req = parseShotRequest(await body(), { tier: 'full' });
		await expect(runWorker(req, { fetchImpl: async () => new Response(JSON.stringify({ detail: 'sizes differ' }), { status: 400 }) })).rejects.toMatchObject({ status: 400, code: 'invalid_passes' });
		await expect(runWorker(req, { fetchImpl: async () => { throw new Error('ECONNREFUSED'); } })).rejects.toMatchObject({ status: 502, code: 'worker_unreachable' });
	});

	it('sends the bearer key and the request fields to /generate', async () => {
		const calls = [];
		const req = parseShotRequest(await body({ copy_line: 'Sale' }), { tier: 'full' });
		await runWorker(req, { fetchImpl: await workerFetch(calls) });
		expect(calls[0].url).toBe('https://worker.test/generate');
		expect(calls[0].init.headers.authorization).toBe('Bearer secret');
		expect(calls[0].body).toMatchObject({ prompt: req.prompt, seed: 5, steps: FULL_STEPS, copy_line: 'Sale' });
	});
});

describe('delivery', () => {
	it('preview is small, watermarked jpeg with no credential', async () => {
		const calls = [];
		const out = await previewShot(parseShotRequest(await body(), { tier: 'preview' }), { fetchImpl: await workerFetch(calls) });
		expect(out.tier).toBe('preview');
		expect(out.credential).toBeNull();
		expect(out.image.mime).toBe('image/jpeg');
		expect(Math.max(out.image.width, out.image.height)).toBe(PREVIEW_MAX_SIDE);
		expect(calls[0].body.steps).toBe(PREVIEW_STEPS);
		const meta = await sharp(Buffer.from(out.image.b64, 'base64')).metadata();
		expect(meta.format).toBe('jpeg');
	});

	it('full returns the worker PNG untouched, hashed, plus derived formats', async () => {
		const calls = [];
		const fetchImpl = await workerFetch(calls);
		const out = await fullShot(parseShotRequest(await body({ source_sha256: 'a'.repeat(64), source_name: 'mug.glb' }), { tier: 'full' }), { fetchImpl });
		const master = Buffer.from(out.image.b64, 'base64');
		expect(out.image.sha256).toBe(createHash('sha256').update(master).digest('hex'));
		expect(out.image).toMatchObject({ mime: 'image/png', width: 1024, height: 768 });
		expect(out.formats.map((f) => f.format).sort()).toEqual(['jpeg', 'webp']);
		expect(out.formats.every((f) => f.derived)).toBe(true);
		expect(out.fidelity).toEqual({ ssim: 1, threshold: 0.98, region: 'product mask' });
		expect(out.credential.issued).toBe(false);
	});
});

describe('MCP tool', () => {
	it('is a priced paid tool, never free', () => {
		expect(toolDefs[0].name).toBe('product_shot');
		expect(priceFor('product_shot').amount_usdc).toBe(0.08);
		expect(FREE_TOOLS.has('product_shot')).toBe(false);
	});

	it('returns a structured tool error, not a throw, for bad input', async () => {
		const res = await productShotHandler({ prompt: 'x' });
		expect(res.isError).toBe(true);
		expect(res.structuredContent.code).toBe('invalid_request');
	});
});
