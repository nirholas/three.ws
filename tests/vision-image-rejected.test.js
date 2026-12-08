// An image every model refuses is the caller's problem, not a vision outage.
//
// Production 2026-12-08: /api/vision answered 502 "openai vision 429:
// billing_not_active" eight times in five hours. The chains behind those 502s
// read nvidia=415 x3, openrouter=415 x2 (or 422 "media could not be
// downloaded"), cloudflare=400, then vertex-gemini=403 and openai=429. Every
// lane that looked at the image rejected it, and the only lanes that did not
// were unavailable. The caller was blamed on our billing and told to retry an
// image no model will ever take, and each 415/422 also benched that lane for
// every other user for 45 seconds.
//
// Now: a chain where every lane that judged the image rejected it, and every
// other lane was merely unavailable, throws a 422 image_rejected, and a 415/422
// verdict about the image no longer cools the lane.
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';

const cooled = [];
vi.mock('../api/_lib/provider-health.js', async (importActual) => ({
	...(await importActual()),
	markProviderCooldown: async (key, seconds, reason) => {
		cooled.push({ key, seconds, reason });
	},
	providersInCooldown: async () => new Set(),
	clearProviderCooldown: async () => {},
}));

const providerFetch = vi.fn();
const realFetch = globalThis.fetch;
let describeImage;

const PNG_1PX =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

beforeAll(async () => {
	process.env.NODE_ENV = 'development';
	process.env.NVIDIA_API_KEY = 'test-nvidia-key';
	process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
	process.env.OPENAI_API_KEY = 'test-openai-key';
	delete process.env.GOOGLE_CLOUD_PROJECT;
	delete process.env.CLOUDFLARE_ACCOUNT_ID;
	globalThis.fetch = providerFetch;
	({ describeImage } = await import('../api/_lib/vision.js'));
});

afterAll(() => {
	globalThis.fetch = realFetch;
	delete process.env.NVIDIA_API_KEY;
	delete process.env.OPENROUTER_API_KEY;
	delete process.env.OPENAI_API_KEY;
});

beforeEach(() => {
	cooled.length = 0;
	providerFetch.mockReset();
});

function answer(status, body) {
	return { ok: status < 400, status, text: async () => body, json: async () => JSON.parse(body) };
}

function route(byHost) {
	providerFetch.mockImplementation(async (url) => {
		const host = new URL(url).host;
		const hit = Object.entries(byHost).find(([h]) => host.includes(h));
		if (!hit) throw new Error(`unexpected provider ${host}`);
		return hit[1]();
	});
}

function call() {
	return describeImage({ prompt: 'describe', imageBase64: PNG_1PX, mimeType: 'image/png', timeoutMs: 5000, deadlineMs: 20000 });
}

describe('describeImage when every model rejects the image', () => {
	it('throws 422 image_rejected instead of the backstop billing error', async () => {
		route({
			nvidia: () => answer(415, '{"error":{"message":"unsupported media type"}}'),
			openrouter: () => answer(422, '{"error":{"message":"media could not be downloaded"}}'),
			openai: () => answer(429, '{"error":{"code":"billing_not_active"}}'),
		});
		const err = await call().catch((e) => e);
		expect(err).toMatchObject({ status: 422, code: 'image_rejected' });
		expect(err.message).toMatch(/JPEG, PNG, WebP or GIF/);
		expect(err.message).not.toMatch(/billing/);
		expect(err.lanes.map((l) => l.status)).toContain(429);
	});

	it('does not bench a lane for an image it could not use', async () => {
		route({
			nvidia: () => answer(415, '{"error":{"message":"unsupported media type"}}'),
			openrouter: () => answer(422, '{"error":{"message":"media could not be downloaded"}}'),
			openai: () => answer(429, '{"error":{"code":"billing_not_active"}}'),
		});
		await call().catch(() => {});
		expect(cooled.filter((c) => /nvidia|openrouter/.test(c.key))).toEqual([]);
		expect(cooled.some((c) => c.key.includes('openai'))).toBe(true);
	});

	it('stays a 502 when a lane failed for a reason that is not about the image', async () => {
		route({
			nvidia: () => answer(415, '{"error":{"message":"unsupported media type"}}'),
			openrouter: () => answer(500, 'upstream exploded'),
			openai: () => answer(429, '{"error":{"code":"billing_not_active"}}'),
		});
		const err = await call().catch((e) => e);
		expect(err.status).toBe(502);
		expect(err.code).not.toBe('image_rejected');
	});

	it('stays a 502 when no lane judged the image at all', async () => {
		route({
			nvidia: () => answer(429, '{"error":"slow down"}'),
			openrouter: () => answer(429, '{"error":"slow down"}'),
			openai: () => answer(429, '{"error":{"code":"billing_not_active"}}'),
		});
		const err = await call().catch((e) => e);
		expect(err.status).toBe(502);
		expect(err.code).not.toBe('image_rejected');
	});
});
