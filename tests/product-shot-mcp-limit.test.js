// The MCP product_shot tool is rationed per principal and globally, like the
// REST preview (api/product-shot.js) and every other GPU tool on the studio.
//
// The bug this pins: OAuth callers run studio tools operator-funded, and
// product_shot reached the product-shot GPU worker with no limiter of its own,
// so one account could loop it bounded only by the generic MCP request limit.

import { describe, expect, it, vi, beforeEach } from 'vitest';
import sharp from 'sharp';

const h = vi.hoisted(() => ({ perKey: [], global: 0, allowKey: true, allowGlobal: true, worker: 0 }));

vi.mock('../api/_lib/rate-limit.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		limits: {
			...actual.limits,
			mcp3dGenerate: async (key) => (h.perKey.push(key), { success: h.allowKey, reset: Date.now() + 60_000 }),
			mcp3dGenerateGlobal: async () => (h.global++, { success: h.allowGlobal, reset: Date.now() + 60_000 }),
		},
	};
});

vi.mock('../api/_lib/product-shot.js', async (importActual) => {
	const actual = await importActual();
	return {
		...actual,
		fullShot: async () => {
			h.worker++;
			throw new actual.ShotError(502, 'worker_failed', 'stub worker');
		},
	};
});

const { productShotHandler } = await import('../api/_mcp3d/tools/product-shot.js');

async function png(w = 64, h2 = 48, channels = 3) {
	return (await sharp({ create: { width: w, height: h2, channels, background: { r: 1, g: 2, b: 3, alpha: 1 } } }).png().toBuffer()).toString('base64');
}
const args = async () => ({ prompt: 'a marble counter in morning light', beauty: await png(64, 48, 4), depth: await png(), edges: await png() });

beforeEach(() => {
	h.perKey.length = 0;
	h.global = 0;
	h.allowKey = true;
	h.allowGlobal = true;
	h.worker = 0;
});

describe('product_shot rate limits', () => {
	it('charges the caller\'s generation bucket before the worker runs', async () => {
		await productShotHandler(await args(), { userId: 'user-42' });
		expect(h.perKey).toEqual(['user-42']);
		expect(h.global).toBe(1);
		expect(h.worker).toBe(1);
	});

	it('refuses with rate_limited and never reaches the worker when the caller is over the limit', async () => {
		h.allowKey = false;
		const res = await productShotHandler(await args(), { rateKey: 'x402:payer' });
		expect(res.isError).toBe(true);
		expect(res.structuredContent.code).toBe('rate_limited');
		expect(res.structuredContent.retry_after).toBeGreaterThan(0);
		expect(h.perKey).toEqual(['x402:payer']);
		expect(h.worker).toBe(0);
	});

	it('refuses when the platform-wide generation breaker is open', async () => {
		h.allowGlobal = false;
		const res = await productShotHandler(await args(), { userId: 'user-42' });
		expect(res.structuredContent.code).toBe('rate_limited');
		expect(h.worker).toBe(0);
	});
});
