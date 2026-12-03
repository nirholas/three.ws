// Scene Forge forwards fetched image bytes to the vision and image models, so
// the fetch must pin the address it validated (fetchSafePublicUrlPinned).
//
// The bug this pins: inlineImage and imageBytes defaulted to fetchSafePublicUrl,
// which validates the hostname's addresses and then lets the global fetch
// resolve the name a second time. A hostile DNS server can answer the check
// with a public address and the connect with an internal one (DNS rebinding),
// and whatever image the internal host serves is then described back to the
// caller by the vision model. The pinned fetch connects to exactly the address
// it checked.

import { describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ pinned: [], unpinned: [] }));

vi.mock('../api/_lib/ssrf-guard.js', async (importActual) => ({
	...(await importActual()),
	fetchSafePublicUrl: async (url, init, opts) => {
		calls.unpinned.push({ url, opts });
		return new Response(Buffer.from('UNPINNED'), { headers: { 'content-type': 'image/png' } });
	},
	fetchSafePublicUrlPinned: async (url, init, opts) => {
		calls.pinned.push({ url, opts });
		return new Response(Buffer.from('PINNED'), { headers: { 'content-type': 'image/png' } });
	},
}));

const { inlineImage, imageBytes } = await import('../api/_lib/scene-forge/ai-proxy.js');

describe('Scene Forge image fetches', () => {
	it('fetches a caller image URL through the IP-pinned fetch with a byte cap', async () => {
		calls.pinned.length = 0;
		calls.unpinned.length = 0;
		const out = await inlineImage('https://images.example.org/photo.png');
		expect(calls.unpinned).toEqual([]);
		expect(calls.pinned).toHaveLength(1);
		expect(calls.pinned[0].opts.maxBytes).toBe(12 * 1024 * 1024);
		expect(out).toEqual({ imageBase64: Buffer.from('PINNED').toString('base64'), mimeType: 'image/png' });
	});

	it('fetches a third-party generated image through the IP-pinned fetch', async () => {
		calls.pinned.length = 0;
		calls.unpinned.length = 0;
		const out = await imageBytes('https://images.example.org/gen.png', { keyOf: () => null });
		expect(calls.unpinned).toEqual([]);
		expect(calls.pinned).toHaveLength(1);
		expect(calls.pinned[0].opts.maxBytes).toBeGreaterThan(0);
		expect(out).toBe(Buffer.from('PINNED').toString('base64'));
	});
});
