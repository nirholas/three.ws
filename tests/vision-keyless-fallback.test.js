// /api/vision when NVIDIA cannot take images (production, 2026-12-28): the three
// NIM models hung, Kilo (which runs on NVIDIA capacity) answered 503 "content
// safety screening is temporarily unavailable", the paid lanes had no credit, and
// every request ended in a 502 after 21 s. OVH's keyless lane is on another host,
// and stays off until VISION_OVH_IMAGES=1.

import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

vi.mock('../api/_lib/env.js', () => ({
	env: new Proxy({}, { get: (_t, k) => (/_FALLBACK_KEYS$/.test(String(k)) ? [] : process.env[k]) }),
}));

const KEYS = ['NVIDIA_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_API_TOKEN', 'GOOGLE_CLOUD_PROJECT', 'GCP_SERVICE_ACCOUNT_JSON', 'VISION_OVH_IMAGES'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const realFetch = globalThis.fetch;
const vision = await import('../api/_lib/vision.js');
const { clearProviderCooldown } = await import('../api/_lib/provider-health.js');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let hosts;
beforeEach(async () => {
	for (const k of KEYS) delete process.env[k];
	hosts = [];
	for (const m of vision.NVIDIA_VISION_MODELS) await clearProviderCooldown(`vision:nvidia:${m.model}`);
	globalThis.fetch = vi.fn(async (url, opts) => {
		const host = new URL(String(url)).host;
		hosts.push(host);
		if (host.includes('nvidia')) throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
		if (host.includes('kilo')) return new Response('{"error":{"message":"content safety screening is temporarily unavailable"}}', { status: 503 });
		expect(new Headers(opts.headers).get('authorization')).toBeNull();
		return new Response(JSON.stringify({ choices: [{ message: { content: 'A red circle.' } }] }), { status: 200 });
	});
});
afterAll(() => {
	globalThis.fetch = realFetch;
	for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

const ask = (extra) => vision.describeImage({ prompt: 'what is it', imageBase64: PNG, mimeType: 'image/png', timeoutMs: 5000, deadlineMs: 20_000, ...extra });

describe('describeImage with NVIDIA unable to take images', () => {
	it('answers from OVH, giving up on NVIDIA after two hangs rather than all three', async () => {
		process.env.NVIDIA_API_KEY = 'nvapi-x';
		process.env.VISION_OVH_IMAGES = '1';
		const out = await ask({ keyless: true });
		expect(out).toMatchObject({ provider: 'ovh', model: vision.OVH_VISION_MODEL, text: 'A red circle.' });
		expect(hosts.filter((h) => h.includes('nvidia'))).toHaveLength(2);
	});

	it("keyless: 'ovh' never sends the image to Kilo", async () => {
		process.env.VISION_OVH_IMAGES = '1';
		expect((await ask({ keyless: 'ovh' })).provider).toBe('ovh');
		expect(hosts.some((h) => h.includes('kilo'))).toBe(false);
	});

	it('sends nothing to OVH until VISION_OVH_IMAGES=1', async () => {
		process.env.NVIDIA_API_KEY = 'nvapi-x';
		await expect(ask({ keyless: true })).rejects.toBeTruthy();
		await expect(ask({ keyless: 'ovh' })).rejects.toBeTruthy();
		expect(hosts.some((h) => h.includes('ovh'))).toBe(false);
	});

	it('never adds the keyless lanes for a caller that did not ask for them', async () => {
		process.env.NVIDIA_API_KEY = 'nvapi-x';
		await expect(ask({})).rejects.toBeTruthy();
		expect(hosts.every((h) => h.includes('nvidia'))).toBe(true);
	});
});
